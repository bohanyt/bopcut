import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { toast } from "sonner";
import { getFollow, getRule, setRule } from "@/animation/rule-edits";
import type { ElementAnimations, PropertyRule, ScalarAnimationKey } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { useRulesPanelStore } from "../stores/rules-panel-store";
import type { ParamGroup } from "../components/element-params-tab";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { pickClip, stopClipPick, useClipPick } = await import("@/attach/pick");
const { withFollow } = await import("@/timeline/property-follow");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { ElementParamsTab } = await import("../components/element-params-tab");

const dom = new Window();
const globals = {
	window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement,
	CSS: { escape: (text: string) => text.replace(/"/g, "\\\"") }, IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let root: Root | null = null;

const [X, Y, SX, SY] = ["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY"];
const FOLDED: ParamGroup = { titleKey: "properties.cameraShake", rows: ["shake.intensity"], closedWhen: () => true };
const GROUPS: ParamGroup[] = [{ rows: [{ position: [X, Y] }, { scale: [SX, SY] }, "transform.rotate", "opacity", "transform.unknown", "blendMode"] }];

function Panel({ groups }: { groups: ParamGroup[] }) {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	const elements = useEditor((e) => e.selection.getSelectedElements());
	const [selected] = editor.timeline.getElementsWithTracks({ elements });
	return selected && <ElementParamsTab element={selected.element} trackId="t-main" groups={groups} sectionKey="transform" />;
}

const at = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const keysAt = (...points: [seconds: number, value: number][]): ElementAnimations[string] => ({
	keys: points.map(([seconds, value], index): ScalarAnimationKey => ({ id: `k${index}`, time: at(seconds), value, segmentToNext: "linear", tangentMode: "flat" })),
});

async function show(change: Partial<TimelineElement> = {}, groups = GROUPS) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	Object.assign(scenes[0].tracks.main.elements[0], change);
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.selection.setSelectedElements({ elements: [{ trackId: "t-main", elementId: "bg" }] });
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Panel groups={groups} /></LocaleProvider>); });
}

const clip = () => EditorCore.getInstance().scenes.getActiveScene().tracks.main.elements[0];
const ruleOf = (propertyPath: string): PropertyRule | undefined => getRule({ animations: clip().animations, propertyPath });
const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const wave = (property: string) => all("[data-rules-button]").find((button) => button.getAttribute("aria-label")?.startsWith(`${property} moves by itself`))!;
const panel = () => all("[data-rules-panel]")[0];
const button = (text: string) => [...panel().querySelectorAll("button")].find((candidate) => candidate.textContent === text) as HTMLElement;
const press = (target: HTMLElement) => act(async () => { target.click(); });
const toggle = () => panel().querySelector("[role=switch]") as HTMLElement | null;
const undo = () => act(async () => { EditorCore.getInstance().command.undo(); });
const type = (label: string, text: string) => act(async () => {
	const input = panel().querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
	input.focus();
	Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, text);
	input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
	input.blur();
});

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
beforeEach(() => {
	dom.document.body.innerHTML = "";
	useRulesPanelStore.setState({ open: null, fresh: false, wanted: null });
});
afterEach(async () => {
	if (root) await act(async () => { root?.unmount(); });
	root = null;
	stopClipPick();
	EditorCore.reset();
});

test("the panel comes into view when it opens, and again when a movement gives it more settings", async () => {
	await show();
	const calls: unknown[] = [];
	const prototype = dom.HTMLElement.prototype as unknown as { scrollIntoView?: unknown };
	const before = prototype.scrollIntoView;
	prototype.scrollIntoView = function (options: unknown) { calls.push(options); };
	try {
		await press(wave("Position Y"));
		expect(calls).toEqual([{ block: "nearest" }]);
		await press(button("Sway"));
		expect(calls).toHaveLength(2);
		// A setting changes nothing about the place of the list.
		await type("How far", "40");
		expect(ruleOf(Y)).toMatchObject({ amount: 40 });
		expect(calls).toHaveLength(2);
	} finally {
		prototype.scrollIntoView = before;
	}
});

