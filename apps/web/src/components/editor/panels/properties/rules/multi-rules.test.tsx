import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { getFollow, getRule, setRule } from "@/animation/rule-edits";
import type { PropertyRule } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { MultiRulesSection } = await import("./multi-rules");
const { startFollowPick } = await import("./follow-actions");
const { useClipPick } = await import("@/attach/pick");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;
beforeAll(() => {
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
});
afterAll(async () => {
	await dom.close();
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
beforeEach(() => { dom.document.body.innerHTML = ""; });
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	EditorCore.reset();
});

const [X, Y] = ["transform.positionX", "transform.positionY"];
const wiggle = (seed: number, amount = 10): PropertyRule => ({ kind: "wiggle", amount, perSecond: 2, seed });
const text = (id: string, rule?: PropertyRule, extra: object = {}) => ({
	id, type: "text", name: id, startTime: 0, duration: 4 * TICKS_PER_SECOND, trimStart: 0, trimEnd: 0, params: { content: id }, effects: [],
	...(rule && { animations: setRule({ animations: undefined, propertyPath: Y, rule }) }), ...extra,
}) as unknown as TimelineElement;

async function show(clips: TimelineElement[]) {
	if (root) await act(async () => { root?.unmount(); });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [{
		id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: clips.map((clip) => ({ id: `t-${clip.id}`, name: clip.id, type: "text", hidden: false, elements: [clip] })), audio: [] },
	}] as never;
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const refs = clips.map(({ id }) => ({ trackId: `t-${id}`, elementId: id }));
	function Panel() {
		useEditor((e) => e.scenes.getActiveSceneOrNull());
		return <MultiRulesSection refs={refs} />;
	}
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Panel /></LocaleProvider>); });
	return editor;
}
const section = () => dom.document.querySelector("[data-multi-rules]") as unknown as HTMLElement | null;
const rules = (path: string) => EditorCore.getInstance().scenes.getActiveScene().tracks.overlay.map(({ elements: [{ animations }] }) => getRule({ animations, propertyPath: path }));
/** Types these values one after another, and leaves the field; with `escape` by that key, which drops them. */
const type = (label: string, values: string | string[], escape = false) => act(async () => {
	const input = section()!.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
	input.focus();
	for (const value of [values].flat()) {
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	}
	if (escape) input.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as never);
	input.blur();
});
const undo = () => act(async () => { EditorCore.getInstance().command.undo(); });

test("several clips take a setting together, each change one Undo step, and a locked one is left out", async () => {
	const editor = await show([text("a", wiggle(1)), text("b", wiggle(2, 30)), text("c", wiggle(3), { locked: true })]);
	expect(section()?.getAttribute("aria-label")).toBe("Moves by itself, 2 clips");
	expect(section()?.getAttribute("data-multi-rules")).toBe("wiggle");
	expect(section()?.textContent).toContain("Locked clips left out: 1");
	// They go differently far, and equally often.
	const label = (name: string) => [...section()!.querySelectorAll("label, span")].find((own) => own.textContent === name)?.parentElement?.parentElement?.textContent;
	expect(label("How far")).toContain("Mixed");
	expect(label("Times per second")).not.toContain("Mixed");
	await type("How far", "18");
	expect(rules(Y)).toEqual([wiggle(1, 18), wiggle(2, 18), wiggle(3)]);
	expect(section()?.textContent).not.toContain("Mixed");
	const sideways = section()!.querySelector("[role=switch]") as HTMLElement;
	expect(sideways.getAttribute("aria-label")).toBe("Same for Position X");
	await act(async () => { sideways.click(); });
	expect(rules(X)).toEqual([expect.objectContaining({ amount: 18 }), expect.objectContaining({ amount: 18 }), undefined]);
	const another = [...section()!.querySelectorAll("button")].find((button) => button.textContent === "Another movement") as HTMLElement;
	await act(async () => { another.click(); });
	expect(rules(Y)).not.toEqual([wiggle(1, 18), wiggle(2, 18), wiggle(3)]);
	await undo();
	expect(rules(Y)).toEqual([wiggle(1, 18), wiggle(2, 18), wiggle(3)]);
	await undo();
	expect(rules(X)).toEqual([undefined, undefined, undefined]);
	await undo();
	expect(rules(Y)).toEqual([wiggle(1), wiggle(2, 30), wiggle(3)]);
	expect(editor.command.canUndo()).toBe(false);
});

