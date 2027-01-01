import { expect, spyOn, test } from "bun:test";
import { Canvas } from "@napi-rs/canvas";
import { EncodedPacket, EncodedPacketSink, Input, InputVideoTrack, VideoSample, VideoSampleSink } from "mediabunny";
import { TICKS_PER_SECOND } from "@/wasm";
import { VideoCache } from "./service";
import * as renderPerf from "@/diagnostics/render-perf";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildFrameDescriptor } from "@/services/renderer/compositor/frame-descriptor";
import { BlurBackgroundNode } from "@/services/renderer/nodes/blur-background-node";
import { CompoundNode } from "@/services/renderer/nodes/compound-node";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { VideoNode } from "@/services/renderer/nodes/video-node";
import { resolveRenderTree } from "@/services/renderer/resolve";

const ticks = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
const fps = { numerator: 30, denominator: 1 };

class TestCanvas {
	constructor(public width = 0, public height = 0) {}
	getContext() {
		return { canvas: this, clearRect() {} };
	}
}

type TestFrame = { timestamp: number; duration: number };

async function withVideo(
	frames: TestFrame[],
	run: (fixture: {
		file: File;
		starts: number[];
		decoded: number[];
		closed: number[];
		pixels: Map<OffscreenCanvas, TestFrame>;
		decoders: string[];
		/** With `gop`: every frame the decoder works through, the ones from the key frame up to a seek's time too. */
		work: number[];
	}) => Promise<void>,
	{ width = 3840, height = 2160, rotation = 0, seekError, hardwareError, softwareError, draw, transparent = false, gop, hardwareDecoders = Infinity, frameMs = 0 }: {
		width?: number; height?: number; rotation?: number; seekError?: Error;
		/** Frames from one key frame to the next: the packets say where key frames are, and a seek decodes from one. */
		gop?: number;
		/** How long the decoder takes for each frame. */
		frameMs?: number;
		/** What the track says about transparency. */
		transparent?: boolean;
		/** Thrown by a decoder the browser picks itself, as a phone does once its hardware decoders are in use. */
		hardwareError?: Error;
		/** How many of those the device has: one more is refused while they are open. */
		hardwareDecoders?: number;
		/** Thrown by a decoder asked for software. */
		softwareError?: Error;
		draw?: (ctx: OffscreenCanvasRenderingContext2D, frame: TestFrame) => void;
	} = {},
) {
	const previous = Object.getOwnPropertyDescriptors(globalThis);
	const globals = {
		document: { createElement: () => new TestCanvas() },
		OffscreenCanvas: draw ? Canvas : TestCanvas,
	};
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
	}
	const track: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
		displayWidth: { value: width },
		displayHeight: { value: height },
		rotation: { value: rotation },
		canDecode: { value: async () => true },
		canBeTransparent: { value: async () => transparent },
		getDecoderConfig: { value: async () => ({ codec: "avc1.640028", codedWidth: width, codedHeight: height }) },
	});
	const starts: number[] = [];
	const decoded: number[] = [];
	const closed: number[] = [];
	const pixels = new Map<OffscreenCanvas, TestFrame>();
	const decoders: string[] = [];
	const work: number[] = [];
	let hardwareOpen = 0;
	const trackSpy = spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(track);
	const keyAt = (index: number) => frames[Math.floor(index / gop!) * gop!];
	const indexAt = (time: number) => Math.max(0, frames.findLastIndex((frame) => frame.timestamp <= time));
	const keySpies = gop === undefined ? [] : [
		spyOn(EncodedPacketSink.prototype, "getKeyPacket").mockImplementation(async (time: number) =>
			({ timestamp: keyAt(indexAt(time)).timestamp }) as EncodedPacket),
		spyOn(EncodedPacketSink.prototype, "getNextKeyPacket").mockImplementation(async (packet: EncodedPacket) => {
			const next = frames[indexAt(packet.timestamp) + gop];
			return next ? ({ timestamp: next.timestamp }) as EncodedPacket : null;
		}),
	];
	const sampleSpy = spyOn(VideoSampleSink.prototype, "samples").mockImplementation(
		async function* (this: VideoSampleSink, start = 0) {
			starts.push(start);
			const config = await (this as unknown as { _track: InputVideoTrack })._track.getDecoderConfig();
			const decoder = config?.hardwareAcceleration ?? "browser's choice";
			decoders.push(decoder);
			if (seekError) throw seekError;
			if (hardwareError && decoder !== "prefer-software") throw hardwareError;
			if (softwareError && decoder === "prefer-software") throw softwareError;
			const hardware = decoder !== "prefer-software";
			if (hardware && hardwareOpen >= hardwareDecoders) throw new Error("No decoder left");
			if (hardware) hardwareOpen++;
			try {
				const after = frames.findIndex((frame) => frame.timestamp > start);
				const first = after < 0 ? frames.length - 1 : Math.max(0, after - 1);
				if (gop !== undefined) work.push(...frames.slice(frames.indexOf(keyAt(first)), first).map(({ timestamp }) => timestamp));
				for (const frame of frames.slice(first)) {
					if (frameMs) await Bun.sleep(frameMs);
					decoded.push(frame.timestamp);
					work.push(frame.timestamp);
					const sample: VideoSample = Object.create(VideoSample.prototype, {
						timestamp: { value: frame.timestamp },
						duration: { value: frame.duration },
						drawWithFit: {
							value: (ctx: OffscreenCanvasRenderingContext2D, options: { fit: string; rotation: number }) => {
								expect(options).toEqual({ fit: "fill", rotation });
								draw?.(ctx, frame);
								pixels.set(ctx.canvas, frame);
							},
						},
						close: { value: () => closed.push(frame.timestamp) },
					});
					yield sample;
				}
			} finally {
				if (hardware) hardwareOpen--;
			}
		},
	);
	try {
		await run({ file: new File([], "source.webm"), starts, decoded, closed, pixels, decoders, work });
	} finally {
		for (const spy of keySpies) spy.mockRestore();
		sampleSpy.mockRestore();
		trackSpy.mockRestore();
		for (const key of Object.keys(globals)) {
			if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
}

function clip(file: File, trimStart = 0, zoom = 1, mediaId = "source") {
	return new VideoNode({
		mediaId, file, url: "blob:source",
		trimStart: ticks(trimStart), trimEnd: 0, timeOffset: 0, duration: ticks(40),
		transform: { scaleX: zoom, scaleY: zoom, position: { x: 0, y: 0 }, rotate: 0 },
		opacity: 1,
	});
}

async function resolveFrame(renderer: CanvasRenderer, node: RootNode, seconds: number) {
	try {
		await resolveRenderTree({ renderer, node, time: ticks(seconds) });
		return await buildFrameDescriptor({ renderer, node });
	} finally {
		renderer.videoCache.finishFrame();
	}
}

function rendererAt(renderScale = 0.25, exactFrames = false) {
	return new CanvasRenderer({ width: 3840, height: 2160, fps, renderScale, exactFrames });
}

const constantRate = (seconds: number) => Array.from({ length: seconds * 30 }, (_, i) => ({
	timestamp: i / 30,
	duration: 1 / 30,
}));

test.each(["preview", "export"])("%s video textures retain alpha when a frame surface is reused", (mode) =>
	withVideo(constantRate(1), async ({ file }) => {
		const renderer = rendererAt(mode === "preview" ? 0.25 : 1, mode === "export");
		const node = new RootNode({ duration: ticks(1) }).add(clip(file));
		const textureAt = async (time: number) => {
			const { textures } = await resolveFrame(renderer, node, time);
			const [texture] = textures;
			if (texture?.kind !== "external" || !(texture.source instanceof OffscreenCanvas)) {
				throw new Error("Missing video frame texture");
			}
			return texture.source;
		};
		try {
			const first = await textureAt(0);
			const ctx = first.getContext("2d")!;
			expect(ctx.getImageData(0, 0, 1, 1).data[3]).toBe(255);
			expect(ctx.getImageData(first.width - 1, 0, 1, 1).data[3]).toBe(0);
			expect(await textureAt(1 / 30)).toBe(first);
			expect(ctx.getImageData(0, 0, 1, 1).data[3]).toBe(0);
			expect(ctx.getImageData(first.width - 1, 0, 1, 1).data[3]).toBe(255);
		} finally {
			renderer.videoCache.clear();
		}
	}, {
		width: 16, height: 16,
		draw: (ctx, frame) => {
			const half = ctx.canvas.width / 2;
			ctx.fillStyle = "red";
			ctx.fillRect(frame.timestamp === 0 ? 0 : half, 0, half, ctx.canvas.height);
		},
	}));

test("overlapping clips keep distinct source pixels and a matching blur background shares the decode", () =>
	withVideo(constantRate(12), async ({ file, starts, pixels }) => {
		const renderer = rendererAt();
		const lower = clip(file, 1);
		const upper = clip(file, 10);
		const backdrop = new BlurBackgroundNode({
			mediaId: "source", file, url: "blob:source", mediaType: "video",
			timeOffset: 0, duration: ticks(1), trimStart: ticks(1), trimEnd: 0, blurIntensity: 20,
		});
		const node = new RootNode({ duration: ticks(1) }).add(backdrop).add(lower).add(upper);
		try {
			for (const time of [0, 1 / 30]) {
				const { textures } = await resolveFrame(renderer, node, time);
				const sources = textures.filter((texture) => texture.kind === "external");
				expect(sources.map(({ version }) => version)).toEqual([1 + time, 10 + time]);
				expect(backdrop.resolved?.backdropSource.source).toBe(lower.resolved?.source);
				expect(sources.map(({ source }) => pixels.get(source as OffscreenCanvas)?.timestamp))
					.toEqual([1 + time, 10 + time]);
			}
			expect(starts).toEqual([1, 10]);
		} finally {
			renderer.videoCache.clear();
		}
	}));

test("quarter preview uploads 960 × 540 for 4K and increases its budget for a zoom; exact stays 4K", () =>
	withVideo(constantRate(1), async ({ file, starts }) => {
		const preview = rendererAt();
		const exact = rendererAt(0.25, true);
		const video = clip(file);
		const node = new RootNode({ duration: ticks(1) }).add(video);
		try {
			const quarter = await resolveFrame(preview, node, 0);
			expect(quarter.textures[0]).toMatchObject({ width: 960, height: 540 });
			video.params.transform.scaleX = 2;
			video.params.transform.scaleY = 2;
			const zoomed = await resolveFrame(preview, node, 1 / 30);
			expect(zoomed.textures[0]).toMatchObject({ width: 1920, height: 1080 });
			expect(zoomed.frame.items[0]).toMatchObject({ transform: { width: 1920, height: 1080 } });
			const captured = await resolveFrame(exact, node, 1 / 30);
			expect(captured.textures[0]).toMatchObject({ width: 3840, height: 2160 });
			expect(starts).toEqual([0, 1 / 30]);
		} finally {
			preview.videoCache.clear();
			exact.videoCache.clear();
		}
	}));

test("rotated portrait video preserves its layout and supplies enough pixels for a cover background", () =>
	withVideo(constantRate(1), async ({ file, starts }) => {
		const renderer = rendererAt();
		const video = clip(file);
		const backdrop = new BlurBackgroundNode({
			mediaId: "source", file, url: "blob:source", mediaType: "video",
			timeOffset: 0, duration: ticks(1), trimStart: 0, trimEnd: 0, blurIntensity: 20,
		});
		const node = new RootNode({ duration: ticks(1) }).add(backdrop).add(video);
		try {
			const { frame, textures } = await resolveFrame(renderer, node, 0);
			expect(frame.items[1]).toMatchObject({ transform: { width: 303.75, height: 540 } });
			expect(textures[1]).toMatchObject({ width: 382, height: 679 });
			expect(backdrop.resolved?.backdropSource.source).toMatchObject({ width: 1080, height: 1920 });
			expect(starts).toEqual([0]);
		} finally {
			renderer.videoCache.clear();
		}
	}, { width: 2160, height: 3840, rotation: 90 }));

test("exact video rasterization fits the device while retaining the original display geometry", () =>
	withVideo(constantRate(1), async ({ file, starts }) => {
		const cache = new VideoCache();
		try {
			const limited = await cache.getFrameAt({ file, time: 0, maxTextureDimension: 4096 });
			expect(limited).toMatchObject({
				canvas: { width: 2304, height: 4096 },
				sourceWidth: 4320,
				sourceHeight: 7680,
			});
			const full = await cache.getFrameAt({ file, time: 0, maxTextureDimension: 8192 });
			expect(full?.canvas).toMatchObject({ width: 4320, height: 7680 });
			expect(starts).toEqual([0]);
		} finally {
			cache.clear();
		}
	}, { width: 4320, height: 7680, rotation: 90 }));

test("interleaved preview and exact consumers keep their decode cursors and surfaces", () =>
	withVideo(constantRate(32), async ({ file, starts }) => {
		const preview = rendererAt();
		const exact = rendererAt(1, true);
		const previewTree = new RootNode({ duration: ticks(31) }).add(clip(file));
		const exactTree = new RootNode({ duration: ticks(31) }).add(clip(file));
		try {
			for (let index = 0; index < 5; index++) {
				const low = await resolveFrame(preview, previewTree, 30 + index / 30);
				const full = await resolveFrame(exact, exactTree, index / 30);
				expect(low.textures[0]).toMatchObject({ version: 30 + index / 30, width: 960, height: 540 });
				expect(full.textures[0]).toMatchObject({ version: index / 30, width: 3840, height: 2160 });
			}
			expect(starts).toEqual([30, 0]);
		} finally {
			preview.videoCache.clear();
			exact.videoCache.clear();
		}
	}));

test.each([{ duration: 0 }, { duration: 0.033 }])("timestamp gaps retain the active sample with duration $duration", ({ duration }) => {
	const frames = Array.from({ length: 12 }, (_, index) => ({ timestamp: index * 0.034, duration }));
	return withVideo(frames, async ({ file, starts, decoded }) => {
		const cache = new VideoCache();
		try {
			for (let index = 0; index < 10; index++) {
				const timestamp = frames[index].timestamp;
				const atStart = await cache.getFrameAt({ file, time: timestamp });
				cache.finishFrame();
				const inGap = await cache.getFrameAt({ file, time: timestamp + 0.0335 });
				cache.finishFrame();
				expect(atStart?.timestamp).toBe(timestamp);
				expect(inGap?.timestamp).toBe(timestamp);
				expect(inGap?.canvas).toBe(atStart?.canvas);
			}
			expect(starts).toEqual([0]);
			expect(decoded).toHaveLength(11);
		} finally {
			cache.clear();
		}
	});
});

test("skipped display ticks keep the cursor current after two seconds of playback", () =>
	withVideo(constantRate(3), async ({ file, starts, decoded, closed }) => {
		const cache = new VideoCache();
		try {
			for (let index = 0; index < 65; index++) {
				const frame = await cache.getFrameAt({ file, time: index / 30 });
				expect(frame?.timestamp).toBe(index / 30);
				cache.finishFrame();
			}
			const skipped = await cache.getFrameAt({ file, time: 67 / 30 });
			expect(skipped?.timestamp).toBe(67 / 30);
			expect(starts).toEqual([0]);
			cache.finishFrame();
			cache.finishFrame(); // The track has no visible use on this output frame.
			await Promise.resolve();
			expect(closed).toEqual(decoded);
		} finally {
			cache.clear();
		}
	}));

test("render diagnostics count a scrub's steps, restarts, decoded frames and redraws; nothing is counted while they are off (#1640)", () =>
	withVideo(constantRate(4), async ({ file, starts }) => {
		const counted = spyOn(renderPerf, "incrementCounter");
		const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
		const cache = new VideoCache();
		try {
			await cache.getFrameAt({ file, time: 0 });
			cache.finishFrame();
			expect(counted).not.toHaveBeenCalled();
			Object.defineProperty(globalThis, "window", { value: { __renderPerf: true }, configurable: true, writable: true });
			// Packets that cannot say where key frames are: forward under 2 s steps; back, or 2 s and more ahead,
			// restarts from a key frame.
			for (const time of [1, 0.5, 3]) {
				await cache.getFrameAt({ file, time });
				cache.finishFrame();
			}
			const totals = new Map<string, number>();
			for (const [{ name, by = 1 }] of counted.mock.calls) totals.set(name, (totals.get(name) ?? 0) + by);
			expect(starts).toEqual([0, 0.5, 3]);
			expect(totals.get("videoSeekRestart")).toBe(2);
			expect(totals.get("videoSeekStep")).toBe(1);
			expect(totals.get("videoRasterize")).toBe(3);
			expect(totals.get("videoFrameAdvanced")).toBeGreaterThanOrEqual(30);
		} finally {
			cache.clear();
			counted.mockRestore();
			if (saved) Object.defineProperty(globalThis, "window", saved);
			else Reflect.deleteProperty(globalThis, "window");
		}
	}));

test("a video that can be transparent is counted under its own names (#1640)", () =>
	withVideo(constantRate(2), async ({ file }) => {
		const counted = spyOn(renderPerf, "incrementCounter");
		const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", { value: { __renderPerf: true }, configurable: true, writable: true });
		const cache = new VideoCache();
		try {
			await cache.getFrameAt({ file, time: 0 });
			cache.finishFrame();
			await cache.getFrameAt({ file, time: 1.5 });
			cache.finishFrame();
			expect(counted.mock.calls.map(([{ name }]) => name)).toContain("videoRasterize.alpha");
		} finally {
			cache.clear();
			counted.mockRestore();
			if (saved) Object.defineProperty(globalThis, "window", saved);
			else Reflect.deleteProperty(globalThis, "window");
		}
	}, { transparent: true }));

test("a delayed first sample is visible before its presentation timestamp without repeated seeks", () =>
	withVideo([
		{ timestamp: 0.5, duration: 0.05 },
		{ timestamp: 0.6, duration: 0.05 },
	], async ({ file, starts }) => {
		const cache = new VideoCache();
		try {
			for (const [time, timestamp] of [[0, 0.5], [0.25, 0.5], [0.56, 0.5], [0.6, 0.6]]) {
				expect((await cache.getFrameAt({ file, time }))?.timestamp).toBe(timestamp);
				cache.finishFrame();
			}
			expect(starts).toEqual([0]);
		} finally {
			cache.clear();
		}
	}));

test("leaving an outer compound drops the video surfaces held by nested nodes", () =>
	withVideo(constantRate(1), async ({ file }) => {
		const renderer = rendererAt();
		const video = clip(file);
		const inner = new CompoundNode({
			...video.params,
			content: new RootNode({ duration: ticks(1) }).add(video),
		});
		const outer = new CompoundNode({
			...video.params, duration: ticks(1),
			content: new RootNode({ duration: ticks(1) }).add(inner),
		});
		const root = new RootNode({ duration: ticks(2) }).add(outer);
		try {
			// Resolve only: descriptor construction for a compound needs the real compositor.
			await resolveRenderTree({ renderer, node: root, time: 0 });
			renderer.videoCache.finishFrame();
			expect(video.resolved?.source).toBeInstanceOf(TestCanvas);
			await resolveRenderTree({ renderer, node: root, time: ticks(1) });
			renderer.videoCache.finishFrame();
			expect(video.resolved).toBeNull();
		} finally {
			renderer.videoCache.clear();
		}
	}));

test("identical requests share a frame while distinct exact times remain available", () =>
	withVideo(constantRate(4), async ({ file, starts }) => {
		const cache = new VideoCache();
		try {
			const get = (time: number) => cache.getFrameAt({ file, time });
			const [early, middle, duplicate, late] = await Promise.all([get(0), get(1), get(1), get(3)]);
			expect([early?.timestamp, middle?.timestamp, late?.timestamp]).toEqual([0, 1, 3]);
			expect(duplicate).toBe(middle);
			expect(starts).toEqual([0, 1, 3]);
		} finally {
			cache.clear();
		}
	}));

test("a read that goes on beside a given-up one closes every frame once and shows its own", () =>
	withVideo(constantRate(1), async ({ file, starts, decoded, closed }) => {
		const cache = new VideoCache();
		await cache.getFrameAt({ file, time: 0 });
		cache.finishFrame();
		const stop = new AbortController();
		const given = cache.getFrameAt({ file, time: 0.1, signal: stop.signal }).catch(() => "given up");
		await Bun.sleep(1);
		stop.abort();
		expect(await given).toBe("given up");
		cache.finishFrame();
		expect((await cache.getFrameAt({ file, time: 0.2 }))?.timestamp).toBe(0.2);
		expect(starts).toEqual([0]);
		cache.clear();
		await Bun.sleep(30);
		const inOrder = (times: number[]) => times.toSorted((a, b) => a - b);
		expect(inOrder(closed)).toEqual(inOrder(decoded));
	}, { frameMs: 5 }));

test.each([
	{ seekError: undefined, message: "No video frames could be decoded" },
	{ seekError: new Error("Invalid packet"), message: "Invalid packet" },
])("strict export reads report $message", ({ seekError, message }) =>
	withVideo([], async ({ file }) => {
		const cache = new VideoCache();
		try {
			await expect(cache.getFrameAt({ file, time: 0, throwOnSeekError: true })).rejects.toThrow(message);
		} finally {
			cache.clear();
		}
	}, { seekError }));

test("a full-resolution snapshot can omit a failed video seek", () =>
	withVideo([], async ({ file }) => {
		const snapshot = rendererAt(1, true);
		try {
			const root = new RootNode({ duration: ticks(1) }).add(clip(file));
			const { textures } = await resolveFrame(snapshot, root, 0);
			expect(textures).toEqual([]);
		} finally {
			snapshot.videoCache.clear();
		}
	}, { seekError: new Error("Invalid packet") }));

test("preview keeps drawing other layers and only opens a broken video once", () =>
	withVideo(constantRate(1), async ({ file }) => {
		const renderer = rendererAt();
		const broken = clip(new File(["broken"], "broken.mp4"), 0, 1, "broken");
		const node = new RootNode({ duration: ticks(1) }).add(broken).add(clip(file));
		const open = spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValueOnce(null);
		const disposed = spyOn(Input.prototype, "dispose");
		try {
			for (const time of [0, 1 / 30]) {
				const { frame } = await resolveFrame(renderer, node, time);
				expect(frame.items).toHaveLength(1);
				expect(broken.resolved).toBeNull();
			}
			expect(open).toHaveBeenCalledTimes(2);
			expect(disposed).toHaveBeenCalledTimes(1);
		} finally {
			renderer.videoCache.clear();
			disposed.mockRestore();
		}
	}));

test.each([0, 2])("strict reads distinguish a held last frame from an early end (last packet at %d)", (lastPacketTime) =>
	withVideo([{ timestamp: 0, duration: 1 }], async ({ file }) => {
		const cache = new VideoCache();
		const packet = spyOn(EncodedPacketSink.prototype, "getPacket")
			.mockResolvedValue(new EncodedPacket(Uint8Array.of(1), "key", lastPacketTime, 1));
		try {
			const read = (time: number) => cache.getFrameAt({ file, time, throwOnSeekError: true });
			expect((await read(0))?.timestamp).toBe(0);
			cache.finishFrame();
			if (lastPacketTime === 0) expect((await read(1))?.timestamp).toBe(0);
			else await expect(read(1)).rejects.toThrow("Video decoding ended before the last packet");
			expect(packet).toHaveBeenCalledWith(Infinity, { metadataOnly: true });
		} finally {
			cache.clear();
			packet.mockRestore();
		}
	}));

test("an aborted read stops waiting for an open or a decode that never settles", () =>
	withVideo(constantRate(1), async ({ file }) => {
		const cache = new VideoCache();
		const open = spyOn(Input.prototype, "getPrimaryVideoTrack").mockImplementationOnce(() => new Promise(() => {}));
		const decode = spyOn(VideoSampleSink.prototype, "samples").mockImplementationOnce(async function* () {
			await new Promise(() => {});
		});
		try {
			for (const hang of ["open", "decode"]) {
				const stop = new AbortController();
				const read = cache.getFrameAt({ file: hang === "open" ? new File(["x"], "hangs.mp4") : file, time: 0, signal: stop.signal });
				await new Promise((resolve) => setTimeout(resolve, 5));
				stop.abort(new Error(`stopped during the ${hang}`));
				expect(await Promise.race([read.then(() => "read", (error: Error) => error.message), new Promise((resolve) => setTimeout(() => resolve("still waiting"), 50))]))
					.toBe(`stopped during the ${hang}`);
				cache.clear();
			}
		} finally {
			cache.clear();
			open.mockRestore();
			decode.mockRestore();
		}
	}));

test("a video whose hardware decoder fails is decoded in software, also when it is opened again", () =>
	withVideo(constantRate(4), async ({ file, decoders }) => {
		const cache = new VideoCache();
		try {
			const read = (time: number) => cache.getFrameAt({ file, time, throwOnSeekError: true });
			expect((await read(0))?.timestamp).toBe(0);
			expect(decoders).toEqual(["browser's choice", "prefer-software"]);
			cache.finishFrame();
			// A frame without the clip lets the file go; the next one opens it again, in software at once.
			cache.finishFrame();
			expect((await read(3))?.timestamp).toBe(3);
			expect(decoders).toEqual(["browser's choice", "prefer-software", "prefer-software"]);
		} finally {
			cache.clear();
		}
	}, { hardwareError: new Error("Decoding error") }));

test("a superseded frame keeps a video in software; a full clear tries hardware again", () =>
	withVideo(constantRate(4), async ({ file, decoders }) => {
		const cache = new VideoCache();
		try {
			const read = (time: number) => cache.getFrameAt({ file, time, throwOnSeekError: true });
			expect((await read(0))?.timestamp).toBe(0);
			cache.clear({ keepSoftwareFiles: true });
			expect((await read(1))?.timestamp).toBe(1);
			expect(decoders).toEqual(["browser's choice", "prefer-software", "prefer-software"]);
			cache.clear();
			expect((await read(2))?.timestamp).toBe(2);
			expect(decoders.slice(3)).toEqual(["browser's choice", "prefer-software"]);
		} finally {
			cache.clear();
		}
	}, { hardwareError: new Error("Decoding error") }));

test("a video that fails in software too reports the software error after one more try", () =>
	withVideo(constantRate(1), async ({ file, decoders }) => {
		const cache = new VideoCache();
		try {
			await expect(cache.getFrameAt({ file, time: 0, throwOnSeekError: true })).rejects.toThrow("Invalid packet");
			expect(decoders).toEqual(["browser's choice", "prefer-software"]);
		} finally {
			cache.clear();
		}
	}, { hardwareError: new Error("Decoding error"), softwareError: new Error("Invalid packet") }));

const at60 = (seconds: number) => Array.from({ length: seconds * 60 }, (_, i) => ({ timestamp: i / 60, duration: 1 / 60 }));

test("a jump past the next key frame restarts from the target's key frame; within a long key frame interval it decodes on (#1641)", async () => {
	// A key frame every 12 frames: 1.5 s ahead, the restart decodes at most one interval to get there.
	await withVideo(at60(4), async ({ file, starts, work }) => {
		const cache = new VideoCache();
		try {
			await cache.getFrameAt({ file, time: 0 });
			cache.finishFrame();
			const before = work.length;
			expect((await cache.getFrameAt({ file, time: 1.5 }))?.timestamp).toBe(1.5);
			cache.finishFrame();
			expect(starts).toEqual([0, 1.5]);
			expect(work.length - before).toBeLessThanOrEqual(12);
			// A key frame just past the frame shown (1.6 s, from 92/60): decoding on is no dearer than restarting there.
			for (const time of [92 / 60, 1.75]) {
				expect((await cache.getFrameAt({ file, time }))?.timestamp).toBe(time);
				cache.finishFrame();
			}
			expect(starts).toEqual([0, 1.5]);
		} finally {
			cache.clear();
		}
	}, { gop: 12 });
	// A key frame every 240 frames: the same jump decodes on from the frame shown.
	await withVideo(at60(6), async ({ file, starts }) => {
		const cache = new VideoCache();
		try {
			await cache.getFrameAt({ file, time: 0 });
			cache.finishFrame();
			expect((await cache.getFrameAt({ file, time: 1.5 }))?.timestamp).toBe(1.5);
			cache.finishFrame();
			// 2 s on, where the step used to stop, is still in the same interval.
			expect((await cache.getFrameAt({ file, time: 3.5 }))?.timestamp).toBe(3.5);
			cache.finishFrame();
			expect(starts).toEqual([0]);
		} finally {
			cache.clear();
		}
	}, { gop: 240 });
});

test("a failed key frame lookup decides by the 2 s rule once; the next lookup is asked again (#1641)", () =>
	withVideo(at60(4), async ({ file, starts }) => {
		const cache = new VideoCache();
		const lookup = EncodedPacketSink.prototype.getKeyPacket as unknown as { mockImplementationOnce(read: () => Promise<never>): void };
		try {
			await cache.getFrameAt({ file, time: 0 });
			cache.finishFrame();
			lookup.mockImplementationOnce(async () => {
				throw new Error("read failed");
			});
			// 1.5 s on, without the key frame's time: decoded on.
			expect((await cache.getFrameAt({ file, time: 1.5 }))?.timestamp).toBe(1.5);
			cache.finishFrame();
			expect(starts).toEqual([0]);
			// 1.5 s further, the key frame at 3 s is known again: restarted there.
			expect((await cache.getFrameAt({ file, time: 3 }))?.timestamp).toBe(3);
			cache.finishFrame();
			expect(starts).toEqual([0, 3]);
		} finally {
			cache.clear();
		}
	}, { gop: 12 }));

test("after a seek before the first frame, a jump within that frame's key frame interval decodes on (#1641)", () =>
	withVideo(at60(2).slice(30), async ({ file, starts }) => {
		const cache = new VideoCache();
		try {
			// The picture starts at 0.5 s: a read at 0 shows that frame.
			expect((await cache.getFrameAt({ file, time: 0 }))?.timestamp).toBe(0.5);
			cache.finishFrame();
			// 40/60 has the key frame at 0.5 s, the frame shown: decoding on is cheaper than restarting there.
			expect((await cache.getFrameAt({ file, time: 40 / 60 }))?.timestamp).toBe(40 / 60);
			cache.finishFrame();
			expect(starts).toEqual([0]);
		} finally {
			cache.clear();
		}
	}, { gop: 12 }));

test("two seconds of playback read on with one samples() call, across key frames (#1641)", () =>
	withVideo(at60(3), async ({ file, starts }) => {
		const cache = new VideoCache();
		const lookups = spyOn(EncodedPacketSink.prototype, "getKeyPacket");
		try {
			for (let index = 0; index <= 120; index++) {
				expect((await cache.getFrameAt({ file, time: index / 60 }))?.timestamp).toBe(index / 60);
				cache.finishFrame();
			}
			expect(starts).toEqual([0]);
			// Frame by frame, no key frame is looked up.
			expect(lookups).not.toHaveBeenCalled();
		} finally {
			cache.clear();
			lookups.mockRestore();
		}
	}, { gop: 12 }));

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a moment opened ahead waits while the clip before it plays, and plays on from there", () =>
	withVideo(constantRate(5), async ({ file, starts, decoded, closed }) => {
		const cache = new VideoCache();
		const frame = async (time: number) => {
			const { timestamp } = (await cache.getFrameAt({ file, time }))!;
			cache.finishFrame();
			return timestamp;
		};
		try {
			await frame(0);
			cache.readAhead([{ file, time: 3 }]);
			await settled();
			expect([cache.isOpenAt(file, 1 / 30), cache.isOpenAt(file, 3), cache.isOpenAt(file, 2)]).toEqual([true, true, false]);
			// The same again keeps it; the clip that plays does not use it.
			cache.readAhead([{ file, time: 3 }]);
			expect(await frame(1 / 30)).toBe(1 / 30);
			expect(await frame(3)).toBe(3);
			expect(await frame(3 + 1 / 30)).toBe(3 + 1 / 30);
			expect(starts).toEqual([0, 3]);
			cache.clear();
			await settled();
			expect(closed.toSorted()).toEqual(decoded.toSorted());
		} finally {
			cache.clear();
		}
	}));

