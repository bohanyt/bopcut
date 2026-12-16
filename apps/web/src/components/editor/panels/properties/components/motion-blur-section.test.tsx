import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ElementRef, GraphicElement, TextElement, TimelineElement } from "@/timeline";
import { fixture, rect, scene } from "@/timeline/__tests__/compound-fixtures";
import { CONTROLLER_ID } from "@/attach/controller";
import { CAMERA_3D_ID } from "@/space3d/camera";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { MotionBlurSection, MultiMotionBlur } = await import("./motion-blur-section");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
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

const BOXES: ElementRef[] = ["a", "b", "locked"].map((elementId) => ({ trackId: `t-${elementId}`, elementId }));
const CTRL = { trackId: "t-ctrl", elementId: "ctrl" }, SOLID = { trackId: "t-solid", elementId: "solid" };

function setup({ space, shutterAngle }: { space?: "3d"; shutterAngle?: number } = {}) {
	const track = (id: string, type: string, element: object) => ({ id: `t-${id}`, name: id, type, hidden: false, elements: [element] });
	const solid = { ...rect("solid", 0, 4), type: "text", definitionId: undefined, params: { content: "Hi", "text3d.enabled": true } } as unknown as TextElement;
	const scenes = [{ ...scene("main", {
		...fixture()[0].tracks,
		overlay: [
			...BOXES.map(({ elementId }) => track(elementId, "graphic", { ...rect(elementId, 0, 4), params: {}, ...(elementId === "locked" && { locked: true }) })),
			track("ctrl", "graphic", { ...rect("ctrl", 0, 4), definitionId: CONTROLLER_ID, params: {} } as GraphicElement),
			track("solid", "text", solid),
		] as never,
	}), ...(space && { space }) }];
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" }, ...(shutterAngle && { shutterAngle }) },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
type Editor = ReturnType<typeof setup>;
const clip = (editor: Editor, ref: ElementRef): TimelineElement => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
const blurred = (editor: Editor): unknown[] => BOXES.map((ref) => clip(editor, ref).params.motionBlur);
const { useEditor } = await import("@/editor/use-editor");
/** The panels re-render with the timeline, as the properties panel does. */
function Panel({ refs }: { refs: ElementRef[] }) {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	return refs.length > 1 ? <MultiMotionBlur refs={refs} /> : <MotionBlurSection element={clip(editor, refs[0])} trackId={refs[0].trackId} />;
}
const show = async (...refs: ElementRef[]) => {
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Panel refs={refs} /></LocaleProvider>); });
};
const toggle = () => dom.document.querySelector("[data-motion-blur]") as unknown as HTMLButtonElement | null;
const press = async () => { await act(async () => { toggle()?.click(); }); };
const angle = () => dom.document.querySelector("[data-shutter-angle]")?.textContent;
const text = () => dom.document.body.textContent;

test("the switch turns a clip's motion blur on, and only then asks for the shutter angle", async () => {
	const editor = setup();
	await show(BOXES[0]);
	expect([toggle()?.getAttribute("aria-checked"), angle()]).toEqual(["false", undefined]);
	await press();
	expect([toggle()?.getAttribute("aria-checked"), angle(), clip(editor, BOXES[0]).params.motionBlur]).toEqual(["true", "180° · Normal", true]);
	expect(dom.document.getElementById(toggle()!.getAttribute("aria-describedby")!)?.textContent).toBe("Blurs the clip's own movement, not movement inside the footage.");
	await act(async () => { editor.command.undo(); });
	expect([toggle()?.getAttribute("aria-checked"), angle()]).toEqual(["false", undefined]);
});

test("an angle an agent set that is not one of the choices is shown as it is", async () => {
	const editor = setup({ shutterAngle: 120 });
	editor.timeline.updateElements({ updates: [{ ...BOXES[0], patch: { params: { motionBlur: true } } }] });
	await show(BOXES[0]);
	expect(angle()).toBe("120°");
});

test("3D text and the clips of a 3D scene have it too; a controller has none", async () => {
	const editor = setup({ space: "3d" });
	await show(SOLID);
	await press();
	expect(clip(editor, SOLID).params.motionBlur).toBe(true);
	await act(async () => { root?.unmount(); });
	await show(CTRL);
	expect(text()).toBe("");
});

test("a camera's says that it blurs the whole picture", async () => {
	const { getPropertiesConfig } = await import("../registry");
	setup({ space: "3d" });
	const camera = { ...rect("cam", 0, 4), definitionId: CAMERA_3D_ID, params: { motionBlur: true } } as GraphicElement;
	const [tab] = getPropertiesConfig({ element: camera, mediaAssets: [], in3dScene: true } as never).tabs;
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en">{tab.content({ trackId: "t-cam" })}</LocaleProvider>); });
	expect(toggle()?.getAttribute("aria-checked")).toBe("true");
	expect(text()).toContain("Blurs everything in the picture while the camera moves.");
});

test("several clips: the ones that can have it, in one Undo step, and Mixed while only some have it", async () => {
	const editor = setup();
	editor.timeline.updateElements({ updates: [{ ...BOXES[1], patch: { params: { motionBlur: true } } }] });
	await show(...BOXES, CTRL, SOLID);
	expect([toggle()?.getAttribute("aria-checked"), text()]).toEqual(["false", "Motion blur of 3 clipsMixed"]);
	await press();
	expect<unknown[]>([toggle()?.getAttribute("aria-checked"), blurred(editor), clip(editor, SOLID).params.motionBlur]).toEqual(["true", [true, true, undefined], true]);
	await act(async () => { editor.command.undo(); });
	expect(blurred(editor)).toEqual([undefined, true, undefined]);
	await press();
	await press();
	expect(blurred(editor)).toEqual([false, false, undefined]);
});
