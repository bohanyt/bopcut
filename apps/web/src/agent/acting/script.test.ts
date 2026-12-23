import { expect, test } from "bun:test";
import { PLACE_NAMES, placeOf } from "@/model3d/blocky-place";
import type { AgentElement } from "../elements";
import { JOBS } from "../guide/jobs";
import { findSaid, type Heard } from "./said";
import { GESTURE_NAMES } from "./gestures";
import { LIGHT_NAMES } from "./lights";
import { ACTIONS, buildAnimation, propsUsed, readAnimation, readCharacters } from "./script";
import { tightenVoice } from "./tighten";
import { type Person, planShots, SHOTS, viewOf } from "./shots";

const heard = (text: string, step = 0.4): Heard[] => text.split(" ").map((word, i) => ({ text: word, start: 0.3 + i * step, end: 0.3 + i * step + step * 0.8 }));
const canvas = { width: 1080, height: 1920 };
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }) };
const inside = (scene: AgentElement) => scene.compound!.elements!;
/** The example guide shows, with the words its recording would have. */
const example = JSON.parse(JOBS.animation.steps.find((step) => step.startsWith("Example: "))!.slice(9));
const words = heard("where is your homework the dog ate it we have no dog"), length = 5.4;
const read = (input: object, names = ["Ann", "Dad"], voice: Parameters<typeof readAnimation>[2] = { heard: words, length }) => readAnimation(input, names, voice);

test("the example of the guide becomes two scenes with cast, light, cameras and captions", () => {
	expect(readCharacters(example.characters)).toMatchObject({ problems: [], characters: [{ name: "Ann" }, { name: "Dad" }] });
	const { animation, problems } = read(example);
	expect(problems).toEqual([]);
	expect(animation.lines.map(({ who, from }) => [who, Math.round(from * 10) / 10])).toEqual([["Dad", 0.3], ["Ann", 1.9], ["Dad", 3.5]]);
	expect(animation.scenes.map(({ from, to, light }) => [Math.round(from * 10) / 10, to, light])).toEqual([[0, animation.scenes[1].from, "room"], [3.4, length, "tense"]]);
	expect(propsUsed(animation)).toEqual(new Map([["Dad", ["Paper"]]]));
	const built = buildAnimation(animation, { canvas, assets, id: "homework", start: 2 });
	expect(built.notes).toEqual([]);
	expect(built.scenes.map(({ agent_id, start }) => [agent_id, Math.round(start * 10) / 10])).toEqual([["homework-scene-1", 2], ["homework-scene-2", 5.4]]);
	// The scenes leave no gap, and neither do the cameras in them.
	expect(built.scenes[0].start + built.scenes[0].duration).toBeCloseTo(built.scenes[1].start, 3);
	for (const scene of built.scenes) {
		const cameras = inside(scene).filter(({ graphic }) => graphic?.definitionId === "camera3d");
		cameras.forEach((camera, i) => expect(camera.start).toBeCloseTo(i ? cameras[i - 1].start + cameras[i - 1].duration : 0, 3));
		expect(cameras[cameras.length - 1].start + cameras[cameras.length - 1].duration).toBeCloseTo(scene.duration, 3);
		expect(inside(scene).map(({ mediaId }) => mediaId).filter(Boolean)).toEqual(expect.arrayContaining(["Ann", "Dad"]));
	}
	expect(built.shots.filter(({ at }) => at > 3)).toEqual([{ at: expect.any(Number), shot: "face", on: ["Dad"] }, { at: expect.any(Number), shot: "two", on: ["Dad", "Ann"] }]);
	expect(built.captions.flatMap(({ caption }) => (caption!.text as string).split(" ")).join(" ")).toBe("where is your homework the dog ate it we have no dog");
	// Two people speak, so two outlines.
	expect(new Set(built.captions.map(({ caption }) => (caption!.style as Record<string, unknown>)["stroke.outer.color"])).size).toBe(2);
});