test("a cut back to a moment just before keeps each clip on its own decoder", () =>
	withVideo(constantRate(5), async ({ file, starts }) => {
		const cache = new VideoCache();
		const frame = async (time: number) => {
			const { timestamp } = (await cache.getFrameAt({ file, time }))!;
			cache.finishFrame();
			return timestamp;
		};
		try {
			// The clip that plays goes past the moment the next one starts from.
			await frame(59 / 30);
			cache.readAhead([{ file, time: 2 }]);
			await settled();
			expect([await frame(2), await frame(61 / 30), await frame(62 / 30)]).toEqual([2, 61 / 30, 62 / 30]);
			expect([await frame(2), await frame(61 / 30)]).toEqual([2, 61 / 30]);
			expect(starts).toEqual([59 / 30, 2]);
		} finally {
			cache.clear();
		}
	}));

test("a frame that comes before its moment is decoded waits for it, and one that is left out is closed", () =>
	withVideo(constantRate(5), async ({ file, starts, decoded, closed }) => {
		const cache = new VideoCache();
		try {
			await cache.getFrameAt({ file, time: 0 });
			cache.finishFrame();
			cache.readAhead([{ file, time: 2 }, { file, time: 4 }]);
			await Promise.resolve();
			await Promise.resolve();
			expect((await cache.getFrameAt({ file, time: 2 + 1 / 30 }))?.timestamp).toBe(2 + 1 / 30);
			cache.finishFrame();
			await settled();
			cache.readAhead([]);
			expect(cache.isOpenAt(file, 4)).toBe(false);
			expect(starts).toEqual([0, 2, 4]);
			cache.clear();
			await settled();
			expect(closed.toSorted()).toEqual(decoded.toSorted());
		} finally {
			cache.clear();
		}
	}));

