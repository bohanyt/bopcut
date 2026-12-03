import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { TICKS_PER_SECOND } from "@/wasm";
import { CanvasRenderer } from "../canvas-renderer";
import { CompoundNode } from "../nodes/compound-node";
import { ImageNode } from "../nodes/image-node";
import { RootNode } from "../nodes/root-node";
import * as graphics from "../renderer-device";
import { resolveRenderTree } from "../resolve";
import { clearCompoundPictures, compoundPicture, compoundPictureKey, dropCompoundPicture } from "./compound-pictures";
import { buildFrameDescriptor } from "./frame-descriptor";
import type { FrameDescriptor, TextureUploadDescriptor } from "./types";
import { wasmCompositor } from "./wasm-compositor";

const layer = (opacity = 1): FrameDescriptor => ({
	width: 1920, height: 1080, clear: { color: [0, 0, 0, 0] },
	items: [{
		type: "layer", textureId: "still", opacity, blendMode: "normal", effectPassGroups: [], mask: null,
		transform: { centerX: 960, centerY: 540, width: 1920, height: 1080, rotationDegrees: 0, flipX: false, flipY: false },
	}],
});
const picture = {} as CanvasImageSource;
const external = (source = picture, version?: number): TextureUploadDescriptor => ({ kind: "external", id: "still", source, width: 1920, height: 1080, version });
const rendered = (contentHash: string): TextureUploadDescriptor => ({ kind: "rendered", id: "title", contentHash, width: 1920, height: 1080, draw: () => {} });

afterEach(() => clearCompoundPictures());

test("a compound's picture key changes exactly when what it shows changes", () => {
	const key = compoundPictureKey(layer(), [external(), rendered("a")]);
	expect(compoundPictureKey(layer(), [external(), rendered("a")])).toBe(key);
	expect(compoundPictureKey(layer(0.5), [external(), rendered("a")])).not.toBe(key);
	// Another source object of the same size, a new video frame in the same canvas, another title.
	expect(compoundPictureKey(layer(), [external({} as CanvasImageSource), rendered("a")])).not.toBe(key);
	expect(compoundPictureKey(layer(), [external(picture, 2), rendered("a")])).not.toBe(key);
	expect(compoundPictureKey(layer(), [external(), rendered("b")])).not.toBe(key);
});

test("a compound inside a compound changes the outer key when its own picture changes", () => {
	const inner = (contentKey: string): TextureUploadDescriptor => ({ kind: "composited", id: "inner:compound:source", contentKey, width: 1920, height: 1080 });
	const key = compoundPictureKey(layer(), [inner("a")]);
	expect(compoundPictureKey(layer(), [inner("a")])).toBe(key);
	expect(compoundPictureKey(layer(), [inner("b")])).not.toBe(key);
});

test("an unchanged compound is drawn once, and drawn again once its texture was released", () => {
	const draw = mock(() => {});
	const show = (key: string) => compoundPicture({ id: "c:compound:source", key, draw });
	show("still");
	show("still");
	show("still");
	expect(draw).toHaveBeenCalledTimes(1);
	show("moved");
	expect(draw).toHaveBeenCalledTimes(2);
	dropCompoundPicture("c:compound:source");
	show("moved");
	expect(draw).toHaveBeenCalledTimes(3);
});

test("preview frames of a compound holding a still picture draw it once", async () => {
	class TestImage {
		naturalWidth = 640;
		naturalHeight = 360;
		width = 640;
		height = 360;
		onload?: () => void;
		set src(_url: string) { this.onload?.(); }
	}
	class TestCanvas {
		constructor(public width: number, public height: number) {}
		getContext() { return { drawImage() {}, scale() {}, save() {}, restore() {} }; }
	}
	const globals = { Image: TestImage, OffscreenCanvas: TestCanvas, document: { createElement: () => ({}) } };
	const descriptors = Object.getOwnPropertyDescriptors(globalThis);
	const limits = spyOn(graphics, "getRendererLimits").mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
	// Other test files may replace the compositor module with an empty object: stand in for its methods either way.
	const compositor = wasmCompositor as unknown as Record<string, unknown>;
	const methods = ["ensureInitialized", "syncTextures", "renderToTexture"] as const;
	const originals = methods.map((name) => Object.getOwnPropertyDescriptor(compositor, name));
	const draw = mock(() => {});
	Object.assign(compositor, { ensureInitialized: () => {}, syncTextures: () => {}, renderToTexture: draw });
	try {
		for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true });
		const second = TICKS_PER_SECOND;
		const visual = {
			timeOffset: 0, duration: second, trimStart: 0, trimEnd: 0, opacity: 1,
			transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 },
		};
		const image = new ImageNode({ ...visual, mediaId: "still", url: "blob:compound-still" });
		const compound = new CompoundNode({ ...visual, content: new RootNode({ duration: second }).add(image) });
		const node = new RootNode({ duration: second }).add(compound);
		const renderer = new CanvasRenderer({ width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 } });
		const pictures = new Set<unknown>();
		for (const time of [0, 0.25, 0.5, 0.75].map((seconds) => Math.round(seconds * second))) {
			await resolveRenderTree({ node, renderer, time });
			const { textures } = await buildFrameDescriptor({ node, renderer });
			const texture = textures.find(({ id }) => id.endsWith(":compound:source"));
			pictures.add(texture?.kind === "composited" ? texture.contentKey : undefined);
		}
		expect(draw).toHaveBeenCalledTimes(1);
		expect(pictures.size).toBe(1);
		expect(pictures.has(undefined)).toBe(false);
		// The picture inside fades: the frame shows something else and is drawn again.
		image.params.opacity = 0.5;
		await resolveRenderTree({ node, renderer, time: 0 });
		await buildFrameDescriptor({ node, renderer });
		expect(draw).toHaveBeenCalledTimes(2);
	} finally {
		limits.mockRestore();
		methods.forEach((name, index) => {
			const original = originals[index];
			if (original) Object.defineProperty(compositor, name, original);
			else Reflect.deleteProperty(compositor, name);
		});
		for (const name of Object.keys(globals)) {
			if (descriptors[name]) Object.defineProperty(globalThis, name, descriptors[name]);
			else Reflect.deleteProperty(globalThis, name);
		}
	}
});
