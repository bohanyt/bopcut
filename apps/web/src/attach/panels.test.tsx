import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { resolveAnimationPathValueAtTime } from "@/animation";
import type { ElementRef, GraphicElement, TimelineElement } from "@/timeline";
import { fixture, rect, scene, t } from "@/timeline/__tests__/compound-fixtures";
import { mediaTime } from "@/wasm";
import { CONTROLLER_ID } from "./controller";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { getElementBounds, getVisibleElementsWithBounds } = await import("@/preview/element-bounds");
const { FrameAlignButtons, frameAlignShift } = await import("@/components/editor/panels/properties/components/frame-align");
const { ScaleFields } = await import("@/components/editor/panels/properties/components/scale-fields");
const { MultiTransformControl } = await import("@/components/editor/panels/properties/components/multi-transform");
const { getPropertiesConfig } = await import("@/components/editor/panels/properties/registry");
const { getElementParam } = await import("@/params/registry");
const { canPutIn3dScene } = await import("@/timeline/scene3d");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => { for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }); });
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

const canvasSize = { width: 1920, height: 1080 };
const CTRL = { trackId: "t-gfx", elementId: "ctrl" }, BOX = { trackId: "t-box", elementId: "box" };
const controller = { ...rect("ctrl", 0, 4), definitionId: CONTROLLER_ID, params: {} } as GraphicElement;

/** A box attached to a controller that is then turned a quarter and made twice as large. */
function setup() {
	const scenes = [scene("main", {
		...fixture()[0].tracks,
		overlay: [
			{ id: "t-box", name: "Box", type: "graphic", hidden: false, elements: [{ ...rect("box", 0, 4), params: { "transform.positionX": 100, "transform.scaleX": 0.2, "transform.scaleY": 0.1 } }] },
			{ id: "t-gfx", name: "Controller", type: "graphic", hidden: false, elements: [controller] },
		],
	})];
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.timeline.attachElements({ elements: [BOX], to: "ctrl", time: t(0) });
	editor.timeline.updateElements({ updates: [{ ...CTRL, patch: { params: { "transform.rotate": 90, "transform.scaleX": 2, "transform.scaleY": 2 } } }] });
	return editor;
}
type Editor = ReturnType<typeof setup>;
const clip = (editor: Editor, ref: ElementRef): TimelineElement => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
const seen = (editor: Editor, ref: ElementRef) => getElementBounds({ element: clip(editor, ref), canvasSize, localTime: 0, tracks: editor.scenes.getActiveScene().tracks })!;
const show = async (node: React.ReactNode) => {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{node}</LocaleProvider>); });
};

test("the align buttons put an attached clip at the edge where it is seen, whatever it is attached to does", async () => {
	const editor = setup();
	const element = clip(editor, BOX);
	const [xParam, yParam] = ["transform.positionX", "transform.positionY"].map((key) => getElementParam({ element, key })!);
	await show(<FrameAlignButtons element={element} trackId="t-box" xParam={xParam} yParam={yParam} baseX={100} baseY={0} />);
	await act(async () => { (dom.document.querySelector('[aria-label="Align to the right of the frame"]') as unknown as HTMLElement).click(); });
	expect(frameAlignShift({ bounds: seen(editor, BOX), canvasSize, align: "right" }).x).toBeCloseTo(0, 6);
	// Right, for something turned a quarter, is up in its own place.
	expect(clip(editor, BOX).params["transform.positionX"]).toBeCloseTo(100, 6);
	editor.command.undo();
	expect(clip(editor, BOX).params["transform.positionX"]).toBe(100);
});

test("with the playhead past a clip, aligning it or typing its size moves all its keyframes: a plain value would not show", async () => {
	const editor = setup();
	const { startTime, duration } = clip(editor, BOX);
	editor.timeline.updateElements({ updates: [{ ...BOX, patch: { attachedTo: undefined } }] });
	editor.timeline.upsertKeyframes({ keyframes: ([["transform.positionX", -200, 100], ["transform.scaleX", 0.1, 0.2], ["transform.scaleY", 0.1, 0.2]] as const)
		.flatMap(([propertyPath, first, last]) => [{ ...BOX, propertyPath, time: mediaTime({ ticks: 0 }), value: first }, { ...BOX, propertyPath, time: duration, value: last }]) });
	const at = (propertyPath: string) => [0, duration].map((localTime) => Number(resolveAnimationPathValueAtTime({ animations: clip(editor, BOX).animations, propertyPath, localTime, fallbackValue: 0 })));
	editor.playback.seek({ time: mediaTime({ ticks: startTime + duration + 1 }) });
	const param = (key: string) => getElementParam({ element: clip(editor, BOX), key })!;
	await show(<>
		<FrameAlignButtons element={clip(editor, BOX)} trackId="t-box" xParam={param("transform.positionX")} yParam={param("transform.positionY")} baseX={0} baseY={0} />
		<ScaleFields element={clip(editor, BOX)} trackId="t-box" xParam={param("transform.scaleX")} yParam={param("transform.scaleY")} baseX={1} baseY={1} />
	</>);
	await act(async () => { (dom.document.querySelector('[aria-label="Center horizontally in the frame"]') as unknown as HTMLElement).click(); });
	const [first, last] = at("transform.positionX");
	expect(last).toBeCloseTo(0, 6);
	expect(first).toBeCloseTo(-300, 6);
	const size = dom.document.querySelector('input[aria-label="Scale"]') as unknown as HTMLInputElement;
	await act(async () => { size.focus(); });
	await act(async () => {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(size, "40");
		size.dispatchEvent(new dom.InputEvent("input", { bubbles: true }) as never);
	});
	await act(async () => { size.dispatchEvent(new dom.FocusEvent("focusout", { bubbles: true }) as never); });
	for (const axis of ["X", "Y"]) {
		const [small, large] = at(`transform.scale${axis}`);
		expect([small, large]).toEqual([expect.closeTo(0.2, 6), expect.closeTo(0.4, 6)]);
	}
});

test("of several clips moved or scaled together, one attached to another goes with that, once", async () => {
	const editor = setup();
	const before = seen(editor, BOX);
	await show(<MultiTransformControl refs={[BOX, CTRL]} />);
	const field = dom.document.querySelector('input[aria-label="Position X"], input[aria-label="X"]') ?? dom.document.querySelectorAll("input")[1];
	await act(async () => { field.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }) as never); });
	expect(clip(editor, CTRL).params["transform.positionX"]).toBe(10);
	expect(clip(editor, BOX).params["transform.positionX"]).toBe(100);
	expect(seen(editor, BOX).cx).toBeCloseTo(before.cx + 10, 6);
});

test("a controller has a small mark to take hold of and only the settings that move what is attached to it", () => {
	const editor = setup();
	const { tracks } = editor.scenes.getActiveScene();
	const marks = getVisibleElementsWithBounds({ tracks, currentTime: 0, canvasSize, mediaAssets: [] });
	expect(marks.find(({ elementId }) => elementId === "ctrl")?.bounds).toEqual({ cx: 960, cy: 540, width: 216, height: 216, rotation: 90 });
	for (const in3dScene of [false, true]) expect(getPropertiesConfig({ element: controller, mediaAssets: [], in3dScene }).tabs.map(({ id }) => id)).toEqual(["transform"]);
	// Alone it has nothing to show in a 3D scene.
	const open = editor.scenes.getActiveScene();
	expect(canPutIn3dScene({ scenes: [open], open, elements: [controller] })).toBe(false);
	expect(canPutIn3dScene({ scenes: [open], open, elements: [controller, clip(editor, BOX)] })).toBe(true);
});