test("a file that gets no decoder ahead is not opened ahead any more, and its frame still tries the hardware first", () =>
	withVideo(constantRate(5), async ({ file, decoders }) => {
		const cache = new VideoCache();
		try {
			expect(cache.opensAhead(file)).toBe(true);
			cache.readAhead([{ file, time: 2 }]);
			await settled();
			expect([cache.isOpenAt(file, 2), cache.opensAhead(file)]).toEqual([false, false]);
			cache.readAhead([{ file, time: 2 }]);
			expect(decoders).toEqual(["browser's choice"]);
			expect((await cache.getFrameAt({ file, time: 2 }))?.timestamp).toBe(2);
			expect(decoders).toEqual(["browser's choice", "browser's choice", "prefer-software"]);
		} finally {
			cache.clear();
		}
	}, { hardwareError: new Error("Decoding error") }));

test("closing a file while it opens ahead says nothing about the device", () =>
	withVideo(constantRate(5), async ({ file }) => {
		const cache = new VideoCache();
		try {
			cache.readAhead([{ file, time: 2 }]);
			await settled();
			cache.readAhead([{ file, time: 3 }]);
			cache.readAhead([]);
			await settled();
			cache.readAhead([{ file, time: 4 }]);
			cache.clear();
			await settled();
			expect(cache.opensAhead(file)).toBe(true);
		} finally {
			cache.clear();
		}
	}));

