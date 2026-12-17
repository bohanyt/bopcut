import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import { upsertPathKeyframe } from "@/animation";
import { getFollow } from "@/animation/rule-edits";
import type { ElementAnimations, SelectedKeyframeRef } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import type { TimelineElement } from "@/timeline";
import { fixture, t } from "@/timeline/__tests__/compound-fixtures";
import { ZERO_MEDIA_TIME } from "@/wasm";
import { withFollow } from "./property-follow";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
type Said = { text: string; select?: () => void };
const said: Said[] = [];
const spy = spyOn(toast, "info").mockImplementation(((text: string, options?: { action?: { onClick: () => void } }) => { said.push({ text, select: options?.action?.onClick }); return 0; }) as never);
const { EditorCore } = await import("@/core");
const { KeyframesClipboardHandler } = await import("@/clipboard/handlers/keyframes");
const { useKeyframeDrag } = await import("./hooks/element/use-keyframe-drag");

const dom = new Window();
const globals = { window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => { for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }); });
afterAll(async () => {
	spy.mockRestore();
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});
afterEach(async () => {
	await act(async () => { root?.unmount(); });
	root = null;
	said.length = 0;
	dom.document.body.innerHTML = "";
	EditorCore.reset();
});

const X = "transform.positionX", TURN = "transform.rotate", BOX = { trackId: "t-gfx", elementId: "box" };
const keys = (path: string, values: [number, number][], animations?: ElementAnimations) => values.reduce<ElementAnimations | undefined>((all, [seconds, value]) => upsertPathKeyframe({
	animations: all, propertyPath: path, time: t(seconds), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear",
}), animations);
const box = () => EditorCore.getInstance().scenes.getActiveScene().tracks.overlay[1].elements[0] as TimelineElement;

/** The box turns by itself, and its place follows the clip under it, which moves. */
function setup() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	scenes[0].tracks.main.elements[0].animations = keys(X, [[0, 0], [4, 400]]);
	const own = scenes[0].tracks.overlay[1].elements[0] as TimelineElement;
	own.animations = keys(TURN, [[0, 0], [2, 90]]);
	own.animations = withFollow({ tracks: scenes[0].tracks, element: own, path: X, follow: { to: ["bg"], path: X, amount: 1, offset: 0, delay: 0 } });
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
const refs = (path: string): SelectedKeyframeRef[] => (box().animations?.[path] as { keys: { id: string }[] }).keys.map(({ id }) => ({ ...BOX, propertyPath: path, keyframeId: id }));

function Mark({ name, keyframes }: { name: string; keyframes: SelectedKeyframeRef[] }) {
	const { handleKeyframeMouseDown, handleKeyframeClick } = useKeyframeDrag({ zoomLevel: 1, element: box(), displayedStartTime: ZERO_MEDIA_TIME });
	return (
		<button type="button" id={name} onMouseDown={(event) => handleKeyframeMouseDown({ event, keyframes })} onClick={(event) => handleKeyframeClick({ event, keyframes, orderedKeyframes: [...refs(X), ...refs(TURN)], indicatorTime: t(2) })} />
	);
}

test("a keyframe that comes from another clip is not selected or dragged: a press says which clip it is of", async () => {
	const editor = setup();
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<><Mark name="held" keyframes={refs(X).slice(1)} /><Mark name="own" keyframes={refs(TURN).slice(1)} /><Mark name="both" keyframes={[refs(X)[0], refs(TURN)[0]]} /></>); });
	const press = (name: string, { key = false, ...init }: { key?: boolean; shiftKey?: boolean } = {}) => act(async () => {
		const mark = dom.document.getElementById(name)!;
		if (!key) mark.dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, ...init }));
		dom.document.dispatchEvent(new dom.MouseEvent("mouseup", { bubbles: true }));
		mark.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, detail: key ? 0 : 1, ...init } as never));
	});
	await press("held");
	expect(said.map(({ text }) => text)).toEqual(["This follows bg. Change it there."]);
	expect(editor.selection.getSelectedKeyframes()).toEqual([]);
	// The click still goes to the keyframe's moment.
	expect(editor.playback.getCurrentTime()).toBe(t(2));
	await press("held", { key: true });
	expect(said).toHaveLength(2);
	await act(async () => { said[0].select?.(); });
	expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "t-main", elementId: "bg" }]);
	await press("own");
	expect(editor.selection.getSelectedKeyframes()).toEqual(refs(TURN).slice(1));
	// From there to a mark that has some of both, only its own ones.
	await press("both", { shiftKey: true });
	expect(editor.selection.getSelectedKeyframes().map(({ propertyPath }) => propertyPath)).toEqual([TURN, TURN]);
	expect(said).toHaveLength(2);
});

test("pasted keyframes leave out a property that follows another clip, and it is said", () => {
	const editor = setup();
	const items = [X, TURN].map((propertyPath) => ({ propertyPath, timeOffset: ZERO_MEDIA_TIME, value: 45, interpolation: "linear", curvePatches: [] }));
	const paste = (clipboardItems: typeof items) => KeyframesClipboardHandler.paste({
		entry: { type: "keyframes", sourceElement: BOX, items: clipboardItems } as never, context: { editor, selectedElements: [BOX], time: t(2) } as never,
	});
	expect(paste(items.slice(0, 1))).toBeNull();
	expect(said.map(({ text }) => text)).toEqual(["This follows bg. Change it there."]);
	const before = box().animations?.[X];
	const command = paste(items);
	expect(command).not.toBeNull();
	editor.command.execute({ command: command! });
	expect(refs(TURN)).toHaveLength(3);
	expect(box().animations?.[X]).toEqual(before as never);
	expect(getFollow({ animations: box().animations, propertyPath: X })).toMatchObject({ offset: 0 });
});
