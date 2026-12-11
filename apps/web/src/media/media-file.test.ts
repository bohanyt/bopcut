import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { ALL_FORMATS, BlobSource, Input, StreamSource } from "mediabunny";
import { mediaFileVersion } from "@/services/storage/media-file-version";
import { forgetSharedReads, isRemoteMediaFile, mediaFileHandle, mediaFileUrl, MediaReadError, mediaReadLimits, mediaSource, readMediaBytes, readShared, RemoteMediaFile, SHARED_BLOCK_BYTES, SHARED_CACHE_BLOCKS, wholeMediaFile } from "./media-file";

const body = new TextEncoder().encode("0123456789abcdef");
/** Ten and a half blocks, each byte its position's low bits. */
const big = Uint8Array.from({ length: 10.5 * SHARED_BLOCK_BYTES }, (_, index) => index % 251);
const asked: { path: string; range: string | null }[] = [];
let server: ReturnType<typeof Bun.serve>;
/** When the server's files were last written (ms). */
let modifiedAt = "1000";
/** Requests to "/flaky" so far: its first reply stalls. */
let flaky = 0;
/** Ends the replies held open below, once the tests are done: a server waits for them to stop. */
const held: (() => void)[] = [];
/** A reply that sends two bytes of the sixteen it promises, then nothing more. */
const stalling = () => new Response(new ReadableStream({
	start(controller) {
		controller.enqueue(body.slice(0, 2));
		held.push(() => {
			try {
				controller.close();
			} catch {
				// Its reader gave up on it already.
			}
		});
	},
}), { status: 206, headers: { "Content-Range": "bytes 0-15/16" } });

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		fetch(request) {
			const { pathname } = new URL(request.url);
			const range = request.headers.get("Range");
			asked.push({ path: pathname, range });
			if (pathname === "/missing") return new Response("gone", { status: 404 });
			// "/silent" never answers; "/stall" stops sending; "/short" sends less than it says.
			if (pathname === "/silent") return new Promise<Response>((resolve) => held.push(() => resolve(new Response(null, { status: 503 }))));
			if (pathname === "/stall" || (pathname === "/flaky" && flaky++ === 0)) return stalling();
			if (pathname === "/short") return new Response(body.slice(0, 8), { status: 206, headers: { "Content-Range": "bytes 0-15/16" } });
			const bytes = pathname === "/big" ? big : body;
			const match = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
			// The file on disk was last written at 1000 (ms), unless a test wrote it again.
			const headers = { "Content-Type": "video/mp4", "X-File-Modified": modifiedAt };
			// "/whole" ignores ranges, as a plain file server may.
			if (!match || pathname === "/whole") return new Response(bytes, { headers });
			const start = Number(match[1]);
			const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
			return new Response(bytes.slice(start, end + 1), {
				status: 206,
				headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${bytes.length}` },
			});
		},
	});
});

afterAll(() => {
	for (const end of held) end();
	void server.stop(true);
});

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
	expect(mediaFileHandle(remote("/media"))).toEqual({ url: `${server.url.origin}/media`, size: 16, name: "take.mp4" });
	expect(mediaSource({ blob: local })).toBeInstanceOf(BlobSource);
	expect(mediaSource({ url: `${server.url.origin}/media`, size: 16, name: "take.mp4" })).toBeInstanceOf(StreamSource);
});

const bigFile = () => new RemoteMediaFile({ name: "big.mp4", type: "video/mp4", size: big.length, lastModified: 0, url: `${server.url.origin}/big` });
const ranges = () => asked.filter(({ path }) => path === "/big").map(({ range }) => range);
/** Read-ahead requests are sent without being awaited: wait until the server has them all. */
async function rangesWhenAsked(count: number) {
	const deadline = Date.now() + 2000;
	while (ranges().length < count && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
	return ranges();
}

test("readers of one saved file share what is read, four blocks a request, the next eight asked for ahead", async () => {
	const file = bigFile();
	const block = SHARED_BLOCK_BYTES;
	asked.length = 0;
	// Two readers at once, as the picture and the sound of a video are: they share the first request.
	const [picture, sound] = await Promise.all([readShared(file, block - 10, 2 * block + 10), readShared(file, block - 5, block - 4)]);
	expect(picture).toEqual(big.slice(block - 10, 2 * block + 10));
	expect(sound).toEqual(big.slice(block - 5, block - 4));
	// Reading on into the second block asks for the next eight ahead, to the end of the file here.
	expect((await rangesWhenAsked(3)).sort()).toEqual([`bytes=0-${4 * block - 1}`, `bytes=${4 * block}-${8 * block - 1}`, `bytes=${8 * block}-${big.length - 1}`]);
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
		const file = new RemoteMediaFile({ name: "a.mp4", type: "video/mp4", size: 1, lastModified: 0, url: "/api/projects/p/media/a", modified: 7 });
		expect(mediaFileHandle(file)).toEqual({ url: "http://editor.test/api/projects/p/media/a", size: 1, name: "a.mp4", modified: 7 });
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

test("a saved file changed on the server since it was opened fails its reads, and nothing more is asked for", async () => {
	const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
	const opened = (modified: number, size = body.length) => new RemoteMediaFile({
		name: "take.mp4", type: "video/mp4", size, lastModified: 0, url: `${server.url.origin}/media`, modified,
	});
	expect(decode(await readMediaBytes(opened(1000), 0, 4))).toBe("0123");
	expect(decode(await readShared(opened(1000), 4, 8))).toBe("4567");
	// Written again since (another time), or another size now.
	for (const file of [opened(999), opened(1000, 17)]) {
		asked.length = 0;
		await expect(readMediaBytes(file, 0, 4)).rejects.toThrow("changed on the server since the project was opened");
		await expect(readShared(file, 0, 4)).rejects.toThrow("changed on the server");
		await expect(readMediaBytes(file, 8, 12)).rejects.toThrow("changed on the server");
		expect(asked).toHaveLength(1);
	}
	// A reply with less than it says is not taken as the file, nor asked for again.
	asked.length = 0;
	await expect(readShared(remote("/short"), 0, 16)).rejects.toThrow("cut short");
	expect(asked).toHaveLength(1);
});

test("once a saved file is found changed, blocks of it read before fail too, without asking the server (#1309)", async () => {
	const file = new RemoteMediaFile({ name: "take.mp4", type: "video/mp4", size: big.length, lastModified: 0, url: `${server.url.origin}/big`, modified: 1000 });
	const block = SHARED_BLOCK_BYTES;
	expect(await readShared(file, 0, 4)).toEqual(big.slice(0, 4));
	modifiedAt = "2000";
	try {
		// A block not read yet finds the change.
		await expect(readShared(file, 9 * block, 9 * block + 4)).rejects.toThrow("changed on the server");
		asked.length = 0;
		await expect(Promise.resolve(readShared(file, 0, 4))).rejects.toThrow("changed on the server");
		expect(asked).toHaveLength(0);
	} finally {
		modifiedAt = "1000";
	}
});

test("a read the server stops sending is given up, and asked for again by the shared blocks", async () => {
	const limit = mediaReadLimits.stalledMs;
	mediaReadLimits.stalledMs = 150;
	try {
		// No reply at all, and a reply that stops partway.
		for (const path of ["/silent", "/stall"]) {
			const started = performance.now();
			await expect(readMediaBytes(remote(path), 0, 16)).rejects.toThrow("stopped arriving from the server");
			expect(performance.now() - started).toBeGreaterThan(140);
		}
		flaky = 0;
		asked.length = 0;
		expect(await readShared(remote("/flaky"), 0, 16)).toEqual(body);
		expect(asked).toHaveLength(2);
		// A read its caller stops is stopped, not stalled.
		const controller = new AbortController();
		const read = readMediaBytes(remote("/silent"), 0, 16, controller.signal).catch((error: Error) => error);
		controller.abort();
		expect((await read as Error).name).toBe("AbortError");
	} finally {
		mediaReadLimits.stalledMs = limit;
	}
});

test("a whole read and a worker's read stop when the server stops sending, and a whole read checks what it got", async () => {
	const limit = mediaReadLimits.stalledMs;
	mediaReadLimits.stalledMs = 150;
	try {
		await expect(wholeMediaFile(remote("/stall"))).rejects.toThrow("stopped arriving from the server");
		await expect(wholeMediaFile(remote("/short"))).rejects.toThrow("cut short");
		const changed = new RemoteMediaFile({
			name: "take.mp4", type: "video/mp4", size: body.length, lastModified: 0, url: `${server.url.origin}/media`, modified: 999,
		});
		await expect(wholeMediaFile(changed)).rejects.toThrow("changed on the server");
		// A worker (drawing a waveform) reads with the same limit and retries, so it cannot wait forever.
		const input = new Input({ source: mediaSource({ url: `${server.url.origin}/stall`, size: 16, name: "take.mp4" }), formats: ALL_FORMATS });
		try {
			const error = await input.getFormat().catch((error: unknown) => error);
			expect(error).toBeInstanceOf(MediaReadError);
			expect((error as Error).message).toContain("stopped arriving from the server");
		} finally {
			input.dispose();
		}
	} finally {
		mediaReadLimits.stalledMs = limit;
	}
}, 10_000);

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
	const fetches = spyOn(globalThis, "fetch");
	const started = performance.now();
	const saved = new Input({
		source: mediaSource(new RemoteMediaFile({ name: "gone.mp4", type: "video/mp4", size: 16, lastModified: 0, url })),
		formats: ALL_FORMATS,
	});
	try {
		const error = await saved.getFormat().catch((error: unknown) => error);
		expect(error).toBeInstanceOf(MediaReadError);
		expect(fetches).toHaveBeenCalledTimes(3);
	} finally {
		saved.dispose();
		fetches.mockRestore();
	}
	// Tried again after half a second and a second, then given up.
	expect(performance.now() - started).toBeGreaterThan(1400);
}, 15_000);
