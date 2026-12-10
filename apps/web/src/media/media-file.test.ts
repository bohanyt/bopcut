import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { ALL_FORMATS, BlobSource, Input, StreamSource, UrlSource } from "mediabunny";
import { mediaFileVersion } from "@/services/storage/media-file-version";
import { forgetSharedReads, isRemoteMediaFile, mediaFileHandle, mediaFileUrl, mediaSource, readMediaBytes, readShared, RemoteMediaFile, SHARED_BLOCK_BYTES, SHARED_CACHE_BLOCKS, wholeMediaFile } from "./media-file";

const body = new TextEncoder().encode("0123456789abcdef");
/** Ten and a half blocks, each byte its position's low bits. */
const big = Uint8Array.from({ length: 10.5 * SHARED_BLOCK_BYTES }, (_, index) => index % 251);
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
			const bytes = pathname === "/big" ? big : body;
			const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
			// "/whole" ignores ranges, as a plain file server may.
			if (!match || pathname === "/whole") return new Response(bytes, { headers: { "Content-Type": "video/mp4" } });
			const start = Number(match[1]);
			const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
			return new Response(bytes.slice(start, end + 1), {
				status: 206,
				headers: { "Content-Range": `bytes ${start}-${end}/${bytes.length}`, "Content-Type": "video/mp4" },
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
	expect(mediaSource(remote("/media"))).toBeInstanceOf(StreamSource);
	// What a worker receives: plain data, rebuilt into the same kind of source there.
	expect(mediaFileHandle(local)).toEqual({ blob: local });
	expect(mediaFileHandle(remote("/media"))).toEqual({ url: `${server.url.origin}/media`, size: 16 });
	expect(mediaSource({ blob: local })).toBeInstanceOf(BlobSource);
	expect(mediaSource({ url: `${server.url.origin}/media`, size: 16 })).toBeInstanceOf(UrlSource);
});

const bigFile = () => new RemoteMediaFile({ name: "big.mp4", type: "video/mp4", size: big.length, lastModified: 0, url: `${server.url.origin}/big` });
const ranges = () => asked.filter(({ path }) => path === "/big").map(({ range }) => range);

test("readers of one saved file share what is read, four blocks a request, the next eight asked for ahead", async () => {
	const file = bigFile();
	const block = SHARED_BLOCK_BYTES;
	asked.length = 0;
	// Two readers at once, as the picture and the sound of a video are: they share the first request.
	const [picture, sound] = await Promise.all([readShared(file, block - 10, 2 * block + 10), readShared(file, block - 5, block - 4)]);
	expect(picture).toEqual(big.slice(block - 10, 2 * block + 10));
	expect(sound).toEqual(big.slice(block - 5, block - 4));
	// Reading on into the second block asks for the next eight ahead, to the end of the file here.
	expect(ranges().sort()).toEqual([`bytes=0-${4 * block - 1}`, `bytes=${4 * block}-${8 * block - 1}`, `bytes=${8 * block}-${big.length - 1}`]);
	expect(await readShared(file, 4 * block, big.length)).toEqual(big.slice(4 * block));
	// What is there is answered at once.
	const at = readShared(file, 9 * block - 3, 9 * block + 3);
	expect(at).toBeInstanceOf(Uint8Array);
	expect(at).toEqual(big.slice(9 * block - 3, 9 * block + 3));
	expect(readShared(file, big.length - 7, big.length)).toEqual(big.slice(-7));
	expect(ranges()).toHaveLength(3);
	// A jump into another opening of the file (another RemoteMediaFile) reads for itself, from there,
	// and asks for nothing ahead.
	expect(await readShared(bigFile(), 9 * block + 1, 9 * block + 2)).toEqual(big.slice(9 * block + 1, 9 * block + 2));
	expect(ranges().slice(3)).toEqual([`bytes=${9 * block}-${big.length - 1}`]);
});

test("the least recently read blocks go first, a failed read is asked for again, and all go with the project", async () => {
	const files = Array.from({ length: SHARED_CACHE_BLOCKS + 1 }, () => remote("/media"));
	asked.length = 0;
	for (const file of files) await readShared(file, 0, 4);
	expect(asked).toHaveLength(SHARED_CACHE_BLOCKS + 1);
	// The first block read was dropped; the last ones are there.
	expect(readShared(files[SHARED_CACHE_BLOCKS], 0, 4)).toBeInstanceOf(Uint8Array);
	await readShared(files[0], 0, 4);
	expect(asked).toHaveLength(SHARED_CACHE_BLOCKS + 2);
	forgetSharedReads();
	await readShared(files[SHARED_CACHE_BLOCKS], 0, 4);
	expect(asked).toHaveLength(SHARED_CACHE_BLOCKS + 3);
	const missing = remote("/missing");
	await expect(readShared(missing, 0, 4)).rejects.toThrow("404");
	await expect(readShared(missing, 0, 4)).rejects.toThrow("404");
	expect(asked.filter(({ path }) => path === "/missing")).toHaveLength(2);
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
	// A saved file read through the shared blocks gives up the same way.
	const fetches = spyOn(globalThis, "fetch");
	const savedStarted = performance.now();
	const saved = new Input({
		source: mediaSource(new RemoteMediaFile({ name: "gone.mp4", type: "video/mp4", size: 16, lastModified: 0, url })),
		formats: ALL_FORMATS,
	});
	try {
		await expect(saved.getFormat()).rejects.toThrow();
		expect(fetches).toHaveBeenCalledTimes(3);
	} finally {
		saved.dispose();
		fetches.mockRestore();
	}
	expect(performance.now() - savedStarted).toBeGreaterThan(1400);
}, 15_000);
