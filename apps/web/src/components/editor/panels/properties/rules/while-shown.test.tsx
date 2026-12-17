import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { getRule, setRule } from "@/animation/rule-edits";
import type { AnimationPath, PropertyRule } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { firstSway, isShownMovement, offeredMovements, SHOWN_PATHS, shownMovement, takenBy, withMovement, withMovementSetting } from "./while-shown";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { useEditor } = await import("@/editor/use-editor");
const { LocaleProvider } = await import("@/i18n/provider");
const { AnimationTab } = await import("@/animation/components/animation-tab");

const [X, Y, TURN, SX, SY] = ["transform.positionX", "transform.positionY", "transform.rotate", "transform.scaleX", "transform.scaleY"];
const clip = (params: Record<string, unknown> = {}, rules: Record<AnimationPath, PropertyRule> = {}, type = "image"): TimelineElement => ({
	id: "a", type, name: "a", startTime: 0, duration: 4 * TICKS_PER_SECOND, trimStart: 0, trimEnd: 0, params: { [X]: 0, [Y]: 0, [TURN]: 0, [SX]: 1, [SY]: 1, ...params },
	animations: Object.entries(rules).reduce<TimelineElement["animations"]>((animations, [propertyPath, rule]) => setRule({ animations, propertyPath, rule }), undefined),
}) as unknown as TimelineElement;
const SWAY: PropertyRule = { kind: "sway", amount: 5, seconds: 4 };
const WIGGLE: PropertyRule = { kind: "wiggle", amount: 5, perSecond: 2, seed: 1 };
const choose = (element: TimelineElement, movement: Parameters<typeof withMovement>[0]["movement"]): TimelineElement => ({ ...element, animations: withMovement({ element, movement, frameHeight: 1080 }) }) as TimelineElement;
const rules = (element: TimelineElement) => Object.fromEntries([X, Y, TURN, SX, SY].flatMap((propertyPath) => {
	const rule = getRule({ animations: element.animations, propertyPath });
	return rule ? [[propertyPath, rule]] : [];
}));

test("each movement is a sway of its own property, reads back, and takes the place of the one before", () => {
	const float = choose(clip(), "float");
	expect(rules(float)).toEqual({ [Y]: { kind: "sway", amount: 22, seconds: 3 } });
	const rock = choose(float, "rock");
	expect(rules(rock)).toEqual({ [TURN]: { kind: "sway", amount: 3, seconds: 3 } });
	const pulse = choose(rock, "pulse");
	expect(rules(pulse)).toEqual({ [SX]: { kind: "sway", amount: 0.04, seconds: 2 }, [SY]: { kind: "sway", amount: 0.04, seconds: 2 } });
	expect([float, rock, pulse, choose(pulse, "none"), clip()].map(shownMovement)).toEqual(["float", "rock", "pulse", "none", "none"]);
	expect(choose(pulse, "none").animations).toBeUndefined();
	// Chosen again, it keeps its settings.
	const slow = { ...float, animations: withMovementSetting(float, "float", { seconds: 6 }) } as TimelineElement;
	expect(choose(slow, "float").animations).toBe(slow.animations);
});

test("a pulse keeps the shape of the picture, also of one that is stretched or mirrored", () => {
	for (const [x, y] of [[1, 1], [0.46, 0.28], [-1, 1], [-0.5, -2]]) {
		let pulse = choose(clip({ [SX]: x, [SY]: y }), "pulse");
		const sizeAt = (path: string, value: number, seconds: number) => resolveAnimationPathValueAtTime({ animations: pulse.animations, propertyPath: path, localTime: mediaTime({ ticks: seconds * TICKS_PER_SECOND }), fallbackValue: value }) / value;
		for (const seconds of [0.2, 0.5, 1.5]) expect(sizeAt(SX, x, seconds)).toBeCloseTo(sizeAt(SY, y, seconds), 9);
		expect(sizeAt(SX, x, 0.5)).toBeGreaterThan(1.02);
		pulse = { ...pulse, animations: withMovementSetting(pulse, "pulse", { amount: Math.abs(x) * 0.1 }) } as TimelineElement;
		expect([sizeAt(SX, x, 0.5), sizeAt(SY, y, 0.5)].map((by) => Number(by.toFixed(6)))).toEqual([1.1, 1.1]);
		expect(shownMovement(pulse)).toBe("pulse");
	}
});

