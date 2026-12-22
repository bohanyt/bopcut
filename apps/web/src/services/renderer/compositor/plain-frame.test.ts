import { afterEach, beforeEach, expect, test } from "bun:test";
import { isPlainFrame, PlainFrames } from "./plain-frame";
import type { FrameDescriptor, FrameItemDescriptor, TextureUploadDescriptor } from "./types";

type Layer = Extract<FrameItemDescriptor, { type: "layer" }>;
const transform = { centerX: 50, centerY: 40, width: 100, height: 80, rotationDegrees: 0, flipX: false, flipY: false };
const layer = (more: Partial<Layer> = {}): Layer => ({ type: "layer", textureId: "video", transform, opacity: 1, blendMode: "normal", effectPassGroups: [[]], masks: [], ...more });
const frame = (...items: FrameItemDescriptor[]): FrameDescriptor => ({ width: 100, height: 80, clear: { color: [0, 0, 0, 1] }, items });
const source = { video: true } as unknown as CanvasImageSource;
const video: TextureUploadDescriptor = { kind: "external", id: "video", source, width: 100, height: 80 };

/** What a 2D canvas was asked to do. */
function recorder(width = 100, height = 80) {
	const calls: unknown[][] = [];
	const state: Record<string, unknown> = { canvas: { width, height } };
	const ctx = new Proxy(state, {
		get: (target, name) => (name in target ? target[name as string] : (...args: unknown[]) => { calls.push([name, ...args, ...(name === "drawImage" ? [target.globalAlpha] : [])]); }),
		set: (target, name, value) => { target[name as string] = value; return true; },
	}) as unknown as CanvasRenderingContext2D;
	return { ctx, calls, named: (name: string) => calls.filter(([call]) => call === name).map(([, ...args]) => args) };
}

const RealCanvas = globalThis.OffscreenCanvas;
beforeEach(() => {
	globalThis.OffscreenCanvas = class { constructor(public width: number, public height: number) {} getContext() { return recorder().ctx; } } as unknown as typeof OffscreenCanvas;
});
afterEach(() => { globalThis.OffscreenCanvas = RealCanvas; });

test("placed, turned and faded pictures are plain", () => {
	expect(isPlainFrame(frame(layer(), layer({ opacity: 0.4, transform: { ...transform, rotationDegrees: 30, flipX: true } })), [video])).toBe(true);
});

test("anything that takes a shader is not", () => {
	const pass = { shader: "blur", uniforms: {} } as unknown as Layer["effectPassGroups"][number][number];
	const mask = { textureId: "video", transform, feather: 0, inverted: false, mode: "add" } as Layer["masks"][number];
	for (const more of [{ blendMode: "multiply" as const }, { effectPassGroups: [[], [pass]] }, { masks: [mask] }, { motion: [layer()] }]) {
		expect(isPlainFrame(frame(layer(), layer(more)), [video])).toBe(false);
	}
	expect(isPlainFrame(frame(layer(), { type: "sceneEffect", effectPassGroups: [[pass]] }), [video])).toBe(false);
});

test("a compound's picture is only on the graphics device, so its frame is not plain", () => {
	expect(isPlainFrame(frame(layer()), [{ kind: "composited", id: "video", contentKey: "a", width: 100, height: 80 }])).toBe(false);
});

test("a layer goes where the compositor puts it, with its opacity, at the canvas's size", () => {
	const { ctx, named } = recorder(200, 160);
	new PlainFrames().draw(ctx, frame(layer({ opacity: 0.4, transform: { ...transform, width: 60, height: 40, rotationDegrees: 90, flipY: true } })), [video]);
	expect(named("setTransform")).toEqual([[2, 0, 0, 2, 0, 0]]);
	expect(named("translate")).toEqual([[50, 40]]);
	expect(named("rotate")).toEqual([[Math.PI / 2]]);
	expect(named("scale")).toEqual([[1, -1]]);
	expect(named("drawImage")).toEqual([[source, -30, -20, 60, 40, 0.4]]);
});

test("text is drawn again only when it changes", () => {
	let drawn = 0;
	const text = (contentHash: string): TextureUploadDescriptor => ({ kind: "rendered", id: "text", contentHash, width: 20, height: 10, draw: () => { drawn++; } });
	const plain = new PlainFrames(), { ctx } = recorder();
	for (const hash of ["a", "a", "b", "b"]) plain.draw(ctx, frame(layer({ textureId: "text" })), [text(hash)]);
	expect(drawn).toBe(2);
});