test("a device with one decoder: what was opened ahead makes room for the frame, and nothing is after two refusals", () =>
	withVideo(constantRate(5), async ({ file, decoders }) => {
		const [second, third] = [new File([], "second.webm"), new File([], "third.webm")];
		const cache = new VideoCache();
		try {
			// One more than there are: the refused one closes the other too.
			cache.readAhead([{ file, time: 2 }, { file: second, time: 1 }]);
			await settled();
			expect([cache.isOpenAt(file, 2), cache.opensAhead(file), cache.opensAhead(second)]).toEqual([false, true, false]);
			expect((await cache.getFrameAt({ file: second, time: 1 }))?.timestamp).toBe(1);
			cache.finishFrame();
			expect(decoders).toEqual(Array(3).fill("browser's choice"));
			cache.readAhead([{ file, time: 2 }]);
			await settled();
			expect([file, second, third].map((each) => cache.opensAhead(each))).toEqual([false, false, false]);
			expect((await cache.getFrameAt({ file: second, time: 1 + 1 / 30 }))?.timestamp).toBe(1 + 1 / 30);
			cache.clear({ keepSoftwareFiles: true });
			expect(cache.opensAhead(third)).toBe(false);
			cache.clear();
			expect(cache.opensAhead(file)).toBe(true);
		} finally {
			cache.clear();
		}
	}, { hardwareDecoders: 1 }));
