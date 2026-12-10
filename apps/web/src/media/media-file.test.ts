import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { ALL_FORMATS, BlobSource, Input, UrlSource } from "mediabunny";
import { mediaFileVersion } from "@/services/storage/media-file-version";
import { isRemoteMediaFile, mediaFileHandle, mediaFileUrl, mediaSource, readMediaBytes, RemoteMediaFile, wholeMediaFile } from "./media-file";

const body = new TextEncoder().encode("0123456789abcdef");
const asked: { path: string; range: string | null }[] = [];
let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		fetch(request) {
			const { pathname } = new URL(request.url);
			const range = request.headers.get("Range");
			asked.push({ path: pathname, range });
			if (pathname === "/missing") return new Response("gone", { status: 404 });
			const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
			// "/whole" ignores ranges, as a plain file server may.
			if (!match || pathname === "/whole") return new Response(body, { headers: { "Content-Type": "video/mp4" } });
			const start = Number(match[1]);
			const end = match[2] ? Math.min(Number(match[2]), body.length - 1) : body.length - 1;
			return new Response(body.slice(start, end + 1), {
				status: 206,
				headers: { "Content-Range": `bytes ${start}-${end}/${body.length}`, "Content-Type": "video/mp4" },
			});
		},
	});
});

afterAll(() => server.stop(true));

const remote = (path: string, revision?: string) => new RemoteMediaFile({
	name: "take.mp4", type: "video/mp4", size: body.length, lastModified: 1234, url: `${server.url.origin}${path}`, revision,
});

test("a saved file describes itself as a File does and carries the revision it was read at", () => {
	const file = remote("/media", "r7");
	expect(isRemoteMediaFile(file)).toBe(true);
	expect(isRemoteMediaFile(new File(["x"], "x.mp4"))).toBe(false);
	expect({ name: file.name, type: file.type, size: file.size, lastModified: file.lastModified }).toEqual({
		name: "take.mp4", type: "video/mp4", size: 16, lastModified: 1234,
	});
	expect(mediaFileVersion(file)).toBe("r7");
	expect(mediaFileUrl(file)).toBe(file.url);
});

test("a file in memory is read from memory, a saved file from the server", () => {
	const local = new File([body], "take.mp4");
	expect(mediaSource(local)).toBeInstanceOf(BlobSource);
	expect(mediaSource(remote("/media"))).toBeInstanceOf(UrlSource);
	// What a worker receives: plain data, rebuilt into the same kind of source there.
	expect(mediaFileHandle(local)).toEqual({ blob: local });
	expect(mediaFileHandle(remote("/media"))).toEqual({ url: `${server.url.origin}/media`, size: 16 });
	expect(mediaSource({ blob: local })).toBeInstanceOf(BlobSource);
	expect(mediaSource({ url: `${server.url.origin}/media`, size: 16 })).toBeInstanceOf(UrlSource);
});

test("a worker gets the server's address whole, as it resolves paths against its own script", () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "location");
	Object.defineProperty(globalThis, "location", { configurable: true, value: { href: "http://editor.test/projects/p" } });
	try {
		const file = new RemoteMediaFile({ name: "a.mp4", type: "video/mp4", size: 1, lastModified: 0, url: "/api/projects/p/media/a" });
		expect(mediaFileHandle(file)).toEqual({ url: "http://editor.test/api/projects/p/media/a", size: 1 });
	} finally {
		if (original) Object.defineProperty(globalThis, "location", original);
		else Reflect.deleteProperty(globalThis, "location");
	}
});

test("bytes of a saved file are asked for as a range, and cut from a whole reply", async () => {
	const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
	asked.length = 0;
	expect(decode(await readMediaBytes(remote("/media"), 4, 8))).toBe("4567");
	expect(asked).toEqual([{ path: "/media", range: "bytes=4-7" }]);
	expect(decode(await readMediaBytes(remote("/whole"), 4, 8))).toBe("4567");
	// The end of the file bounds the read; nothing is asked for past it.
	expect(decode(await readMediaBytes(remote("/media"), 12, 100))).toBe("cdef");
	asked.length = 0;
	expect((await readMediaBytes(remote("/media"), 20, 30)).length).toBe(0);
	expect(asked).toEqual([]);
	expect(decode(await readMediaBytes(new File([body], "take.mp4"), 4, 8))).toBe("4567");
	await expect(readMediaBytes(remote("/missing"), 0, 4)).rejects.toThrow("404");
});

test("a whole saved file is fetched for each caller and kept by none", async () => {
	const local = new File([body], "take.mp4");
	expect(await wholeMediaFile(local)).toBe(local);
	asked.length = 0;
	const file = remote("/media");
	const first = await wholeMediaFile(file);
	expect(first).toBeInstanceOf(File);
	expect({ name: first.name, type: first.type, lastModified: first.lastModified }).toEqual({ name: "take.mp4", type: "video/mp4", lastModified: 1234 });
	expect(await first.text()).toBe("0123456789abcdef");
	expect(await wholeMediaFile(file)).not.toBe(first);
	expect(asked.length).toBe(2);
	await expect(wholeMediaFile(remote("/missing"))).rejects.toThrow("404");
	const controller = new AbortController();
	controller.abort();
	await expect(wholeMediaFile(file, controller.signal)).rejects.toThrow();
});

test("a missing saved file fails its read at once, and a server that cannot be reached after two more tries", async () => {
	const missing = new Input({ source: mediaSource(remote("/missing")), formats: ALL_FORMATS });
	await expect(missing.getFormat()).rejects.toThrow("404");
	missing.dispose();
	const closed = Bun.serve({ port: 0, fetch: () => new Response() });
	const url = `${closed.url.origin}/media`;
	closed.stop(true);
	const retried = spyOn(console, "error").mockImplementation(() => {});
	const started = performance.now();
	const unreachable = new Input({ source: mediaSource({ url, size: 16 }), formats: ALL_FORMATS });
	try {
		await expect(unreachable.getFormat()).rejects.toThrow();
		expect(retried).toHaveBeenCalledTimes(2);
	} finally {
		unreachable.dispose();
		retried.mockRestore();
	}
	// Tried again after half a second and a second, then given up.
	expect(performance.now() - started).toBeGreaterThan(1400);
}, 10_000);
