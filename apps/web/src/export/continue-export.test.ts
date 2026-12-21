import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { ALL_FORMATS, BlobSource, CustomVideoEncoder, EncodedPacket, EncodedPacketSink, Input, type VideoSample, registerEncoder } from "mediabunny";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { SceneExporter } from "@/services/renderer/scene-exporter";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm/ticks";
import { KeptFrames } from "./kept-frames";
import { UnexpectedBlackFrames } from "./black-frames";
import { VideoEncoderUnsupported } from "./video-encoding";
import { keptFakes } from "./__tests__/kept-fakes";

// A single black 16 × 16 VP9 keyframe, in place of browser encoding; the frame's number goes after it.
const FRAME = Uint8Array.from(atob("gkmDQgAA8AD2ADgkHBhKAAAwYAAAEL///UiMAA=="), (byte) => byte.charCodeAt(0));
const FPS = 10;
const SECONDS = 22;
const FRAMES = FPS * SECONDS;

/** An encoder that gives each frame back as a packet, and says `codec` as its decoder settings. */
let codec: string | null = null;
class FrameEncoder extends CustomVideoEncoder {
	private started = false;
	static override supports(_codec: string, config: VideoEncoderConfig) {
		return codec !== null && config.width === 16 && config.height === 16;
	}
	init() {}
	// eslint-disable-next-line opencut/prefer-object-params -- mediabunny calls it with (sample, options).
	encode(sample: VideoSample, { keyFrame }: VideoEncoderEncodeOptions) {
		const frame = Math.round(sample.timestamp * FPS);
		this.onPacket(new EncodedPacket(new Uint8Array([...FRAME, frame]), keyFrame ? "key" : "delta", sample.timestamp, sample.duration),
			this.started ? undefined : { decoderConfig: { codec: codec!, codedWidth: 16, codedHeight: 16 } });
		this.started = true;
	}
	flush() {}
	close() {}
}

class TestCanvas {
	constructor(public width = 0, public height = 0) {}
	getContext() {
		return { drawImage() {}, fillRect() {} };
	}
}
const globals = { HTMLCanvasElement: TestCanvas, OffscreenCanvas: TestCanvas, document: { createElement: () => new TestCanvas() } };
const before = Object.getOwnPropertyDescriptors(globalThis) as Record<string, PropertyDescriptor>;

let fakes: ReturnType<typeof keptFakes>;
/** The times drawn, in frames. */
let drawn: number[];
let onDraw: (frame: number) => void;
const render = spyOn(CanvasRenderer.prototype, "render");

beforeAll(() => {
	registerEncoder(FrameEncoder);
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
});
afterAll(() => {
	codec = null;
	render.mockRestore();
	for (const key of Object.keys(globals)) {
		if (before[key]) Object.defineProperty(globalThis, key, before[key]);
		else Reflect.deleteProperty(globalThis, key);
	}
});
beforeEach(() => {
	codec = "vp09.00.10.08";
	fakes = keptFakes();
	drawn = [];
	onDraw = () => {};
	render.mockImplementation(async ({ time }) => {
		const frame = Math.round((time / TICKS_PER_SECOND) * FPS);
		drawn.push(frame);
		onDraw(frame);
	});
});
afterEach(() => { codec = null; });

async function run({ signal, black, makeRoom }: { signal?: AbortSignal; black?: () => boolean; makeRoom?: () => boolean } = {}) {
	const kept = await KeptFrames.open({ key: "k", fps: FPS, storage: fakes.storage, locks: fakes.locks });
	const exporter = new SceneExporter({
		width: 16, height: 16, fps: { numerator: FPS, denominator: 1 }, format: "webm", quality: "high", kept: kept!, makeRoom,
		...(black && { pictureCheck: { pictureAt: () => true, sample: () => new Uint8ClampedArray(16).fill(black() ? 0 : 200) } }),
	});
	const continuing: [number, number][] = [];
	exporter.on("continuing", (from, read) => continuing.push([from, read]));
	const outcome = await exporter.export({ rootNode: new RootNode({ duration: mediaTime({ ticks: SECONDS * TICKS_PER_SECOND }) }), signal })
		.catch((error: unknown) => error);
	return { file: outcome instanceof Blob ? outcome : null, error: outcome instanceof Error ? outcome : null, kept: exporter.keptForNext(), continuing };
}

async function packetsOf(file: Blob | null) {
	if (!file) throw new Error("Expected a video");
	const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
	try {
		const video = await input.getPrimaryVideoTrack();
		return (await Array.fromAsync(new EncodedPacketSink(video!).packets())).map(({ type, timestamp, data }) => `${type} ${timestamp.toFixed(3)} ${data.at(-1)}`);
	} finally {
		input.dispose();
	}
}

/** Stops the export once it draws `frame`. */
function stopAt(frame: number) {
	const controller = new AbortController();
	onDraw = (at) => { if (at === frame) controller.abort(); };
	return controller.signal;
}