test("each number has the button, one panel is open at a time, and it goes under both fields of a pair", async () => {
	await show();
	expect(all("[data-rules-button]").map((element) => element.getAttribute("aria-label"))).toEqual(["Position X", "Position Y", "Scale", "Rotate", "Opacity"].map((name) => `${name} moves by itself`));
	await press(wave("Position X"));
	expect(wave("Position X").getAttribute("aria-expanded")).toBe("true");
	expect(wave("Position X").getAttribute("aria-controls")).toBe(panel().id);
	expect(panel().parentElement?.className).toContain("grid-cols-2");
	expect(panel().getAttribute("aria-label")).toBe("Position X moves by itself");
	// The chosen one takes the focus.
	expect(dom.document.activeElement?.textContent).toBe("None");
	await press(wave("Rotate"));
	expect(all("[data-rules-panel]").map((element) => element.getAttribute("aria-label"))).toEqual(["Rotate moves by itself"]);
	// Escape closes it, and the focus goes back to its button.
	await act(async () => { dom.document.activeElement!.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
	expect(panel()).toBeUndefined();
	expect(dom.document.activeElement).toBe(wave("Rotate") as never);
	expect(EditorCore.getInstance().command.canUndo()).toBe(false);
});

test("a sway starts at once, its settings change it, and each is one Undo step", async () => {
	await show();
	await press(wave("Position Y"));
	await press(button("Sway"));
	// 2% of the frame's height.
	expect(ruleOf(Y)).toEqual({ kind: "sway", amount: 22, seconds: 3 });
	expect(ruleOf(X)).toBeUndefined();
	expect(wave("Position Y").getAttribute("aria-label")).toBe("Position Y moves by itself: Sway");
	expect(panel().querySelector("[role=status]")?.textContent).toBe("Position Y: Sway is on");
	await type("How far", "40");
	await type("One round takes", "1.5");
	expect(ruleOf(Y)).toEqual({ kind: "sway", amount: 40, seconds: 1.5 });
	// As a wiggle it goes as far as before.
	await press(button("Wiggle"));
	expect(ruleOf(Y)).toMatchObject({ kind: "wiggle", amount: 40, perSecond: 2 });
	for (const rule of [{ kind: "sway", amount: 40, seconds: 1.5 }, { kind: "sway", amount: 40, seconds: 3 }, { kind: "sway", amount: 22, seconds: 3 }, undefined]) {
		await undo();
		expect(ruleOf(Y)).toEqual(rule as never);
	}
	expect(EditorCore.getInstance().command.canUndo()).toBe(false);
});

test("a wiggle takes the other direction along, each its own way, until that is turned off", async () => {
	await show();
	await press(wave("Position X"));
	await press(button("Wiggle"));
	const [x, y] = [ruleOf(X), ruleOf(Y)] as Extract<PropertyRule, { kind: "wiggle" }>[];
	expect([x.amount, y.amount, x.perSecond, y.perSecond]).toEqual([22, 22, 2, 2]);
	expect(x.seed).not.toBe(y.seed);
	await type("Times per second", "5");
	expect([ruleOf(X), ruleOf(Y)]).toEqual([{ ...x, perSecond: 5 }, { ...y, perSecond: 5 }]);
	await press(button("Another movement"));
	expect((ruleOf(X) as typeof x).seed).not.toBe(x.seed);
	expect((ruleOf(Y) as typeof y).seed).toBe(y.seed);
	await press(toggle()!);
	expect(ruleOf(Y)).toBeUndefined();
	expect(toggle()!.getAttribute("aria-checked")).toBe("false");
	await type("How far", "10");
	expect([ruleOf(X)?.kind, ruleOf(Y)]).toEqual(["wiggle", undefined]);
	await press(toggle()!);
	expect(ruleOf(Y)).toMatchObject({ kind: "wiggle", amount: 10, perSecond: 5 });
	// As keyframes, both go on as they were.
	await press(button("Turn into keyframes"));
	expect([ruleOf(X), ruleOf(Y)]).toEqual([undefined, undefined]);
	for (const path of [X, Y]) expect((clip().animations![path] as { keys: unknown[] }).keys.length).toBeGreaterThan(10);
	await undo();
	// Taken off, both stop.
	await press(button("None"));
	expect(clip().animations).toBeUndefined();
});

test("both sides of a size go as one, in percent", async () => {
	await show();
	await press(wave("Scale"));
	await press(button("Sway"));
	expect(ruleOf(SX)).toEqual({ kind: "sway", amount: 0.04, seconds: 3 });
	expect(ruleOf(SY)).toEqual(ruleOf(SX));
	expect(toggle()).toBeNull();
	await type("How far", "10");
	expect([ruleOf(SX), ruleOf(SY)]).toEqual(Array(2).fill({ kind: "sway", amount: 0.1, seconds: 3 }));
	await press(button("Turn into keyframes"));
	expect(ruleOf(SX)).toBeUndefined();
	const { keys } = clip().animations![SX] as { keys: { value: number }[] };
	expect(keys.slice(0, 2).map(({ value }) => value)).toEqual([0.9, 1.1]);
	expect(panel().querySelector("[role=status]")?.textContent).toBe(`Scale now has ${keys.length} keyframes`);
});

test("a movement to repeat needs keyframes: the panel says so, and offers the way there", async () => {
	await show();
	await press(wave("Rotate"));
	await press(button("Loop"));
	expect(clip().animations).toBeUndefined();
	expect(panel().textContent).toContain("Loop needs a movement, and Rotate has none yet.");
	await press(button("Add a keyframe here"));
	// It waits for a second one, and says that.
	expect(ruleOf("transform.rotate")).toEqual({ kind: "loop", mode: "repeat" });
	expect(panel().textContent).toContain("Waiting for a second keyframe");
	expect((clip().animations!["transform.rotate"] as { keys: unknown[] }).keys).toHaveLength(1);
	await undo();
	expect(clip().animations).toBeUndefined();
	await press(button("Spring"));
	await press(button("Use Sway instead"));
	expect(ruleOf("transform.rotate")).toEqual({ kind: "sway", amount: 2, seconds: 3 });
});

test("with keyframes it loops or springs, and says when the clip is too short for it", async () => {
	await show({ animations: { [X]: keysAt([0, 0], [1, 100]), "transform.rotate": keysAt([0, 0], [10, 90]), opacity: keysAt([0, 0], [9.9, 1]) } });
	await press(wave("Position X"));
	await press(button("Loop"));
	expect(ruleOf(X)).toEqual({ kind: "loop", mode: "mirror" });
	await press(button("Start over"));
	expect(ruleOf(X)).toEqual({ kind: "loop", mode: "repeat" });
	// The other direction has no movement of its own to repeat.
	expect(toggle()).toBeNull();
	await press(button("Spring"));
	expect(ruleOf(X)).toEqual({ kind: "spring", past: 0.4, settle: 0.45 });
	await type("How far past", "60");
	expect(ruleOf(X)).toEqual({ kind: "spring", past: 0.6, settle: 0.45 });
	expect(panel().querySelector(".text-caution")).toBeNull();
	await press(wave("Rotate"));
	await press(button("Loop"));
	expect(panel().textContent).toContain("One round is longer than the clip");
	await press(wave("Opacity"));
	await press(button("Spring"));
	expect(panel().textContent).toContain("The clip ends before it comes to rest.");
});

test("a size made larger in its field sways as much further", async () => {
	await show({ animations: { [SX]: { keys: [], rule: { kind: "sway", amount: 0.04, seconds: 3 } }, [SY]: { keys: [], rule: { kind: "sway", amount: 0.04, seconds: 3 } } } });
	await act(async () => {
		const input = dom.document.querySelector("input[aria-label=\"Scale\"]") as unknown as HTMLInputElement;
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "200");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.blur();
	});
	expect(clip().params[SX]).toBe(2);
	expect([ruleOf(SX), ruleOf(SY)]).toEqual(Array(2).fill({ kind: "sway", amount: 0.08, seconds: 3 }));
	// The sides apart, each grows with its own.
	await act(async () => { (dom.document.querySelector("[aria-label=\"Uniform scale\"]") as unknown as HTMLElement).click(); });
	await act(async () => {
		const input = dom.document.querySelector("input[aria-label=\"Scale X\"]") as unknown as HTMLInputElement;
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, "100");
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.blur();
	});
	expect([clip().params[SX], clip().params[SY]]).toEqual([1, 2]);
	expect([ruleOf(SX), ruleOf(SY)]).toMatchObject([{ amount: 0.04 }, { amount: 0.08 }]);
	await undo();
	expect(ruleOf(SX)).toMatchObject({ amount: 0.08 });
});

