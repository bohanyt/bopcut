import { expect, mock, test } from "bun:test";
import { getRule, setRule } from "@/animation/rule-edits";
import type { ElementAnimations, PropertyRule } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { anotherForAll, chosenForAll, firstProperty, nobodyCan, otherForAll, otherOfAll, settingForAll, severalRules, sharedProperties, sharedSetting } = await import("./several");
type Clip = import("./several").Clip;

const [X, Y, SX, SY, TURN] = ["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate"];
const SWAY: PropertyRule = { kind: "sway", amount: 10, seconds: 3 };
const keys = (...values: number[]): ElementAnimations[string] => ({ keys: values.map((value, index) => ({ id: `k${index}`, time: index * TICKS_PER_SECOND, value, segmentToNext: "linear", tangentMode: "flat" })) }) as never;
const clip = (id: string, { type = "image", rules = {}, animations, ...rest }: { type?: string; rules?: Record<string, PropertyRule>; animations?: ElementAnimations } & Record<string, unknown> = {}): Clip => ({
	trackId: `t-${id}`,
	element: {
		id, type, name: id, startTime: 0, duration: 4 * TICKS_PER_SECOND, params: {},
		animations: Object.entries(rules).reduce((next, [propertyPath, rule]) => setRule({ animations: next, propertyPath, rule }), animations), ...rest,
	} as unknown as TimelineElement,
});
const PARTS = new Set(["transform", "text", "audio", "graphic", "effects"]);
const shared = (clips: Clip[], parts = PARTS) => sharedProperties(clips, () => parts);
const property = (clips: Clip[], path: string) => shared(clips).find(({ paths }) => paths.includes(path))!;
const after = (clips: Clip[], updates: ElementUpdate[]): Clip[] => clips.map((own) => ({ ...own, element: { ...own.element, ...updates.find(({ elementId }) => elementId === own.element.id)?.patch } as TimelineElement }));
const rulesAt = (clips: Clip[], propertyPath: string) => clips.map(({ element }) => getRule({ animations: element.animations, propertyPath }));
const paths = (clips: Clip[], parts?: Set<string>) => shared(clips, parts).map((own) => own.paths.join("+"));

test("the list has the numbers all the clips have and show, those of the place first and a size as one", () => {
	const place = [X, Y, `${SX}+${SY}`, TURN, "shake.intensity", "opacity"];
	expect(paths([clip("a"), clip("b", { type: "text" })])).toEqual(place);
	const texts = paths([clip("a", { type: "text" }), clip("b", { type: "text" })]);
	expect(texts.slice(0, place.length)).toEqual(place);
	expect(texts).toContain("fontSize");
	// Not one that says nothing in Properties, nor one that only one clip shows.
	expect(texts).not.toContain("typewriter");
	expect(texts).not.toContain("background.paddingX");
	const boxed = clip("c", { type: "text", params: { "background.enabled": true } });
	expect(paths([boxed, { ...boxed, trackId: "t-d" }])).toContain("background.paddingX");
	expect(paths([boxed, clip("a", { type: "text" })])).not.toContain("background.paddingX");
	expect(paths([clip("a", { type: "video" }), clip("b", { type: "audio" })])).toEqual(["volume"]);
	// A video without a sound has no Audio part.
	expect(paths([clip("a", { type: "video" }), clip("b", { type: "audio" })], new Set(["transform"]))).toEqual([]);
	const shape = (id: string, definitionId: string) => clip(id, { type: "graphic", definitionId });
	expect(paths([shape("a", "rectangle"), shape("b", "rectangle")])).toContain("params.cornerRadius");
	expect(paths([shape("a", "rectangle"), shape("b", "ellipse")])).not.toContain("params.cornerRadius");
	expect(property([clip("a"), clip("b")], SX)).toMatchObject({ labelKey: "params.scale", suffix: "%", shown: { displayMultiplier: 100 } });
});

test("in a 3D scene it has the depth and the turns there too, of a model only what it has", () => {
	const inScene = (clips: Clip[], parts = PARTS) => sharedProperties(clips, () => parts, true).map(({ paths: [path] }) => path);
	const there = ["transform.positionZ", "transform.rotateX", "transform.rotateY"];
	expect(inScene([clip("a"), clip("b", { type: "text" })])).toEqual(expect.arrayContaining(there));
	expect(paths([clip("a"), clip("b", { type: "text" })])).not.toContain("transform.positionZ");
	// Lying flat to the camera it has no turns of its own.
	expect(inScene([clip("a", { params: { "transform.faceCamera": true } })])).not.toContain("transform.rotateX");
	const model = inScene([clip("a")], new Set(["transform", "model3d"]));
	expect([model.includes("transform.positionZ"), model.includes("transform.rotateX")]).toEqual([true, false]);
});

test("it opens with a property that moves by itself already, else with the height", () => {
	const still = [clip("a"), clip("b")];
	expect(firstProperty(still, shared(still))?.paths).toEqual([Y]);
	const turning = [clip("a"), clip("b", { rules: { [TURN]: SWAY } })];
	expect(firstProperty(turning, shared(turning))?.paths).toEqual([TURN]);
	const sounds = [clip("a", { type: "audio" }), clip("b", { type: "audio" })];
	expect(firstProperty(sounds, shared(sounds))?.paths).toEqual(["volume"]);
});

