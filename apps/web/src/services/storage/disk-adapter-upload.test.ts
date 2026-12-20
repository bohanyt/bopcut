import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { DiskAdapter } from "./disk-adapter";
import { mediaFileVersion } from "./media-file-version";
import { storageService } from "./service";
import type { MediaAsset } from "@/media/types";
import type { MediaAssetData } from "./types";

type Progress = { loaded: number; total: number; lengthComputable: boolean };
/** The browser's XMLHttpRequest, as far as an upload with progress uses it. */
class FakeRequest {
	static made: FakeRequest[] = [];
	method = "";
	url = "";
	headers: Record<string, string> = {};
	responseType = "";
	status = 0;
	statusText = "";
	response: Blob | null = null;
	responseHeaders = "";
	sent: unknown;
	upload: { onprogress: ((event: Progress) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null };
	onload: (() => void) | null = null;
	onloadend: (() => void) | null = null;
	onerror: (() => void) | null = null;
	onabort: (() => void) | null = null;
	ontimeout: (() => void) | null = null;
	constructor() {
		FakeRequest.made.push(this);
	}
	open(method: string, url: string) {
		this.method = method;
		this.url = url;
	}
	setRequestHeader(name: string, value: string) {
		this.headers[name] = value;
	}
	getAllResponseHeaders() {
		return this.responseHeaders;
	}
	send(body: unknown) {
		this.sent = body;
	}
	abort() {
		this.onabort?.();
		this.onloadend?.();
	}
	answer(status: number, body: string, headers = "") {
		this.status = status;
		this.response = new Blob([body]);
		this.responseHeaders = headers;
		this.onload?.();
		this.onloadend?.();
	}
}

const sent: { url: string; method?: string }[] = [];
const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
	sent.push({ url: String(input), method: init?.method });
	return new Response("{}", { status: 200 });
}, { preconnect: fetch.preconnect }));
const global = globalThis as { XMLHttpRequest?: unknown };
afterEach(() => {
	sent.length = 0;
	FakeRequest.made = [];
	delete global.XMLHttpRequest;
});
afterAll(() => fetchSpy.mockRestore());

const metadata: MediaAssetData = { id: "m1", name: "clip.mp4", type: "video", size: 10, lastModified: 0, fileName: "clip.mp4", fileType: "video/mp4" } as MediaAssetData;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a media upload reports its bytes as they are sent, then saves the metadata (#1431)", async () => {
	global.XMLHttpRequest = FakeRequest;
	const file = new File(["0123456789"], "clip.mp4", { type: "video/mp4" });
	const progress: [number, number][] = [];
	const saving = new DiskAdapter().saveMedia("p", metadata, file, false, (bytes, total) => progress.push([bytes, total]));
	await settle();
	const [request] = FakeRequest.made;
	expect(request.method).toBe("PUT");
	expect(request.url).toBe("/api/storage/projects/p/media/m1");
	expect(JSON.parse(decodeURIComponent(request.headers["X-Media-Metadata"]))).toEqual({ id: "m1", fileName: "clip.mp4", fileType: "video/mp4" });
	expect(request.sent).toBe(file);
	request.upload.onprogress?.({ loaded: 4, total: 10, lengthComputable: true });
	// Without a known length, the file's size.
	request.upload.onprogress?.({ loaded: 10, total: 0, lengthComputable: false });
	expect(progress).toEqual([[4, 10], [10, 10]]);
	request.answer(200, "", "X-Media-Revision: r7\r\ncontent-type: text/plain\r\n");
	expect((await saving).id).toBe("m1");
	// The answer's headers are read: the stored file's revision is known.
	expect(mediaFileVersion(file)).toBe("r7");
	expect(sent).toEqual([{ url: "/api/storage/projects/p/media/m1", method: "POST" }]);
});

test("a media upload with progress fails as the plain one does: a refusal with its text, no answer as a network error", async () => {
	global.XMLHttpRequest = FakeRequest;
	const file = new File(["x"], "clip.mp4", { type: "video/mp4" });
	const refused = new DiskAdapter().saveMedia("p", metadata, file, false, () => {});
	await settle();
	FakeRequest.made[0].answer(507, "disk full");
	await expect(refused).rejects.toThrow("Storage failed (507): disk full");
	const away = new DiskAdapter().saveMedia("p", metadata, file, false, () => {});
	await settle();
	FakeRequest.made[1].onerror?.();
	await expect(away).rejects.toThrow(TypeError);
	expect(sent).toEqual([]);
});

test("a cancelled upload stops while its bytes are sent; sent whole, it is stored (#1638)", async () => {
	global.XMLHttpRequest = FakeRequest;
	const file = new File(["0123456789"], "clip.mp4", { type: "video/mp4" });
	const save = (signal: AbortSignal) => new DiskAdapter().saveMedia("p", metadata, file, false, () => {}, signal);
	const early = new AbortController();
	const stopped = save(early.signal);
	await settle();
	early.abort();
	await expect(stopped).rejects.toBe(early.signal.reason);
	// Nothing describes a file that is not there.
	expect(sent).toEqual([]);
	const late = new AbortController();
	const stored = save(late.signal);
	await settle();
	FakeRequest.made[1].upload.onload?.();
	late.abort();
	FakeRequest.made[1].answer(200, "{}");
	expect((await stored).id).toBe("m1");
	expect(sent.map(({ method }) => method)).toEqual(["POST"]);
	// Cancelled before it began: not a byte is sent.
	await expect(save(early.signal)).rejects.toBe(early.signal.reason);
	expect(FakeRequest.made).toHaveLength(2);
});

test("without progress asked for, or without XMLHttpRequest, a media upload is a plain fetch", async () => {
	const file = new File(["x"], "clip.mp4", { type: "video/mp4" });
	await new DiskAdapter().saveMedia("p", metadata, file, false, () => {});
	global.XMLHttpRequest = FakeRequest;
	await new DiskAdapter().saveMedia("p", metadata, file);
	expect(FakeRequest.made).toEqual([]);
	expect(sent.map(({ method }) => method)).toEqual(["PUT", "POST", "PUT", "POST"]);
});

test("an upload answered without a body (204) is taken as saved", async () => {
	global.XMLHttpRequest = FakeRequest;
	const saving = new DiskAdapter().saveMedia("p", metadata, new File(["x"], "clip.mp4"), false, () => {});
	await settle();
	FakeRequest.made[0].answer(204, "");
	expect((await saving).id).toBe("m1");
});

test("saving a media asset passes its upload's progress on to the upload", async () => {
	global.XMLHttpRequest = FakeRequest;
	const file = new File(["0123456789"], "clip.mp4", { type: "video/mp4" });
	const progress: number[] = [];
	const saving = storageService.saveMediaAsset({
		projectId: "p", mediaAsset: { id: "m1", name: "clip.mp4", type: "video", file, url: "blob:clip" } as MediaAsset,
		onUpload: (bytes) => progress.push(bytes),
	});
	await settle();
	FakeRequest.made[0].upload.onprogress?.({ loaded: 6, total: 10, lengthComputable: true });
	FakeRequest.made[0].answer(200, "{}");
	await saving;
	expect(progress).toEqual([6]);
});