test("the panel draws what the property does over the clip, says it, and shows the playhead there", async () => {
	await show({ animations: { [X]: keysAt([0, 0], [1, 100]) } });
	const view = () => panel().querySelector("[data-movement-view]");
	await press(wave("Opacity"));
	expect(view()).toBeNull();
	await press(button("Sway"));
	expect(view()?.getAttribute("role")).toBe("img");
	// An opacity of 100% cannot go higher.
	expect(view()?.getAttribute("aria-label")).toBe("Repeats every 3 s, between 80% and 100%");
	const line = view()!.querySelector("path")!.getAttribute("d");
	const playhead = () => (panel().querySelector("[data-movement-playhead]") as unknown as HTMLElement | null)?.style.left;
	expect(playhead()).toBe("0%");
	const { startTime, duration } = clip();
	await act(async () => { EditorCore.getInstance().playback.seek({ time: mediaTime({ ticks: startTime + duration / 2 }) }); });
	expect(playhead()).toBe("50%");
	expect(view()!.querySelector("path")!.getAttribute("d")).toBe(line);
	await type("How far", "50");
	expect(view()?.getAttribute("aria-label")).toBe("Repeats every 3 s, between 50% and 100%");
	await press(wave("Position X"));
	await press(button("Spring"));
	expect(view()?.getAttribute("aria-label")).toMatch(/^Moves between 0px and 1\d\dpx$/);
});