test("everything wrong is told at once, with what to pick", () => {
	const { problems } = read({
		lines: [{ who: "Dan", says: "where is" }, { who: "Ann", says: "something nobody said" }], captions: "yes",
		scenes: [
			{ place: "yards", cast: [] },
			{ from: "the dog", place: "yard", lights: "day", cast: [{ who: "Ann", at: "middle-left" }, { who: "Dad", at: "left", holds: "sord" }], actions: [{ who: "Dad", do: "jmp" }, { who: "Dad", do: "walk", when: 99, to: "right" }, { who: "Dad", do: "turn", when: 3 }] },
		],
	});
	const all = problems.join("\n");
	for (const part of ["did you mean Dad?", '"something nobody said" was not heard', "scenes[0].place", "did you mean yard?", "has no lights (did you mean light?)", "scenes[1].cast[0].at (in yard)", "did you mean Sword?", "did you mean jump?", "99 is not inside", "actions[2].faces", "captions: true or false"]) expect(all).toContain(part);
	expect(readCharacters([{ name: "a b" }, { name: "Ann", skin: "a.png", look: {} }, { name: "Ann" }, { name: "narrator" }]).problems).toHaveLength(4);
	expect(readCharacters(undefined).problems).toHaveLength(1);
});

test("hands do one thing at a time, and a moment stays in its scene", () => {
	const scene = (actions: object[]) => read({ lines: example.lines, scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }], actions }, { from: 3, place: "street", cast: [] }] }).problems.join("\n");
	expect(scene([{ who: "Ann", do: "wave", when: 1 }, { who: "Ann", do: "point", when: 1.4 }])).toContain("Ann still does wave until 2.4 s");
	expect(scene([{ who: "Ann", do: "wave", when: 1, until: 1.4 }, { who: "Ann", do: "point", when: 1.5 }, { who: "Ann", do: "nod", when: 1.5 }])).toBe("");
	expect(scene([{ who: "Ann", do: "wave", when: 4 }])).toContain("outside this scene, which goes from 0 to 3 s");
	expect(scene([{ who: "Ann", do: "wave", when: 2.95 }])).toContain("no time left in the scene");
});

test("without a voice, times are seconds and the animation ends after the last of them", () => {
	const scenes = [{ place: "stage", cast: [{ who: "Ann", at: Object.keys(placeOf("stage").spots)[0] }] }];
	const { animation, problems } = read({ lines: [{ who: "Ann", says: "hello there", from: 0.5, to: 2 }], scenes }, ["Ann"], { heard: null, length: null });
	expect(problems).toEqual([]);
	expect(animation.length).toBeCloseTo(2.6, 2);
	expect(animation.lines[0].words.map(({ text }) => text)).toEqual(["hello", "there"]);
	expect(read({ lines: [{ who: "Ann", says: "hello" }], scenes }, ["Ann"], { heard: null, length: 4 }).problems).toEqual([expect.stringContaining("give from and to in seconds")]);
	// One speaker needs no lines; with two, the words are listed to choose from.
	expect(read({ scenes }, ["Ann"]).animation.lines[0].who).toBe("Ann");
	expect(read({ scenes }).problems[0]).toContain("0.3 where · 0.7 is");
});

test("every place, light, gesture and shot builds, and nothing moves by a value that is no number", () => {
	for (const place of PLACE_NAMES) {
		const spots = Object.keys(placeOf(place).spots);
		for (const [i, name] of ACTIONS.entries()) {
			const { animation, problems } = read({ lines: example.lines, scenes: [{
				place, light: LIGHT_NAMES[i % LIGHT_NAMES.length], cast: [{ who: "Ann", at: spots[0] }, { who: "Dad", at: spots[1], holds: "Phone" }],
				actions: [{ who: "Ann", do: name, when: 1, ...((name === "walk" || name === "run") && { to: spots[2 % spots.length] }), ...(name === "turn" && { faces: "camera" }), ...(name === "take-out" && { what: "Cup" }) }],
				shots: [{ shot: SHOTS[i % SHOTS.length], on: SHOTS[i % SHOTS.length] === "over-shoulder" ? ["Ann", "Dad"] : "Ann" }],
			}] });
			expect([place, name, problems]).toEqual([place, name, []]);
			for (const element of inside(buildAnimation(animation, { canvas, assets, id: "a" }).scenes[0])) for (const { value, time } of element.keyframes ?? []) {
				if (!Number.isFinite(Number(value)) || !(time >= 0 && time <= element.duration + 1e-3)) throw new Error(`${place} ${name}: ${element.name} has ${value} at ${time}`);
			}
		}
	}
	expect(GESTURE_NAMES.length).toBeGreaterThan(20);
});