test("clips that differ read Mixed and have no settings, and a loop says how many have no movement", async () => {
	await show([text("a", wiggle(1)), text("b")]);
	expect(section()?.getAttribute("data-multi-rules")).toBe("mixed");
	expect(section()?.querySelector("[aria-label=Movement]")?.textContent).toContain("Mixed");
	expect(section()?.querySelectorAll("input")).toHaveLength(0);
	const keys = [0, 1].map((time) => ({ id: `${time}`, time: time * TICKS_PER_SECOND, value: time * 50, segmentToNext: "linear", tangentMode: "flat" }));
	await show([text("a", undefined, { animations: { [Y]: { keys, rule: { kind: "loop", mode: "repeat" } } } }), text("b")]);
	expect(section()?.textContent).toContain("Left out: 1. They need two keyframes first.");
	const back = [...section()!.querySelectorAll("button")].find((button) => button.textContent === "Back and forth") as HTMLElement;
	await act(async () => { back.click(); });
	expect(rules(Y)).toEqual([{ kind: "loop", mode: "mirror" }, undefined]);
});

test("one clip that is not locked has its own panel, and clips with nothing in common have none", async () => {
	await show([text("a", wiggle(1)), text("b", undefined, { locked: true })]);
	expect(section()).toBeNull();
	await show([text("a"), { ...text("b"), type: "audio" } as TimelineElement]);
	expect(section()).toBeNull();
});

test("three texts follow one of them from the list, each a little later, and the order turns round", async () => {
	const at = (x: number) => ({ params: { content: "", [X]: x } });
	const editor = await show([text("a", wiggle(1), at(-300)), text("c", undefined, at(300)), text("b", undefined, at(0))]);
	const pick = () => act(async () => {
		startFollowPick(editor, { refs: ["a", "c", "b"].map((id) => ({ trackId: `t-${id}`, elementId: id })), paths: [Y], name: "Position Y", shown: { key: Y, labelKey: "params.positionY", type: "number", default: 0, min: -1e5, max: 1e5, step: 1 } }, { key: `several ${Y}`, phone: false, done: () => {} });
	});
	await pick();
	const listed = () => [...section()!.querySelectorAll("[data-follow-target]")] as unknown as HTMLElement[];
	expect(listed().map((item) => item.textContent)).toEqual(["a", "c", "b"]);
	await act(async () => { listed()[0].click(); });
	expect(useClipPick.getState().waiting).toBeNull();
	const follows = (path: string) => Object.fromEntries(editor.scenes.getActiveScene().tracks.overlay.map(({ elements: [{ id, animations }] }) => [id, getFollow({ animations, propertyPath: path })]));
	const delays = () => Object.entries(follows(Y)).map(([id, follow]) => `${id} ${follow?.to.join() ?? "-"} ${follow?.delay ?? "-"}`);
	expect(delays()).toEqual(["a - -", "c a 0.2", "b a 0.1"]);
	expect(section()?.getAttribute("data-multi-rules")).toBe("follow");
	expect(section()?.querySelector("[data-follow-source]")?.textContent).toBe("a · Position Y");
	// Back at the number they had, all are as they were, also one that was elsewhere meanwhile.
	await type("First one later by", ["0.5", "0.1"]);
	expect(delays()).toEqual(["a - -", "c a 0.2", "b a 0.1"]);
	await type("Each next one later by", ["0", "0.1"]);
	expect(delays()).toEqual(["a - -", "c a 0.2", "b a 0.1"]);
	await type("Each next one later by", "0.5");
	expect(delays()).toEqual(["a - -", "c a 0.6", "b a 0.1"]);
	const press = (name: string) => act(async () => { ([...section()!.querySelectorAll("button")].find((button) => button.textContent === name) as HTMLElement).click(); });
	expect(section()?.querySelector("[data-state=on]")?.textContent).toBe("Left to right");
	await type("Each next one later by", "0.9", true);
	expect(delays()).toEqual(["a - -", "c a 0.6", "b a 0.1"]);
	await press("Right to left");
	expect(delays()).toEqual(["a - -", "c a 0.1", "b a 0.6"]);
	// A number typed and dropped before they turned round does not bring the old order back.
	await type("Each next one later by", "0.7");
	expect(delays()).toEqual(["a - -", "c a 0.1", "b a 0.8"]);
	await undo();
	expect(section()?.querySelector("[data-state=on]")?.textContent).toBe("Right to left");
	await act(async () => { (section()!.querySelector('[role=switch][aria-label="Same for Position X"]') as HTMLElement).click(); });
	expect(follows(X)).toMatchObject({ c: { to: ["a"], offset: 600, delay: 0.1 }, b: { to: ["a"], offset: 300, delay: 0.6 } });
	// Each was one Undo step.
	for (const expected of [["a - -", "c a 0.1", "b a 0.6"], ["a - -", "c a 0.6", "b a 0.1"], ["a - -", "c a 0.2", "b a 0.1"], ["a - -", "c - -", "b - -"]]) {
		await undo();
		expect(delays()).toEqual(expected);
	}
	expect(editor.command.canUndo()).toBe(false);
	// Gone from Properties, it waits for no click any more.
	await pick();
	expect(listed()).toHaveLength(3);
	await act(async () => { root?.unmount(); });
	root = null;
	expect(useClipPick.getState().waiting).toBeNull();
});