test("a keyframe's menu opens the panel of its property, also in a part that is folded, and only while it is waited for", async () => {
	const { ask } = useRulesPanelStore.getState();
	await show({}, [...GROUPS, FOLDED]);
	await act(async () => { ask({ elementId: "bg", path: SY }); });
	expect(panel().getAttribute("aria-label")).toBe("Scale moves by itself");
	expect(panel().contains(dom.document.activeElement as never)).toBe(true);
	// Asked for again, it takes the focus back.
	(dom.document.activeElement as unknown as HTMLElement).blur();
	await act(async () => { ask({ elementId: "bg", path: SX }); });
	expect(panel().contains(dom.document.activeElement as never)).toBe(true);
	await act(async () => { ask({ elementId: "another", path: X }); });
	expect(panel().getAttribute("aria-label")).toBe("Scale moves by itself");
	await act(async () => { useRulesPanelStore.setState({ wanted: { elementId: "bg", path: X, at: Date.now() - 60_000 } }); });
	expect(panel().getAttribute("aria-label")).toBe("Scale moves by itself");
	expect(useRulesPanelStore.getState().wanted).toBeNull();

	const header = () => all("button[aria-expanded][aria-controls]").find((candidate) => candidate.textContent === "Camera shake")!;
	expect(header().getAttribute("aria-expanded")).toBe("false");
	await act(async () => {
		ask({ elementId: "bg", path: "shake.intensity" });
		await new Promise((resolve) => setTimeout(resolve, 150));
	});
	expect(header().getAttribute("aria-expanded")).toBe("true");
	expect(panel().getAttribute("aria-label")).toContain("moves by itself");
	expect(panel().id).toBe("rules:bg:shake.intensity");
});

const followOf = (propertyPath: string) => getFollow({ animations: clip().animations, propertyPath });
const listed = () => [...panel().querySelectorAll("[data-follow-target]")].map((item) => item.textContent);
/** With the box moving from 0 to 400 in its four seconds, and the playhead where the box, the title and the music show. */
async function showOthers(change: Partial<TimelineElement> = {}, seconds = 2.5) {
	await show(change);
	const editor = EditorCore.getInstance();
	await act(async () => {
		editor.timeline.updateElements({ updates: [{ trackId: "t-gfx", elementId: "box", patch: { name: "Box", animations: { [X]: keysAt([0, 0], [4, 400]) } } }], pushHistory: false });
		editor.playback.seek({ time: at(seconds) });
	});
	return editor;
}