test("words are found with a filler between them, in order, and not from other words", () => {
	const said = heard("so well the big dog ate um it again the dog");
	expect(findSaid("dog ate it", said)).toMatchObject({ first: 4, last: 7 });
	expect(findSaid("the dog", said, 3)).toMatchObject({ first: 9, last: 10 });
	expect(findSaid("a cat", said)).toBeNull();
});

test("the camera goes round whoever stands in front, and shots nobody planned follow the voice", () => {
	const stands = (name: string, x: number, z: number, facing = 0): Person => ({ name, at: () => ({ x, z }), facing: () => facing, low: () => false });
	const shot = { shot: "close", on: ["Ann"], from: 0, to: 2, move: "in" } as const;
	expect(viewOf({ ...shot, on: ["Ann"] }, [stands("Ann", 0, 0)], canvas)).toMatchObject({ orbit: 0, blocked: false });
	expect(Math.abs(viewOf({ ...shot, on: ["Ann"] }, [stands("Ann", 0, 0), stands("Dad", 0, 1.4)], canvas).orbit)).toBeGreaterThan(15);
	const { animation } = read(example);
	const shots = planShots({ length, people: ["Ann", "Dad"], lines: animation.lines, loud: [{ who: "Dad", at: 4 }], first: true, tall: true });
	expect(shots[0]).toMatchObject({ shot: "close", on: ["Dad"], from: 0 });
	expect(shots.map(({ on }) => on).flat()).toContain("Ann");
	expect(shots.find(({ move }) => move === "jolt")).toMatchObject({ shot: "face", on: ["Dad"], lens: "wide", angle: "low" });
	// Nobody side by side on a tall picture, and a camera that moves only for the shout.
	expect(shots.map(({ shot: name }) => name)).not.toContain("two");
	expect(shots.filter(({ move }) => move !== "still" && move !== "jolt")).toEqual([]);
	expect(shots.every(({ from, to }) => to - from >= 0.4)).toBe(true);
});

test("a shout keeps its picture when somebody else is shocked by it", () => {
	const { animation } = read(example), shots = planShots({ length, people: ["Ann", "Dad"], lines: animation.lines, loud: [{ who: "Dad", at: 4 }, { who: "Ann", at: 4.3 }], first: true, tall: true });
	expect(shots[shots.length - 1]).toMatchObject({ on: ["Dad"], move: "jolt" });
});

test("pauses, fillers and left out words go, every word moves along, and a pause for a joke stays", () => {
	// 0.3 so, 0.7 um, 2.0 the dog the dog ate it, 6.0 my homework
	const at = (text: string, start: number) => text.split(" ").map((word, i) => ({ text: word, start: start + i * 0.4, end: start + i * 0.4 + 0.3 }));
	const words = [...at("so um", 0.3), ...at("the cat the dog ate it", 2), ...at("my homework", 6)], voice = { words, length: 8, fps: 30 };
	const quiet: [number, number][] = words.map(({ end }, i): [number, number] => [end, words[i + 1]?.start ?? 8]);
	const tight = tightenVoice({ ...voice, pauses: [[0, 0.3], ...quiet], leaveOut: ["the cat"] });
	expect(tight.problems).toEqual([]);
	expect(tight.words.map(({ text }) => text).join(" ")).toBe("so the dog ate it my homework");
	expect(tight.length).toBeLessThan(4);
	expect(tight.parts.reduce((sum, { from, to }) => sum + to - from, 0)).toBeCloseTo(tight.length, 6);
	// Each word is whole in a part, and none starts before the one before it ends.
	for (const { text, start, end } of words) if (!["um", "cat"].includes(text) && !(text === "the" && start === 2)) expect(tight.parts.some(({ from, to }) => from <= start && to >= end)).toBe(true);
	tight.words.forEach(({ start }, i) => expect(start).toBeGreaterThanOrEqual((tight.words[i - 1]?.end ?? 0) - 0.01));
	const joke = tightenVoice({ ...voice, pauses: quiet, pauseAfter: ["ate it"] }).words;
	expect(joke[joke.length - 2].start - joke[joke.length - 3].end).toBeCloseTo(6 - 4.3, 1);
	expect(tightenVoice({ ...voice, pauses: quiet, cut: false })).toMatchObject({ length: 8, parts: [{ from: 0, to: 8 }] });
	expect(tightenVoice({ ...voice, pauses: null, leaveOut: ["a bird"] }).problems).toEqual(['voice.leaveOut: "a bird" is not said']);
});
