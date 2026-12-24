import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { CustomVideoEncoder, EncodedPacket, type VideoSample, registerEncoder } from "mediabunny";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { SceneExporter } from "@/services/renderer/scene-exporter";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm/ticks";
import { i420Size, toTvRange } from "./tv-range";

const rgb = (red: number, green: number, blue: number) => (red | (green << 8) | (blue << 16) | (255 << 24)) >>> 0;

/** One color in every pixel, as the brightness and the two colors a video holds. */
function inVideo({ color, width = 2, height = 2 }: { color: number; width?: number; height?: number }) {
	const into = new Uint8Array(i420Size(width, height));
	toTvRange({ pixels: new Uint32Array(width * height).fill(color), width, height, into });
	return into;
}

describe("TV range colors", () => {
	test.each([
		["black", rgb(0, 0, 0), [16, 128, 128]],
		["white", rgb(255, 255, 255), [235, 128, 128]],
		["grey", rgb(128, 128, 128), [126, 128, 128]],
		["red", rgb(255, 0, 0), [63, 102, 240]],
		["green", rgb(0, 255, 0), [173, 42, 26]],
		["blue", rgb(0, 0, 255), [32, 240, 118]],
	])("%s is what BT.709 says", (_name, color, [y, u, v]) => {
		const video = inVideo({ color });
		for (const [at, value] of [y, y, y, y, u, v].entries()) expect(Math.abs(video[at] - value)).toBeLessThanOrEqual(1);
	});

	test("each pixel keeps its place, and four share a color", () => {
		const into = new Uint8Array(i420Size(4, 2));
		const [black, white, red] = [rgb(0, 0, 0), rgb(255, 255, 255), rgb(255, 0, 0)];
		toTvRange({ pixels: Uint32Array.of(black, white, red, red, white, black, red, red), width: 4, height: 2, into });
		expect([...into.subarray(0, 8)]).toEqual([16, 235, 63, 63, 235, 16, 63, 63]);
		expect([...into.subarray(8)]).toEqual([128, 102, 128, 240]);
	});

	test("an odd size fills every byte", () => {
		const video = inVideo({ color: rgb(255, 255, 255), width: 3, height: 5 });
		expect(video).toHaveLength(15 + 2 * 6);
		expect([...video]).toEqual([...new Array(15).fill(235), ...new Array(12).fill(128)]);
	});
});

const SIZE = 18;
const FRAME = Uint8Array.from(atob("gkmDQgAA8AD2ADgkHBhKAAAwYAAAEL///UiMAA=="), (byte) => byte.charCodeAt(0));
/** What encodes the video here, and the frames it was given. Null: not this file's turn. */
let kind: "hardware" | "software" | null = null;
let given: { format: string | null; fullRange: boolean | null; time: number }[] = [];
/** Whether the browser marks a frame of a canvas as full range. */
let canvasFullRange = true;

class RangeEncoder extends CustomVideoEncoder {
	static override supports(_codec: string, config: VideoEncoderConfig) {
		return kind !== null && config.width === SIZE && (kind === "hardware" || config.hardwareAcceleration !== "prefer-hardware");
	}
	init() {}
	// eslint-disable-next-line opencut/prefer-object-params -- mediabunny calls it with (sample, options).
	encode(sample: VideoSample, { keyFrame }: VideoEncoderEncodeOptions) {
		const { fullRange } = sample.colorSpace;
		given.push({ format: sample.format, fullRange, time: sample.timestamp });
		this.onPacket(new EncodedPacket(FRAME, keyFrame ? "key" : "delta", sample.timestamp, sample.duration), {
			decoderConfig: { codec: "vp09.00.10.08", codedWidth: SIZE, codedHeight: SIZE, colorSpace: { primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt709", fullRange } },
		});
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
let open = 0;
class TestFrame {
	readonly format: string;
	readonly colorSpace: VideoColorSpaceInit;
	readonly codedWidth = SIZE;
	readonly codedHeight = SIZE;
	readonly displayWidth = SIZE;
	readonly displayHeight = SIZE;
	readonly timestamp: number;
	readonly duration: number | null;
	// eslint-disable-next-line opencut/prefer-object-params -- a VideoFrame is made with (data, init).
	constructor(readonly data: unknown, readonly init: Partial<VideoFrameBufferInit>) {
		open++;
		this.format = init.format ?? "BGRA";
		this.colorSpace = init.colorSpace ?? { fullRange: canvasFullRange };
		this.timestamp = init.timestamp ?? 0;
		this.duration = init.duration ?? null;
	}
	async copyTo(into: Uint32Array) {
		into.fill(rgb(255, 255, 255));
		return [];
	}
	clone() {
		return new TestFrame(this.data, this.init);
	}
	close() {
		open--;
	}
}
const globals = { HTMLCanvasElement: TestCanvas, OffscreenCanvas: TestCanvas, VideoFrame: TestFrame, document: { createElement: () => new TestCanvas() } };
const before = Object.getOwnPropertyDescriptors(globalThis) as Record<string, PropertyDescriptor>;
const render = spyOn(CanvasRenderer.prototype, "render");

describe("an export", () => {
	beforeAll(() => {
		registerEncoder(RangeEncoder);
		render.mockResolvedValue(undefined);
		for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
	});
	afterAll(() => {
		kind = null;
		render.mockRestore();
		for (const key of Object.keys(globals)) {
			if (before[key]) Object.defineProperty(globalThis, key, before[key]);
			else Reflect.deleteProperty(globalThis, key);
		}
	});
	beforeEach(() => {
		given = [];
		open = 0;
	});

	const run = () => new SceneExporter({ width: SIZE, height: SIZE, fps: { numerator: 10, denominator: 1 }, format: "webm", quality: "high" })
		.export({ rootNode: new RootNode({ duration: mediaTime({ ticks: 0.3 * TICKS_PER_SECOND }) }) });
	const frames = (format: string, fullRange: boolean) => [0, 0.1, 0.2].map((time) => ({ format, fullRange, time }));

	test("where the browser writes full range, its frames are turned into TV range first", async () => {
		kind = "software";
		canvasFullRange = true;
		expect(await run()).toBeInstanceOf(Blob);
		// One black frame shows what the browser does; the video's own frames come after it.
		expect(given[0]).toEqual({ format: "BGRA", fullRange: true, time: 0 });
		expect(given.slice(1)).toEqual(frames("I420", false));
		expect(open).toBe(0);
	});

	test("where a browser without a hardware encoder writes TV range itself, the canvas goes to the encoder", async () => {
		kind = "software";
		canvasFullRange = false;
		await run();
		expect(given.slice(1)).toEqual(frames("BGRA", false));
	});

	test("with a hardware encoder nothing is tried first", async () => {
		kind = "hardware";
		canvasFullRange = false;
		await run();
		expect(given).toEqual(frames("BGRA", false));
	});
});