test("Follow waits for a clip: one from the list is followed from how the property is now, in one Undo step", async () => {
	const editor = await showOthers({ params: { [X]: 30 }, animations: { [X]: keysAt([0, 30], [1, 30], [2, 30]) } });
	await press(wave("Position X"));
	await press(button("Follow"));
	expect(followOf(X)).toBeUndefined();
	expect(panel().textContent).toContain("Click the clip to follow, here or on the timeline.");
	expect(panel().querySelector("[data-state=on]")?.textContent).toBe("Follow");
	expect(listed()).toEqual(["title", "Box", "music"]);
	// The clip a key is on is outlined in the preview.
	await act(async () => { button("Box").focus(); });
	expect(useClipPick.getState().pointed).toBe("box");
	await press(button("Box"));
	expect(useClipPick.getState().waiting).toBeNull();
	// 1.5 s into the box it is at 150.
	expect(followOf(X)).toEqual({ to: ["box"], path: X, amount: 1, offset: -120, delay: 0 });
	expect(panel().querySelector("[data-follow-source]")?.textContent).toBe("Box · Position X");
	expect(panel().textContent).toContain("Its own 3 keyframes were replaced.");
	expect(wave("Position X").getAttribute("aria-label")).toBe("Position X moves by itself: Follow");
	expect(dom.document.activeElement?.textContent).toBe("Follow");
	// Its keyframes come from the box: the button says so.
	expect(all("button").find((each) => each.getAttribute("aria-label") === "The keyframes come from Box")?.getAttribute("aria-disabled")).toBe("true");
	await type("How much", "50");
	await type("Later by", "0.5");
	expect(followOf(X)).toEqual({ to: ["box"], path: X, amount: 0.5, offset: -45, delay: 0.5 });
	await undo();
	await undo();
	expect(followOf(X)).toMatchObject({ amount: 1, offset: -120, delay: 0 });
	await undo();
	expect([followOf(X), clip().animations?.[X]]).toEqual([undefined, keysAt([0, 30], [1, 30], [2, 30])]);
	expect(editor.command.canUndo()).toBe(false);
});

test("cancelled, or with the panel closed, everything is as it was", async () => {
	const editor = await showOthers();
	await press(wave("Position X"));
	for (const end of [() => press(button("Cancel")), () => press(button("None")), () => press(panel().querySelector("[aria-label=Close]") as HTMLElement)]) {
		await press(button("Follow"));
		expect(useClipPick.getState().waiting?.property).toBeDefined();
		await end();
		expect(useClipPick.getState().waiting).toBeNull();
		expect(clip().animations?.[X]).toBeUndefined();
	}
	expect(panel()).toBeUndefined();
	expect(editor.command.canUndo()).toBe(false);
	// Where nothing else shows, it says so.
	await act(async () => { editor.playback.seek({ time: at(8) }); });
	await press(wave("Position X"));
	await press(button("Follow"));
	expect(listed()).toEqual([]);
	expect(panel().textContent).toContain("No other clip shows here. Move the playhead.");
});

test("with the panel gone, no clip is waited for any more", async () => {
	await showOthers();
	await press(wave("Position X"));
	await press(button("Follow"));
	expect(useClipPick.getState().waiting?.property).toBeDefined();
	await act(async () => { root?.unmount(); });
	root = null;
	expect(useClipPick.getState().waiting).toBeNull();
});

test("what stands still there is said, and a movement there is drawn, also one without keyframes", async () => {
	const editor = await showOthers();
	const drawn = () => panel().querySelector("svg[viewBox] path, canvas") !== null && !panel().textContent?.includes("It stands still there for now.");
	await press(wave("Rotate"));
	await press(button("Follow"));
	await press(button("Box"));
	expect(followOf("transform.rotate")).toMatchObject({ to: ["box"], amount: 1, offset: 0 });
	expect(panel().textContent).toContain("It stands still there for now.");
	const wiggle = { kind: "wiggle", amount: 10, perSecond: 2, seed: 1 } as const;
	await act(async () => {
		const box = editor.scenes.getActiveScene().tracks.overlay[1].elements[0] as TimelineElement;
		editor.timeline.updateElements({ updates: [{ trackId: "t-gfx", elementId: "box", patch: { animations: setRule({ animations: box.animations, propertyPath: "transform.rotate", rule: wiggle }) } }] });
	});
	expect(getRule({ animations: clip().animations, propertyPath: "transform.rotate" })?.kind).toBe("wiggle");
	expect(drawn()).toBe(true);
});

