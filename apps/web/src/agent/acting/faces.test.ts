import { expect, test } from "bun:test";
import type { AgentElement } from "../elements";
import { changesOf, readFace } from "./faces";
import { BLOCKY_RIG } from "./rig";
import { buildAnimation, mouthsOf, readAnimation } from "./script";

const canvas = { width: 1080, height: 1920 }, media = (name: string) => ({ mediaId: name });
const face = ["Head", "ArmR", "ArmL", "Mouth", "Mouth_Smile", "Mouth_Grin", "LidR", "LidL", "EyebrowR", "EyebrowL", "PupilR", "PupilL"], own = { joints: new Set(face), neck: 1.5, hips: 0.75, head: 1, rig: BLOCKY_RIG, rest: "Mouth_Smile" };
const cast = [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }];
const read = (scene: object, lines: object[] = []) => readAnimation({ lines, scenes: [{ place: "yard", cast, ...scene }] }, ["Ann", "Dad"], { heard: null, length: 6, mouths: (who) => mouthsOf(who === "Dad" ? own : undefined) });
const built = (actions: object[], lines: object[] = []) => {
	const { animation, problems } = read({ actions }, lines);
	expect(problems).toEqual([]);
	const { scenes } = buildAnimation(animation, { canvas, assets: { character: (name) => ({ mediaId: name, ...(name === "Dad" && { own }) }), place: media, sky: media }, id: "a" });
	return (name: string) => scenes[0].compound!.elements!.find((element) => element.name === name)!;
};
/** The value of a setting that jumps. */
const at = ({ keyframes = [] }: AgentElement, path: string, time: number) => Number(keyframes.filter((key) => key.path === path && key.time <= time).at(-1)?.value ?? 0);
const paths = ({ keyframes = [] }: AgentElement) => new Set(keyframes.map(({ path }) => path));

test("a face stays until the next one, on a blocky character and on one made elsewhere", () => {
	const person = built([{ who: "Ann", do: "feel", face: "sad", when: 1 }, { who: "Ann", do: "nod", face: "happy", when: 3 }, { who: "Dad", do: "feel", face: "grin", when: 1 }, { who: "Dad", do: "feel", face: "neutral", when: 4 }]), ann = person("Ann"), dad = person("Dad");
	expect([0.5, 2, 3.5, 5.5].map((time) => [at(ann, "part.Mouth_Sad.positionZ", time), at(ann, "part.Mouth_Happy.positionZ", time)])).toEqual([[0, 0], [0.0625, 0], [0, 0.0625], [0, 0.0625]]);
	expect(at(ann, "part.BrowR.positionZ", 2)).toBe(0.0625);
	expect([0.5, 2, 4.5].map((time) => at(dad, "part.Mouth_Grin.positionZ", time))).toEqual([0, 0.0625, 0]);
	// Each gets only the parts it has.
	expect([...paths(ann)].filter((path) => /Lid[RL]|Pupil|Eyebrow/.test(path))).toEqual([]);
	expect([...paths(dad)].filter((path) => /Brow[RL]|Eyelids|Mouth_Sad/.test(path) && !/Eyebrow/.test(path))).toEqual([]);
	expect(paths(dad).has("part.LidR.positionZ") && paths(dad).has("part.PupilL.positionX")).toBe(true);
});

test("gestures bring their own face, which passes, unless another was asked for", () => {
	const person = built([{ who: "Dad", do: "angry", when: 1, until: 3 }, { who: "Ann", do: "shocked", when: 2 }]), dad = person("Dad"), ann = person("Ann");
	const brow = (time: number) => at(dad, "part.EyebrowL.rotationZ", time);
	expect(brow(2)).toBeGreaterThan(12);
	expect(Math.abs(brow(5))).toBeLessThan(2);
	expect(at(ann, "part.Mouth_O.positionZ", 2.5)).toBe(0.0625);
	const asked = built([{ who: "Dad", do: "angry", face: "happy", when: 1, until: 3 }])("Dad");
	expect(at(asked, "part.EyebrowL.rotationZ", 2)).toBeLessThan(0);
	expect(at(asked, "part.Mouth_Grin.positionZ", 5)).toBe(0.0625);
});

test("the mouth that talks takes the place of the one that feels", () => {
	const ann = built([{ who: "Ann", do: "feel", face: "happy" }], [{ who: "Ann", says: "no way that is so funny", from: 1, to: 3 }])("Ann");
	let open = 0;
	for (let time = 0; time < 5.9; time += 1 / 30) {
		const talks = at(ann, "part.Mouth.positionZ", time) > 0, smiles = at(ann, "part.Mouth_Happy.positionZ", time) > 0;
		expect(talks && smiles).toBe(false);
		expect(talks || smiles).toBe(true);
		open += Number(talks);
	}
	expect(open).toBeGreaterThan(12);
});

test("one that always smiles shows one mouth at a time, and a smile turned over when it is sad", () => {
	const dad = built([{ who: "Dad", do: "feel", face: "happy", when: 1 }, { who: "Dad", do: "feel", face: "sad", when: 4.5 }], [{ who: "Dad", says: "well that was quick", from: 2, to: 3 }])("Dad");
	const smile = (time: number) => dad.keyframes!.filter(({ path, time: at }) => path === "part.Mouth_Smile.visible" && at <= time).at(-1)!.value;
	expect([0.5, 1.5, 2.5, 3.5, 5].map(smile)).toEqual([true, false, false, false, true] as never[]);
	expect([0.5, 5].map((time) => at(dad, "part.Mouth_Smile.rotationZ", time))).toEqual([0, 180]);
	// Also when nothing is felt.
	const talks = built([], [{ who: "Dad", says: "hello there", from: 1, to: 2 }])("Dad");
	for (let time = 0; time < 3; time += 1 / 30) expect(talks.keyframes!.filter(({ path, time: at }) => path === "part.Mouth_Smile.visible" && at <= time).at(-1)!.value as unknown).toBe(at(talks, "part.Mouth.positionZ", time) === 0);
});

test("a face that is not there is refused with those that are", () => {
	expect(read({ actions: [{ who: "Dad", do: "feel", face: "hapy" }] }).problems).toEqual(['scenes[0].actions[0].face: no "hapy" (did you mean happy?). Pick one of neutral, happy, sad, angry, surprised, worried, smug, Grin']);
	expect(read({ actions: [{ who: "Dad", do: "feel" }] }).problems[0]).toContain("actions[0].face: what the face says");
	expect(read({ cast: [{ who: "Ann", at: "left", face: "Grin" }] }).problems[0]).toContain("cast[0].face: no \"Grin\"");
	expect(readFace("Mouth_Grin", ["Grin"], "face")).toEqual({ face: "Grin" });
});

test("what a gesture shows goes over what stays", () => {
	expect(changesOf([{ from: 0, face: "sad" }, { from: 4, face: "happy" }], [{ from: 1, to: 2, face: "angry" }], 6)).toEqual([{ from: 0, to: 1, face: "sad" }, { from: 1, to: 2, face: "angry" }, { from: 2, to: 4, face: "sad" }, { from: 4, to: 6, face: "happy" }]);
});
