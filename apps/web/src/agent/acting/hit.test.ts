import { expect, test } from "bun:test";
import { CANVAS_UNITS } from "@/space3d/units";
import type { AgentElement } from "../elements";
import { RATE } from "./body";
import { buildAnimation, readAnimation, squeezeAnimation } from "./script";
import { HIT_FROZEN } from "./together";

const canvas = { width: 1920, height: 1080 };
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }), sound: (file: string) => (file === "thud.wav" ? 0.4 : 0) };
const lines = [{ who: "Ann", says: "take that", from: 0.6, to: 1.6 }];
const cast = [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }];
const read = (actions: object[]) => readAnimation({ lines, scenes: [{ place: "yard", cast, actions }] }, ["Ann", "Dad"], { heard: null, length: 4 });
const clips = (actions: object[]): AgentElement[] => {
	const { animation, problems } = read(actions);
	expect(problems).toEqual([]);
	return buildAnimation(animation, { canvas, assets, id: "a" }).scenes[0].compound!.elements!;
};
/** The value of a setting at a time, as the timeline plays it. */
const valueAt = ({ keyframes = [], params = {} }: AgentElement, path: string, time: number) => {
	const keys = keyframes.filter((key) => key.path === path && key.interpolation !== "hold"), next = keys.findIndex((key) => key.time > time + 1e-6);
	if (!keys.length) return Number(params[path] ?? 0);
	if (next <= 0) return Number(keys[next < 0 ? keys.length - 1 : 0].value);
	const [a, b] = [keys[next - 1], keys[next]];
	return Number(a.value) + ((Number(b.value) - Number(a.value)) * (time - a.time)) / (b.time - a.time);
};
/** Everything a clip's keyframes move, at a time. */
const poseAt = (clip: AgentElement, time: number) => [...new Set((clip.keyframes ?? []).filter((key) => key.interpolation !== "hold").map((key) => key.path))].sort().map((path) => `${path} ${valueAt(clip, path, time).toFixed(2)}`).join("; ");
const LANDS = 2, GOES = LANDS + HIT_FROZEN / RATE;

test("a hit lands at its when: both stand still for two frames, and then whoever is hit is knocked back", () => {
	const made = clips([{ who: "Ann", do: "hit", at: "Dad", when: LANDS }]), [ann, dad] = ["Ann", "Dad"].map((name) => made.find((clip) => clip.name === name)!);
	for (const clip of [ann, dad]) {
		// As it lands and on the two frames after, nothing of them moves; before and after, something does.
		expect(poseAt(clip, LANDS + 1 / RATE)).toBe(poseAt(clip, LANDS));
		expect(poseAt(clip, GOES)).toBe(poseAt(clip, LANDS));
		expect(poseAt(clip, LANDS - 1 / RATE)).not.toBe(poseAt(clip, LANDS));
		expect(poseAt(clip, GOES + 1 / RATE)).not.toBe(poseAt(clip, LANDS));
	}
	// The fist is out as it lands: the arm that was back is forward.
	expect(valueAt(ann, "part.ArmR.rotationX", LANDS - 0.2)).toBeGreaterThan(10);
	expect(valueAt(ann, "part.ArmR.rotationX", LANDS)).toBeLessThan(-45);
	// Dad stood still until then, and ends up further from Ann, along the line between them.
	const apart = (time: number) => valueAt(dad, "transform.positionX", time) - valueAt(ann, "transform.positionX", time), dadAt = (time: number) => valueAt(dad, "transform.positionX", time);
	expect(Math.abs(dadAt(LANDS) - dadAt(0.2))).toBeLessThan(12);
	expect(dadAt(3.5) - dadAt(LANDS)).toBeGreaterThan(80);
	expect(apart(3.5)).toBeGreaterThan(apart(LANDS) + 80);
	// He has not moved before it lands: his chest is back on the first frame after the still ones, not earlier than the fist is there.
	expect(Math.abs(valueAt(dad, "part.Chest.rotationX", LANDS) - valueAt(dad, "part.Chest.rotationX", LANDS - 0.2))).toBeLessThan(3);
	expect(valueAt(dad, "part.Chest.rotationX", GOES + 1 / RATE) - valueAt(dad, "part.Chest.rotationX", LANDS)).toBeLessThan(-10);
	// The elbow is nearly straight as it lands, and was bent two frames before.
	expect(valueAt(ann, "part.ForearmR.rotationX", LANDS)).toBeGreaterThan(-30);
	expect(valueAt(ann, "part.ForearmR.rotationX", LANDS - 3 / RATE)).toBeLessThan(-80);
});

