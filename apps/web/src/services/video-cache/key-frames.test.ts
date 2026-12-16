import { afterEach, expect, spyOn, test } from "bun:test";
import { type EncodedPacket, EncodedPacketSink, Input, InputVideoTrack } from "mediabunny";
import { acquireKeyFrames, KeyFrames } from "./key-frames";
import { VideoCache } from "./service";

const restore: (() => void)[] = [];
afterEach(() => { for (const undo of restore.splice(0).reverse()) undo(); });

/** A file with ten pictures a second, and what its decoders did. */
function file({ transparent = false, stalls = () => undefined, fails = () => false }: { transparent?: boolean; stalls?: () => Promise<void> | undefined; fails?: () => boolean } = {}) {
	const decoders: FakeDecoder[] = [];
	const open = new Set<number>();
	class FakeDecoder {
		state = "unconfigured";
		config?: VideoDecoderConfig;
		decoded: number[] = [];
		private waiting: number[] = [];
		constructor(private readonly init: VideoDecoderInit) { decoders.push(this); }
		configure(config: VideoDecoderConfig) { this.config = config; this.state = "configured"; }
		decode(chunk: unknown) { this.waiting.push(chunk as number); }
		async flush() {
			await Promise.resolve();
			if (fails()) { this.state = "closed"; throw new DOMException("Codec reclaimed due to inactivity", "QuotaExceededError"); }
			for (const time of this.waiting.splice(0)) {
				this.decoded.push(time);
				open.add(time);
				this.init.output({ timestamp: time * 1e5, displayWidth: 960, displayHeight: 540, close: () => open.delete(time) } as unknown as VideoFrame);
			}
		}
		close() { this.state = "closed"; }
	}
	const real = Object.getOwnPropertyDescriptor(globalThis, "VideoDecoder");
	Object.defineProperty(globalThis, "VideoDecoder", { value: FakeDecoder, configurable: true, writable: true });
	const track = Object.create(InputVideoTrack.prototype, {
		canBeTransparent: { value: async () => transparent },
		getDecoderConfig: { value: async () => ({ codec: "avc1.640028" }) },
	}) as InputVideoTrack;
	const spies = [
		spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(track),
		spyOn(EncodedPacketSink.prototype, "getPacket").mockImplementation(async (time: number) => {
			await stalls();
			const at = Math.floor(time * 10 + 1e-6);
			return (at < 0 ? null : { toEncodedVideoChunk: () => at }) as EncodedPacket | null;
		}),
	];
	restore.push(() => {
		for (const spy of spies) spy.mockRestore();
		if (real) Object.defineProperty(globalThis, "VideoDecoder", real);
		else Reflect.deleteProperty(globalThis, "VideoDecoder");
	});
	const reader = (options?: { software?: boolean }) => {
		const frames = new KeyFrames("http://127.0.0.1:1/proxy", options);
		restore.push(() => frames.dispose());
		return { frames, read: async (time: number) => { const frame = await frames.frameAt(time); frame?.close(); return frame ? frame.timestamp / 1e5 : null; } };
	};
	return { decoders, open, reader };
}

test("one decoder reads any place of the file, and only the frames asked for", async () => {
	const { decoders, open, reader } = file();
	const { frames, read } = reader();
	expect([await read(1), await read(1.25), await read(8), await read(0.3), await read(-1)]).toEqual([10, 12, 80, 3, null]);
	// Asked for at once, they come one after the other.
	expect(await Promise.all([read(2), read(4), read(3)])).toEqual([20, 40, 30]);
	expect(decoders.map(({ decoded }) => decoded)).toEqual([[10, 12, 80, 3, 20, 40, 30]]);
	frames.rest();
	expect([await read(5), decoders[0].state]).toEqual([50, "closed"]);
	frames.dispose();
	expect([decoders.map(({ state }) => state), open.size, await read(6)]).toEqual([["closed", "closed"], 0, null]);
	expect(decoders).toHaveLength(2);
});

test("a phone's hardware decoder is left to the picture", async () => {
	const { decoders, reader } = file();
	await reader().read(1);
	await reader({ software: true }).read(1);
	expect(decoders.map(({ config }) => config?.hardwareAcceleration)).toEqual([undefined, "prefer-software"]);
});

