import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { TICKS_PER_SECOND } from "@/wasm";
import * as lottieTools from "@/lottie/lottie-tools";
import type { MediaAsset } from "@/media/types";
import type { ImageElement, SceneTracks } from "@/timeline";
import { CanvasRenderer } from "./canvas-renderer";
import { BlurBackgroundNode } from "./nodes/blur-background-node";
import { LottieNode } from "./nodes/lottie-node";
import { RootNode } from "./nodes/root-node";
import * as graphics from "./renderer-device";
import { resolveRenderTree } from "./resolve";
import { buildScene } from "./scene-builder";

const second = TICKS_PER_SECOND;
const file = new File(["{}"], "confetti.json", { type: "application/json" });
const lottie = ({ start = 0, trimStart = 0, scale = 1 } = {}) => new LottieNode({
	mediaId: "confetti", file, width: 500, height: 500,
	timeOffset: start * second, duration: 3 * second, trimStart: trimStart * second, trimEnd: 0, opacity: 1,
	transform: { scaleX: scale, scaleY: scale, position: { x: 0, y: 0 }, rotate: 0 },
});

type RenderArgs = { id: string; width: number; height: number; seconds: number };
type LottieTools = Awaited<ReturnType<typeof lottieTools.loadLottieTools>>;
let calls: RenderArgs[] = [];
let failWith: Error | null = null;
let restore: () => void = () => {};
beforeEach(() => {
	calls = [];
	failWith = null;
	const limits = spyOn(graphics, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
	const tools = spyOn(lottieTools, "loadLottieTools").mockImplementation(async () => ({
		renderLottieFrame: async (args: RenderArgs) => {
			calls.push({ id: args.id, width: args.width, height: args.height, seconds: args.seconds });
			if (failWith) throw failWith;
			return { width: args.width, height: args.height };
		},
	}) as unknown as LottieTools);
	// The renderer makes its output canvas when created; these tests read only what was resolved.
	const doc = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", { value: { createElement: () => ({ width: 0, height: 0 }) }, configurable: true });
	restore = () => {
		limits.mockRestore();
		tools.mockRestore();
		if (doc) Object.defineProperty(globalThis, "document", doc);
		else Reflect.deleteProperty(globalThis, "document");
	};
});
afterEach(() => restore());

const renderer = (options: { renderScale?: number; onMediaFailure?: (id: string, error: unknown) => void } = {}) =>
	new CanvasRenderer({ width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 }, ...options });

test("a Lottie clip draws the animation's frame for its own time, fitted to the canvas", async () => {
	const node = lottie({ start: 1 });
	await resolveRenderTree({ node: new RootNode({ duration: 5 * second }).add(node), renderer: renderer(), time: 2.5 * second });
	expect(calls).toEqual([{ id: "confetti", width: 1080, height: 1080, seconds: 1.5 }]);
	expect(node.resolved?.sourceWidth).toBe(1080);
});

test("the later part of a split clip goes on where the first part stopped", async () => {
	const node = lottie({ start: 4, trimStart: 2 });
	await resolveRenderTree({ node: new RootNode({ duration: 8 * second }).add(node), renderer: renderer(), time: 4.5 * second });
	expect(calls.map(({ seconds }) => seconds)).toEqual([2.5]);
});

test("a clip scaled up is drawn larger, and the preview's scale is followed", async () => {
	await resolveRenderTree({ node: new RootNode({ duration: 5 * second }).add(lottie({ scale: 2 })), renderer: renderer(), time: second });
	await resolveRenderTree({ node: new RootNode({ duration: 5 * second }).add(lottie()), renderer: renderer({ renderScale: 0.5 }), time: second });
	expect(calls.map(({ width, height }) => [width, height])).toEqual([[2160, 2160], [540, 540]]);
});

test("a Lottie that cannot be drawn is reported once and shows nothing, without stopping the frame", async () => {
	failWith = new Error("The Lottie animation could not be read");
	const failures: string[] = [];
	const output = renderer({ onMediaFailure: (id) => failures.push(id) });
	const node = lottie();
	const root = new RootNode({ duration: 5 * second }).add(node);
	await resolveRenderTree({ node: root, renderer: output, time: second });
	await resolveRenderTree({ node: root, renderer: output, time: 2 * second });
	expect(node.resolved).toBeNull();
	expect(failures).toEqual(["confetti"]);
	expect(calls).toHaveLength(1);
});

test("a player that fails to load is not taken for an unreadable file", async () => {
	const failures: string[] = [];
	const tools = spyOn(lottieTools, "loadLottieTools").mockImplementation(async () => { throw new Error("chunk failed"); });
	try {
		const root = new RootNode({ duration: 5 * second }).add(lottie());
		await expect(resolveRenderTree({ node: root, renderer: renderer({ onMediaFailure: (id) => failures.push(id) }), time: second })).rejects.toThrow("chunk failed");
		expect(failures).toEqual([]);
	} finally {
		tools.mockRestore();
	}
});

test("a blurred background leaves out a Lottie on the main track, which has no picture in its file to blur", () => {
	const image = (id: string, mediaId: string, start: number) => ({
		id, type: "image", mediaId, name: id, startTime: start * second, duration: 2 * second, trimStart: 0, trimEnd: 0, params: {},
	}) as unknown as ImageElement;
	const tracks = {
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [image("anim", "confetti", 0), image("photo", "photo", 2)] },
		overlay: [],
		audio: [],
	} as unknown as SceneTracks;
	const mediaAssets = [
		{ id: "confetti", name: "confetti.json", type: "image", file, url: "blob:confetti", width: 500, height: 500, duration: 2 },
		{ id: "photo", name: "photo.png", type: "image", file: new File([], "photo.png", { type: "image/png" }), url: "blob:photo", width: 800, height: 600 },
	] as unknown as MediaAsset[];
	const root = buildScene({ canvasSize: { width: 1920, height: 1080 }, tracks, mediaAssets, duration: 4 * second, background: { type: "blur", blurIntensity: 20 } });
	const backdrops = root.children.filter((node): node is BlurBackgroundNode => node instanceof BlurBackgroundNode);
	expect(backdrops.map((node) => node.params.mediaId)).toEqual(["photo"]);
	expect(root.children.some((node) => node instanceof LottieNode)).toBe(true);
});