test("what is read and what is heard start on the frame the hit lands on", () => {
	const made = clips([{ who: "Ann", do: "hit", at: "Dad", when: LANDS, text: "BAM", sound: "thud.wav" }]);
	const word = made.find((clip) => clip.text === "BAM")!, sound = made.find((clip) => typeof clip.asset === "object" && clip.asset.type === "audio")!;
	expect([word.start, sound.start]).toEqual([LANDS, LANDS]);
	expect(sound).toMatchObject({ agent_id: "a-scene-1-hit-1-sound", asset: { path: "thud.wav", type: "audio", name: "thud.wav" }, duration: 0.4 });
	expect(word).toMatchObject({ agent_id: "a-scene-1-hit-1", duration: 0.6, params: { "transform.faceCamera": true } });
	// Large while everybody stands still, its own size when they move again.
	expect(word.keyframes).toEqual(["transform.scaleX", "transform.scaleY"].flatMap((path) => [{ path, time: 0, value: 1.5, easing: "linear" }, { path, time: HIT_FROZEN / RATE, value: 1 }]));
	// Over the one who is hit, not over the one who hits.
	const [ann, dad] = ["Ann", "Dad"].map((name) => made.find((clip) => clip.name === name)!), x = Number(word.params!["transform.positionX"]);
	expect(Math.abs(x - valueAt(dad, "transform.positionX", LANDS))).toBeLessThan(Math.abs(x - valueAt(ann, "transform.positionX", LANDS)));
	// Just over his head, which ends 2 up: near enough to be in the picture of a shot of the two.
	expect(-Number(word.params!["transform.positionY"]) / (canvas.height / CANVAS_UNITS)).toBeCloseTo(2.2, 1);
	// Without them a hit is the movement alone; a sound that cannot be read is left out.
	expect(clips([{ who: "Ann", do: "hit", at: "Dad", when: LANDS }]).filter((clip) => clip.text !== undefined || (typeof clip.asset === "object" && clip.asset.type === "audio"))).toEqual([]);
	expect(clips([{ who: "Ann", do: "hit", at: "Dad", when: LANDS, sound: "missing.wav" }]).some((clip) => typeof clip.asset === "object" && clip.asset.type === "audio")).toBe(false);
});

/** When the word of a hit is read, and when both stand still and then move again: the frames of `clips`. */
const landsAt = (made: AgentElement[]) => {
	const [ann, dad] = ["Ann", "Dad"].map((name) => made.find((clip) => clip.name === name)!), word = made.find((clip) => clip.text === "BAM")!;
	// Key times are kept to four decimals: looked at just inside the frames that stand still.
	const still = (time: number) => [ann, dad].every((clip) => poseAt(clip, time + 1 / RATE) === poseAt(clip, time + 0.002) && poseAt(clip, time + HIT_FROZEN / RATE - 0.002) === poseAt(clip, time + 0.002));
	return { word: word.start, still: still(word.start), moves: !still(word.start + 2 / RATE), fist: valueAt(ann, "part.ArmR.rotationX", word.start + 0.002) };
};

test("with the pause before its word cut, a hit still lands on the word", () => {
	const { animation, problems } = read([{ who: "Ann", do: "hit", at: "Dad", when: LANDS, text: "BAM" }]);
	expect(problems).toEqual([]);
	const built = (parts: { from: number; to: number }[]) => buildAnimation(squeezeAnimation(animation, parts, true), { canvas, assets, id: "a" }).scenes[0].compound!.elements!;
	// 0.3 s are gone just before the word: the hit would start inside them, at the cut, and land a quarter second late.
	const cut = landsAt(built([{ from: 0, to: 1.6 }, { from: 1.9, to: 4 }]));
	expect(cut.word).toBeCloseTo(LANDS - 0.3, 9);
	expect([cut.still, cut.moves]).toEqual([true, true]);
	expect(cut.fist).toBeLessThan(-45);
	// All before the word is gone but a tenth of a second: a hit needs half a second, and the fist is out when it lands.
	const early = landsAt(built([{ from: 1.9, to: 4 }]));
	expect(early.word).toBeCloseTo(0.5, 9);
	expect([early.still, early.moves]).toEqual([true, true]);
	expect(early.fist).toBeLessThan(-45);
});

test("a hit before there is time for it is refused, and from half a second into the scene it lands at its when", () => {
	for (const when of [0, 0.1, 0.49]) expect(read([{ who: "Ann", do: "hit", at: "Dad", when }]).problems).toEqual(["scenes[0].actions[0]: a hit needs 0.5 s before it lands (a step up to them, the fist back), and the scene starts at 0 s. Give it a when of 0.5 s or later"]);
	// Without a when it is the first thing in the scene, as early as that is.
	const made = landsAt(clips([{ who: "Ann", do: "hit", at: "Dad", when: 0.5, text: "BAM" }]));
	expect(landsAt(clips([{ who: "Ann", do: "hit", at: "Dad", text: "BAM" }])).word).toBe(made.word);
	expect(made.word).toBeCloseTo(0.5, 9);
	expect([made.still, made.moves]).toEqual([true, true]);
	expect(made.fist).toBeLessThan(-45);
});

test("a hit says what it takes instead of what was sent", () => {
	const told = (actions: object[]) => read(actions).problems.join(" | ");
	expect(told([{ who: "Ann", do: "wave", text: "BAM" }])).toContain("scenes[0].actions[0].text: only for hit");
	expect(told([{ who: "Ann", do: "wave", sound: "thud.wav" }])).toContain("scenes[0].actions[0].sound: only for hit");
	expect(told([{ who: "Ann", do: "hit", at: "Tree" }])).toContain('scenes[0].actions[0].at: no "Tree". Pick one of Dad');
	expect(told([{ who: "Ann", do: "hit", at: "Dad", text: "" }])).toContain('scenes[0].actions[0].text: a word or two that is read as it lands, such as "BAM", at most 24 letters');
	expect(told([{ who: "Ann", do: "hit", at: "Dad", sound: 3 }])).toContain("scenes[0].actions[0].sound: the path of a sound file");
	expect(told([{ who: "Ann", do: "hit", at: "Dad", when: 3.9 }])).toContain("scenes[0].actions[0]: a hit takes 0.5 s, half of it before it lands at when, and the scene ends at 4 s. Give it an earlier when");
	// With nobody else named, it is the only other person there.
	expect(read([{ who: "Ann", do: "hit", when: LANDS }]).problems).toEqual([]);
});