test("a decoder the browser took back is opened again; one that keeps failing is not", async () => {
	let failing = true;
	const { decoders, reader } = file({ fails: () => failing });
	const { read } = reader();
	expect(await read(1)).toBeNull();
	failing = false;
	expect([await read(1), decoders.length]).toEqual([10, 2]);
	failing = true;
	expect([await read(1), await read(2), await read(3), decoders.length]).toEqual([null, null, null, 3]);
	// After a while it is tried again.
	failing = false;
	const clock = spyOn(performance, "now").mockReturnValue(performance.now() + 11_000);
	restore.push(() => clock.mockRestore());
	expect(await read(4)).toBe(40);
});

test("one that rests or fails does not take the decoder from another that reads", async () => {
	let failing = false;
	const { decoders, open, reader } = file({ fails: () => failing });
	const { frames, read } = reader();
	const reads = [read(1), read(2)];
	frames.rest();
	expect([await Promise.all(reads), await read(3)]).toEqual([[10, 20], 30]);
	expect(decoders.map(({ decoded }) => decoded)).toEqual([[10, 20], [30]]);
	failing = true;
	const first = read(4).then((result) => { failing = false; return result; });
	expect(await Promise.all([first, read(5)])).toEqual([null, 50]);
	expect(open.size).toBe(0);
});

test("a transparent preview is left to the reader that keeps the transparency", async () => {
	const { decoders, reader } = file({ transparent: true });
	expect([await reader().read(1), decoders.length]).toEqual([null, 0]);
});

test("a file that stalls gives up after a second, and what comes after that is dropped", async () => {
	let release: () => void = () => {};
	const stalled = new Promise<void>((resolve) => { release = resolve; });
	let stalls = true;
	const { decoders, reader } = file({ stalls: () => (stalls ? stalled : undefined) });
	const { read } = reader();
	const started = performance.now();
	expect(await read(1)).toBeNull();
	expect([performance.now() - started < 2000, decoders.length]).toEqual([true, 0]);
	stalls = false;
	const next = read(2);
	release();
	expect([await next, decoders.map(({ decoded }) => decoded)]).toEqual([20, [[20]]]);
});

test("the picture is drawn from a preview that is already open, on a canvas of its own for each file", async () => {
	const drawn = new Map<unknown, number>();
	class Canvas {
		constructor(readonly width: number, readonly height: number) {}
		getContext() { return { drawImage: (frame: VideoFrame) => drawn.set(this, frame.timestamp / 1e6) }; }
	}
	const real = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
	Object.defineProperty(globalThis, "OffscreenCanvas", { value: Canvas, configurable: true, writable: true });
	restore.push(() => { if (real) Object.defineProperty(globalThis, "OffscreenCanvas", real); else Reflect.deleteProperty(globalThis, "OffscreenCanvas"); });
	const { decoders, open } = file();
	const urls = ["http://127.0.0.1:1/a", "http://127.0.0.1:1/b"];
	const tiles = urls.map((url) => acquireKeyFrames(url));
	const again = acquireKeyFrames(urls[0]);
	expect(again.frames).toBe(tiles[0].frames);
	const cache = new VideoCache();
	const frame = async (...asked: [string, number][]) => {
		const frames = await Promise.all(asked.map(([url, time]) => cache.getProxyFrameAt(url, time)));
		for (const each of frames) expect([drawn.get(each!.canvas), each!.sourceWidth, each!.sourceHeight]).toEqual([each!.timestamp, 960, 540]);
		cache.finishFrame();
		return frames.map((each) => each!.canvas);
	};
	const [a, b] = await frame([urls[0], 1], [urls[1], 1]);
	expect(a).not.toBe(b);
	expect(await frame([urls[1], 1.1])).toEqual([b]);
	const [first, second] = await frame([urls[1], 1.2], [urls[1], 5]);
	expect([first === b, second === b, open.size, decoders.length]).toEqual([true, false, 0, 2]);
	// Open as long as one of them uses it.
	tiles[0].release();
	expect((await cache.getProxyFrameAt(urls[0], 2))?.timestamp).toBe(2);
	again.release();
	tiles[1].release();
	expect(decoders.map(({ state }) => state)).toEqual(["closed", "closed"]);
	cache.clear();
});