test("a clip that follows this one already, and one without a number for it, are said and not taken", async () => {
	const said: unknown[] = [];
	const spies = (["info", "success"] as const).map((kind) => spyOn(toast, kind).mockImplementation(((text: string) => { said.push(text); return 0; }) as never));
	try {
		const editor = await showOthers();
		const tracks = editor.scenes.getActiveScene().tracks;
		const box = tracks.overlay[1].elements[0] as TimelineElement;
		const follow = { to: ["bg"], path: X, amount: 1, offset: 0, delay: 0 };
		await act(async () => { editor.timeline.updateElements({ updates: [{ trackId: "t-gfx", elementId: "box", patch: { animations: withFollow({ tracks, element: box, path: X, follow }) } }] }); });
		await press(wave("Position X"));
		// This clip is followed: the panel of that property says by how many, and selects them.
		expect(panel().textContent).toContain("Follow this: 1");
		await press(button("Follow"));
		expect(listed()).toEqual(["title", "music"]);
		await act(async () => { pickClip("box"); });
		expect(said).toEqual(["Box already follows this clip. Choose another one."]);
		expect(useClipPick.getState().waiting).not.toBeNull();
		await act(async () => { pickClip("title"); });
		expect(said[1]).toBe("Position X follows title");
		expect(followOf(X)?.to).toEqual(["title"]);
		await press(button("Select them"));
		expect(editor.selection.getSelectedElements()).toEqual([{ trackId: "t-gfx", elementId: "box" }]);
	} finally {
		for (const spy of spies) spy.mockRestore();
	}
});

test("from Follow to another movement: what it got stays as its own, and None leaves it where it is seen", async () => {
	const editor = await showOthers();
	await press(wave("Position X"));
	const pick = async () => {
		await press(button("Follow"));
		await press(button("Box"));
	};
	await pick();
	await press(button("Loop"));
	expect(followOf(X)).toBeUndefined();
	expect(ruleOf(X)).toEqual({ kind: "loop", mode: "mirror" });
	expect((clip().animations?.[X] as { keys: unknown[] }).keys).toHaveLength(2);
	await pick();
	expect(followOf(X)).toBeDefined();
	await act(async () => { editor.playback.seek({ time: at(4) }); });
	await press(button("None"));
	expect([followOf(X), clip().animations?.[X], clip().params[X]]).toEqual([undefined, undefined, 150]);
	// From a clip that stands still there is no movement to repeat.
	await press(button("Follow"));
	await press(button("title"));
	await press(button("Loop"));
	expect(followOf(X)?.to).toEqual(["title"]);
	expect(panel().textContent).toContain("Loop needs a movement, and Position X has none yet.");
	await press(button("Use Sway instead"));
	expect([followOf(X), ruleOf(X)?.kind]).toEqual([undefined, "sway"]);
	expect((clip().animations?.[X] as { keys: unknown[] }).keys).toEqual([]);
});

test("the other direction follows along, and the switch for now takes it as it is", async () => {
	await showOthers({ params: { [X]: 30, [Y]: 12 } });
	await press(wave("Position X"));
	await press(button("Follow"));
	await press(button("Box"));
	const flip = (label: string) => press(panel().querySelector(`[role=switch][aria-label="${label}"]`) as HTMLElement);
	await flip("Same for Position Y");
	expect(followOf(Y)).toEqual({ to: ["box"], path: Y, amount: 1, offset: 12, delay: 0 });
	await type("Later by", "1");
	expect([followOf(X)?.delay, followOf(Y)?.delay]).toEqual([1, 1]);
	await flip("Start from how it is now");
	expect([followOf(X)?.offset, followOf(Y)?.offset]).toEqual([0, 0]);
	await flip("Start from how it is now");
	expect([followOf(X)?.offset, followOf(Y)?.offset]).toEqual([-120, 12]);
	await flip("Same for Position Y");
	expect([followOf(Y), clip().params[Y]]).toEqual([undefined, 12]);
	await press(button("Turn into keyframes"));
	expect([followOf(X), (clip().animations?.[X] as { keys: unknown[] }).keys.length]).toEqual([undefined, 2]);
	expect(panel().querySelector("[role=status]")?.textContent).toBe("Position X now has 2 keyframes");
});