describe("an export that stopped", () => {
	test("goes on after the frames it kept, and gives the same video as one that did not stop", async () => {
		const whole = await packetsOf((await run()).file);
		expect(whole).toHaveLength(FRAMES);
		expect(drawn).toHaveLength(FRAMES);
		expect(fakes.files.size).toBe(0);

		const stopped = await run({ signal: stopAt(130) });
		expect(stopped).toMatchObject({ file: null, error: null, kept: 100 / FRAMES, continuing: [] });
		drawn = [];
		onDraw = () => {};
		const second = await run();
		expect(drawn).toEqual(Array.from({ length: FRAMES - 100 }, (_, index) => 100 + index));
		expect(await packetsOf(second.file)).toEqual(whole);
		expect(second.continuing[0]).toEqual([100 / FRAMES, 0]);
		expect(second.continuing.at(-1)).toEqual([100 / FRAMES, 1]);
		// The video is whole: nothing is kept any more, nor held.
		expect(fakes.files.size).toBe(0);
		expect(fakes.held.size).toBe(0);
	});

	test("pauses after a frame, for as long as it took, only while it is asked to make room", async () => {
		// A clock that only drawing moves: how busy this computer is does not matter.
		let clock = 0;
		const now = spyOn(performance, "now").mockImplementation(() => clock);
		const later = globalThis.setTimeout;
		const happened: string[] = [];
		const timers = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms = 0) => {
			// The longest pause is 250 ms; the other timers of an export wait for many seconds.
			if (ms > 250) return later(run, ms);
			happened.push(`pause ${ms}`);
			return later(() => { happened.push("over"); run(); }, 1);
		}) as typeof setTimeout);
		const lengths = [40, 40, 40, 90, 400, 40];
		render.mockImplementation(async () => {
			clock += lengths[happened.filter((what) => what === "draw").length] ?? 40;
			happened.push("draw");
		});
		const controller = new AbortController();
		let frame = 0;
		try {
			await run({ signal: controller.signal, makeRoom: () => {
				if (++frame === 6) controller.abort();
				return frame > 2 && frame < 6;
			} });
		} finally {
			now.mockRestore();
			timers.mockRestore();
		}
		expect(happened).toEqual(["draw", "draw", "draw", "pause 40", "over", "draw", "pause 90", "over", "draw", "pause 250", "over", "draw"]);
	});

	test("can stop again and again", async () => {
		expect((await run({ signal: stopAt(60) })).kept).toBe(50 / FRAMES);
		expect((await run({ signal: stopAt(90) })).kept).toBe(50 / FRAMES);
		expect((await run({ signal: stopAt(205) })).kept).toBe(200 / FRAMES);
		onDraw = () => {};
		const { file } = await run();
		expect((await packetsOf(file)).map((packet) => Number(packet.split(" ")[2]))).toEqual(Array.from({ length: FRAMES }, (_, frame) => frame));
	});

	test("starts over with an encoder whose video does not fit the kept frames", async () => {
		await run({ signal: stopAt(130) });
		onDraw = () => {};
		drawn = [];
		codec = "vp09.00.20.08";
		const { file, continuing } = await run();
		expect(drawn).toHaveLength(FRAMES);
		expect(continuing).toEqual([]);
		expect(await packetsOf(file)).toHaveLength(FRAMES);
	});

	test("stops rather than joining two encoders that differ, and then starts over", async () => {
		await run({ signal: stopAt(130) });
		// The same when asked beforehand, another one once it goes on.
		onDraw = () => { codec = "vp09.00.20.08"; };
		const { file, error, kept } = await run();
		expect(file).toBeNull();
		expect(error?.name).toBe("OtherEncoder");
		expect(kept).toBe(0);
		onDraw = () => {};
		drawn = [];
		expect((await run()).file).not.toBeNull();
		expect(drawn).toHaveLength(FRAMES);
	});

	test("makes the frames again from where the picture went black", async () => {
		// The graphics stop drawing at frame 70: an earlier frame comes out black then too.
		let stopped = false;
		onDraw = (frame) => { stopped ||= frame >= 70; };
		const { error, kept } = await run({ black: () => stopped });
		expect(error).toBeInstanceOf(UnexpectedBlackFrames);
		expect(kept).toBe(50 / FRAMES);
	});

	test("starts over after kept frames that cannot be read", async () => {
		await run({ signal: stopAt(130) });
		onDraw = () => {};
		const packets = spyOn(KeptFrames.prototype, "packets").mockImplementation(async function* () { throw new Error("gone"); });
		try {
			expect(await run()).toMatchObject({ file: null, kept: 0, error: { message: "gone" } });
		} finally {
			packets.mockRestore();
		}
		expect(fakes.files.size).toBe(0);
		expect((await run()).file).not.toBeNull();
	});

	test("an encoder the browser lacks leaves what was kept", async () => {
		await run({ signal: stopAt(130) });
		onDraw = () => {};
		const parts = fakes.files.size;
		codec = null;
		const { error } = await run();
		expect(error).toBeInstanceOf(VideoEncoderUnsupported);
		expect(fakes.files.size).toBe(parts);
	});
});