test("one wiggle for twelve texts is twelve movements, each in both directions", () => {
	const texts = Array.from({ length: 12 }, (_, index) => clip(`${index}`, { type: "text" }));
	const of = property(texts, Y);
	const { updates, leftOut } = chosenForAll(texts, of, "wiggle", 1000);
	expect([updates.length, leftOut]).toEqual([12, 0]);
	const wiggling = after(texts, updates);
	for (const path of [X, Y]) expect(rulesAt(wiggling, path)).toEqual(texts.map(() => ({ kind: "wiggle", amount: 20, perSecond: 2, seed: expect.any(Number) })));
	const seeds = (clips: Clip[]) => [X, Y].flatMap((path) => rulesAt(clips, path).map((rule) => (rule as { seed: number }).seed));
	expect(new Set(seeds(wiggling)).size).toBeGreaterThan(20);
	expect(severalRules(wiggling, of)).toMatchObject({ kind: "wiggle", still: 0 });
	const slower = after(wiggling, settingForAll(wiggling, of, { perSecond: 0.5 }));
	expect(seeds(slower)).toEqual(seeds(wiggling));
	expect(rulesAt(slower, X)).toEqual(texts.map(() => expect.objectContaining({ perSecond: 0.5 })));
	const others = seeds(after(slower, anotherForAll(slower, of)));
	expect(others.slice(12).filter((seed, index) => seed === seeds(slower)[12 + index]).length).toBeLessThan(3);
	const off = after(slower, chosenForAll(slower, of, "none", 1000).updates);
	expect([X, Y].flatMap((path) => rulesAt(off, path)).filter(Boolean)).toEqual([]);
});

test("a clip that has the chosen movement keeps its own, and the others get the same", () => {
	const clips = [clip("a"), clip("b", { rules: { [Y]: { kind: "sway", amount: 44, seconds: 2, shift: 900 } } }), clip("c", { rules: { [Y]: { kind: "wiggle", amount: 7, perSecond: 1, seed: 4 } } })];
	const of = property(clips, Y);
	expect(severalRules(clips, of).kind).toBe("mixed");
	const { updates } = chosenForAll(clips, of, "sway", 1000);
	expect(updates.map(({ trackId, elementId }) => [trackId, elementId])).toEqual([["t-a", "a"], ["t-c", "c"]]);
	const same = { kind: "sway", amount: 44, seconds: 2 };
	expect(rulesAt(after(clips, updates), Y)).toEqual([same, { ...same, shift: 900 }, same] as never);
	// With none that has it, how far each goes stays.
	expect(rulesAt(after(clips.slice(1), chosenForAll(clips.slice(1), of, "spring", 1000).updates), Y)).toEqual(rulesAt(clips.slice(1), Y));
	const far = [clips[2], clip("d", { rules: { [Y]: { kind: "wiggle", amount: 30, perSecond: 1, seed: 4 } } })];
	const swaying = after(far, chosenForAll(far, of, "sway", 1000).updates);
	expect(sharedSetting(severalRules(swaying, of).rules, "amount")).toEqual({ value: 7, differs: true });
	const alike = after(swaying, settingForAll(swaying, of, { amount: 12 }));
	expect(sharedSetting(severalRules(alike, of).rules, "amount")).toEqual({ value: 12, differs: false });
});

test("a loop and a spring leave out clips without a movement, and say so instead of reading mixed", () => {
	const moving = (id: string, ...values: number[]) => clip(id, { animations: { [Y]: keys(...values) } });
	const clips = [moving("a", 0, 50, 0), clip("b"), moving("c", 0, 80), moving("d", 5)];
	const of = property(clips, Y);
	const { updates, leftOut } = chosenForAll(clips, of, "loop", 1000);
	expect([updates.map(({ elementId }) => elementId), leftOut]).toEqual([["a", "c"], 2]);
	const looping = after(clips, updates);
	// One of them ends elsewhere: back and forth, for both.
	expect(severalRules(looping, of)).toEqual({ kind: "loop", rules: [{ kind: "loop", mode: "mirror" }, { kind: "loop", mode: "mirror" }], still: 2 });
	expect([nobodyCan(clips, of, "loop"), nobodyCan([clips[1], clips[3]], of, "loop"), nobodyCan([clips[1], clips[3]], of, "sway")]).toEqual([false, true, false]);
	// A sway next to one that does nothing is mixed: that one could sway as well.
	expect(severalRules([clip("a", { rules: { [Y]: SWAY } }), clip("b")], of).kind).toBe("mixed");
});

test("the other direction goes along for all or for none", () => {
	const clips = [clip("a", { rules: { [Y]: SWAY } }), clip("b", { rules: { [Y]: SWAY, [X]: SWAY } })];
	const of = property(clips, Y);
	expect(otherOfAll(clips, of)).toEqual({ labelKey: "params.positionX", together: false });
	const both = after(clips, otherForAll(clips, of, true));
	expect([rulesAt(both, X), otherOfAll(both, of)?.together]).toEqual([[SWAY, SWAY], true]);
	const wider = after(both, settingForAll(both, of, { amount: 25 }));
	expect(rulesAt(wider, X)).toEqual([{ ...SWAY, amount: 25 }, { ...SWAY, amount: 25 }] as never);
	expect(rulesAt(after(wider, otherForAll(wider, of, false)), X)).toEqual([undefined, undefined]);
	expect(otherOfAll(clips, property(clips, SX))).toBeUndefined();
	// Nothing to change is no Undo step.
	expect(otherForAll(both, of, true).length + chosenForAll([clip("a"), clip("b")], of, "none", 1000).updates.length).toBe(0);
});
