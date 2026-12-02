import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { TICKS_PER_SECOND } from "@/wasm";
import { CanvasRenderer } from "./canvas-renderer";
import { buildFrameDescriptor } from "./compositor/frame-descriptor";
import { ColorNode } from "./nodes/color-node";
import { CompoundNode } from "./nodes/compound-node";
import { RootNode } from "./nodes/root-node";
import * as stickers from "./nodes/sticker-node";
import { StickerNode } from "./nodes/sticker-node";
import { VideoNode } from "./nodes/video-node";
import * as graphics from "./renderer-device";
import { resolveRenderTree } from "./resolve";

const second = TICKS_PER_SECOND;
const visual = (start: number) => ({
	timeOffset: start * second, duration: second, trimStart: 0, trimEnd: 0, opacity: 1,
	transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 },
});
const sticker = (id: string, start: number) => new StickerNode({ ...visual(start), stickerId: id });
// What a clip showed in an earlier frame.
const stale = <T,>() => ({ localTime: 0 }) as T;

let restore: () => void = () => {};
let loads: ReturnType<typeof spyOn>;
beforeEach(() => {
	const limits = spyOn(graphics, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
	loads = spyOn(stickers, "loadStickerSource").mockImplementation(async () => ({ source: {} as HTMLImageElement, width: 100, height: 100 }));
	const doc = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", { value: { createElement: () => ({ width: 0, height: 0 }) }, configurable: true });
	restore = () => {
		limits.mockRestore();
		loads.mockRestore();
		if (doc) Object.defineProperty(globalThis, "document", doc);
		else Reflect.deleteProperty(globalThis, "document");
	};
});
afterEach(() => restore());

const renderer = () => new CanvasRenderer({ width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 } });

test("clips outside the current time skip their resolver and let go of their last frame", async () => {
	const shown = sticker("now", 0);
	const before = sticker("before", 2);
	const after = sticker("after", 4);
	before.resolved = stale();
	after.resolved = stale();
	const root = new RootNode({ duration: 5 * second }).add(shown).add(before).add(after);

	await resolveRenderTree({ node: root, renderer: renderer(), time: second / 2 });
	expect(loads).toHaveBeenCalledTimes(1);
	expect(loads.mock.calls[0]?.[0]).toEqual({ stickerId: "now" });
	expect(shown.resolved).not.toBeNull();
	expect([before.resolved, after.resolved]).toEqual([null, null]);

	// The end is not part of a clip's time: at 1 s the first clip is gone too.
	await resolveRenderTree({ node: root, renderer: renderer(), time: second });
	expect(shown.resolved).toBeNull();
	expect(loads).toHaveBeenCalledTimes(1);
});

test("a compound that ends lets go of the video frames inside it", async () => {
	const video = new VideoNode({ ...visual(0), mediaId: "v", url: "blob:v", file: new File([], "v.mp4") });
	const compound = new CompoundNode({ ...visual(0), content: new RootNode({ duration: second }).add(video) });
	compound.resolved = stale();
	video.resolved = stale();
	const root = new RootNode({ duration: 2 * second }).add(compound);

	await resolveRenderTree({ node: root, renderer: renderer(), time: second + second / 2 });
	expect([compound.resolved, video.resolved]).toEqual([null, null]);
});

test("the frame leaves out clips with nothing to show and keeps the background", async () => {
	const shown = sticker("now", 0);
	const root = new RootNode({ duration: 5 * second })
		.add(new ColorNode({ color: "#000000" }))
		.add(shown)
		.add(sticker("later", 2));
	const output = renderer();

	await resolveRenderTree({ node: root, renderer: output, time: second / 2 });
	const { frame, textures } = await buildFrameDescriptor({ node: root, renderer: output });
	// Texture ids keep the clip's place in the scene, whatever was skipped before it.
	expect(textures.map(({ id }) => id)).toEqual(["root:0:color", "root:1:source"]);
	expect(frame.items).toHaveLength(2);

	await resolveRenderTree({ node: root, renderer: output, time: 2.5 * second });
	const later = await buildFrameDescriptor({ node: root, renderer: output });
	expect(later.textures.map(({ id }) => id)).toEqual(["root:0:color", "root:2:source"]);
});