test("what a person made stays: another mix is custom, and a movement whose property does something else is taken", () => {
	const wiggling = clip({}, { [Y]: WIGGLE });
	expect([shownMovement(wiggling), takenBy(wiggling, "float"), takenBy(wiggling, "rock")]).toEqual(["custom", Y, undefined]);
	expect(choose(wiggling, "float").animations).toBe(wiggling.animations);
	expect(rules(choose(wiggling, "rock"))).toMatchObject({ [Y]: WIGGLE, [TURN]: { kind: "sway" } });
	const both = clip({}, { [Y]: SWAY, [TURN]: SWAY });
	expect(shownMovement(both)).toBe("custom");
	expect(Object.keys(rules(choose(both, "rock")))).toEqual([TURN]);
	expect(rules(choose(both, "none"))).toEqual({});
	// One side of a size, or two at another pace, is no pulse; a sway sideways is none of this.
	expect(shownMovement(clip({}, { [SX]: SWAY }))).toBe("custom");
	expect(shownMovement(clip({}, { [SX]: SWAY, [SY]: { ...SWAY, seconds: 2 } }))).toBe("custom");
	expect(shownMovement(clip({}, { [X]: SWAY }))).toBe("none");
	expect(shownMovement(clip({}, { [X]: SWAY, [Y]: SWAY }))).toBe("float");
	expect(rules(choose(clip({}, { [X]: WIGGLE }), "none"))).toEqual({ [X]: WIGGLE });
});

test("keyframes stay when a movement comes and goes, and only clips with a place have one", () => {
	const keys = [0, 1].map((time) => ({ id: `${time}`, time: time * TICKS_PER_SECOND, value: time * 100, segmentToNext: "linear", tangentMode: "flat" }));
	const keyed = { ...clip(), animations: { [Y]: { keys } } } as unknown as TimelineElement;
	const float = choose(keyed, "float");
	expect((float.animations![Y] as { keys: unknown[] }).keys).toHaveLength(2);
	expect(choose(float, "none").animations).toEqual(keyed.animations);
	expect(["text", "image", "video", "graphic", "sticker", "compound"].map((type) => offeredMovements(clip({ definitionId: "rectangle" }, {}, type)).length)).toEqual([3, 3, 3, 3, 3, 3]);
	expect(offeredMovements(clip({}, {}, "audio"))).toEqual([]);
	expect(isShownMovement("none")).toBe(false);
	expect(firstSway(clip({ [SX]: 2 }), "pulse", 1080).amount).toBe(0.08);
	expect(SHOWN_PATHS.pulse).toEqual([SX, SY]);
});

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

test("under the list, how far and how fast it goes are one Undo step each", async () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const [first] = scenes[0].tracks.main.elements;
	Object.assign(first, { animations: withMovement({ element: first, movement: "float", frameHeight: 1080 }) });
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	function Tab() {
		const element = useEditor((e) => e.scenes.getActiveScene().tracks.main.elements[0]);
		return <AnimationTab element={element} trackId="t-main" />;
	}
	const { createRoot } = await import("react-dom/client");
	root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as never);
	await act(async () => { root?.render(<LocaleProvider initialLocale="en"><Tab /></LocaleProvider>); });
	expect(dom.document.querySelector("[role=combobox][aria-label='While it shows']")).not.toBeNull();
	const type = (label: string, text: string) => act(async () => {
		const input = dom.document.querySelector(`input[aria-label="${label}"]`) as unknown as HTMLInputElement;
		input.focus();
		Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, text);
		input.dispatchEvent(new dom.Event("input", { bubbles: true }) as never);
		input.blur();
	});
	const rule = () => getRule({ animations: editor.scenes.getActiveScene().tracks.main.elements[0].animations, propertyPath: Y });
	await type("How far", "40");
	await type("One round takes", "5");
	expect(rule()).toEqual({ kind: "sway", amount: 40, seconds: 5 });
	for (const expected of [{ kind: "sway", amount: 40, seconds: 3 }, { kind: "sway", amount: 22, seconds: 3 }]) {
		await act(async () => { editor.command.undo(); });
		expect(rule()).toEqual(expected as never);
	}
	expect(editor.command.canUndo()).toBe(false);
});
