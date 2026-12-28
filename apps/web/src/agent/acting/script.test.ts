import { expect, test } from "bun:test";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { readOwnThing } from "@/model3d/own-thing";
import { PLACE_NAMES, placeOf } from "@/model3d/blocky-place";
import type { AgentElement } from "../elements";
import { JOBS } from "../guide/jobs";
import { findSaid, type Heard } from "./said";
import { GESTURE_NAMES } from "./gestures";
import { LIGHT_NAMES } from "./lights";
import { ACTIONS, buildAnimation, propsUsed, readAnimation, readCharacters, silentScenes, squeezeAnimation } from "./script";
import { doubtfulTimes, soundsBetween, tightenSilence, tightenVoice, timeAfter } from "./tighten";
import { isOfThing, type Person, planShots, SHOTS, viewOf } from "./shots";

const heard = (text: string, step = 0.4): Heard[] => text.split(" ").map((word, i) => ({ text: word, start: 0.3 + i * step, end: 0.3 + i * step + step * 0.8 }));
const canvas = { width: 1080, height: 1920 };
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }) };
/** Something that stands there: any file does. */
const box = readOwnThing(buildBlockyCharacter(drawSkin({})), { stands: true });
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
				place, light: LIGHT_NAMES[i % LIGHT_NAMES.length], cast: [{ who: "Ann", at: spots[0], ...(["offer", "give", "check", "show", "insert"].includes(name) && { holds: "Paper" }) }, { who: "Dad", at: spots[1], ...(!["offer", "give"].includes(name) && { holds: "Phone" }) }],
				things: name === "insert" ? [{ what: "Box", at: spots[2 % spots.length] }] : [],
				actions: [{ who: "Ann", do: name, when: 1, ...((name === "walk" || name === "run") && { to: spots[2 % spots.length] }), ...(name === "turn" && { faces: "camera" }), ...(name === "take-out" && { what: "Cup" }), ...(name === "feel" && { face: "happy" }) }],
				// A shot of a thing is of a spot here, with Ann beside it.
				shots: [{ shot: SHOTS[i % SHOTS.length], on: SHOTS[i % SHOTS.length] === "over-shoulder" ? ["Ann", "Dad"] : isOfThing(SHOTS[i % SHOTS.length]) ? [spots[2 % spots.length], "Ann"] : "Ann" }],
			}] }, undefined, { heard: words, length, things: ["Box"] });
			expect([place, name, problems]).toEqual([place, name, []]);
			for (const element of inside(buildAnimation(animation, { canvas, assets: { ...assets, thing: () => ({ mediaId: "box", own: box }) }, id: "a" }).scenes[0])) for (const { value, time } of element.keyframes ?? []) {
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

test("a building is shown whole before anything else, and one name over a shoulder is who is seen", () => {
	const { animation } = read(example), asked = { length: 8, people: ["Ann", "Dad"], lines: animation.lines, loud: [], first: true, tall: true };
	const [opening, next, ...rest] = planShots({ ...asked, opens: true }), plain = planShots(asked);
	expect(opening).toMatchObject({ shot: "far", from: 0, move: "still" });
	expect(next.from).toBe(opening.to);
	expect([next, ...rest].at(-1)!.to).toBe(8);
	expect(plain[0].shot).not.toBe("far");

	const two: Person[] = [["Ann", -0.9], ["Dad", 0.9]].map(([name, x]) => ({ name: String(name), at: () => ({ x: Number(x), z: 0 }), facing: () => 0, low: () => false })), tall = { width: 1080, height: 1920 };
	const far = { shot: "far" as const, on: ["Ann", "Dad"], move: "still" as const, from: 0, to: 2 };
	// All of the building is in the picture, and no caption (in shares of half the picture under its middle) lies over the people.
	for (const rises of [3, 6, 9, 12]) for (const [picture, over, under] of [[tall, 0.45, 0.58], [{ width: 1920, height: 1080 }, 0.6, 0.8]] as const) {
		const { y, distance } = viewOf(far, two, picture, undefined, [], rises), half = distance * Math.tan(Math.PI / 9), head = (y - 2.1) / half, feet = y / half;
		expect(rises).toBeLessThanOrEqual(y + half + 0.01);
		expect(feet).toBeLessThan(1);
		expect(feet < over || head > under).toBe(true);
	}
	// Where there is no building, it is the wide shot.
	expect(viewOf(far, two, tall)).toEqual(viewOf({ ...far, shot: "wide" }, two, tall));

	const scene = { ...example.scenes[0], shots: [{ shot: "over-shoulder", on: "Dad" }] }, over = read({ ...example, scenes: [scene, ...example.scenes.slice(1)] }).animation.scenes[0].shots!;
	expect(over[0].on.at(-1)).toBe("Dad");
	expect(over[0].on).toHaveLength(2);
});

test("a shout keeps its picture when somebody else is shocked by it", () => {
	const { animation } = read(example), shots = planShots({ length, people: ["Ann", "Dad"], lines: animation.lines, loud: [{ who: "Dad", at: 4 }, { who: "Ann", at: 4.3 }], first: true, tall: true });
	expect(shots[shots.length - 1]).toMatchObject({ on: ["Dad"], move: "jolt" });
});

test("pauses, fillers and left out words go, whole words stay, and a pause for a joke stays", () => {
	// 0.3 so, 0.7 um, 2.0 the dog the dog ate it, 6.0 my homework
	const at = (text: string, start: number) => text.split(" ").map((word, i) => ({ text: word, start: start + i * 0.4, end: start + i * 0.4 + 0.3 }));
	const words = [...at("so um", 0.3), ...at("the cat the dog ate it", 2), ...at("my homework", 6)], voice = { words, length: 8, fps: 30 };
	const quiet: [number, number][] = words.map(({ end }, i): [number, number] => [end, words[i + 1]?.start ?? 8]);
	const tight = tightenVoice({ ...voice, pauses: [[0, 0.3], ...quiet], leaveOut: ["the cat"] });
	expect(tight.problems).toEqual([]);
	expect(tight.words.map(({ text }) => text).join(" ")).toBe("so the dog ate it my homework");
	expect(timeAfter(tight.parts, 8)).toBeLessThan(4);
	// Each word is whole in a part, and none starts before the one before it ends.
	for (const { text, start, end } of words) if (!["um", "cat"].includes(text) && !(text === "the" && start === 2)) expect(tight.parts.some(({ from, to }) => from <= start && to >= end)).toBe(true);
	const joke = tightenVoice({ ...voice, pauses: quiet, pauseAfter: ["ate it"] }).parts;
	expect(timeAfter(joke, 6) - timeAfter(joke, 4.3)).toBeCloseTo(6 - 4.3, 1);
	expect(tightenVoice({ ...voice, pauses: quiet, cut: false })).toMatchObject({ parts: [{ from: 0, to: 8 }] });
	expect(tightenVoice({ ...voice, pauses: null, leaveOut: ["a bird"] }).problems).toEqual(['voice.leaveOut: "a bird" is not said']);
});

// Mistake ledger L019.
test("when nobody knows the words, silence is cut, and what was timed in the recording moves along", () => {
	const lines = [{ who: "Ann", says: "is that mine", from: 0.5, to: 2 }, { who: "Dad", says: "no it is not", from: 6, to: 7 }];
	const cast = [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }];
	const { animation, problems } = read({ lines, scenes: [{ place: "yard", cast, actions: [{ who: "Dad", do: "shrug", when: 6 }, { who: "Ann", do: "wave", when: 1.8 }], shots: [{ shot: "close", on: "Ann" }, { shot: "face", on: "Ann", when: 3 }, { shot: "close", on: "Dad", when: 5.9 }] }] }, undefined, { heard: null, length: 8 });
	expect(problems).toEqual([]);
	const pauses: [number, number][] = [[0, 0.5], [2, 6], [7, Number.POSITIVE_INFINITY]], parts = tightenSilence({ length: 8, pauses, fps: 30, keep: silentScenes(animation) });
	expect(parts).toHaveLength(2);
	const { length: after, lines: said, scenes: [scene] } = squeezeAnimation(animation, parts, true);
	expect(after).toBeLessThan(3.6);
	expect(said[1].from - said[0].to).toBeCloseTo(0.33, 1);
	expect(said[1].words).toHaveLength(4);
	expect(scene.actions.find(({ who }) => who === "Dad")!.from).toBeCloseTo(said[1].from, 1);
	// The look at Ann while nobody spoke is gone with the pause; the shots left follow one another to the end.
	expect(scene.shots!.map(({ on }) => on)).toEqual([["Ann"], ["Dad"]]);
	expect([scene.shots![0].to, scene.shots![1].to]).toEqual([scene.shots![1].from, after]);
	for (const element of inside(buildAnimation({ ...animation, scenes: [scene], length: after, lines: said }, { canvas, assets, id: "a" }).scenes[0])) for (const { time } of element.keyframes ?? []) expect(time).toBeLessThanOrEqual(element.duration + 1e-3);
});

test("a scene in which nothing is said keeps its silence", () => {
	const { animation } = read({ lines: [{ who: "Ann", says: "here", from: 3, to: 4 }], scenes: [{ place: "house", cast: [] }, { from: 2, place: "room", cast: [{ who: "Ann", at: "left" }] }] }, ["Ann"], { heard: null, length: 4 });
	expect(silentScenes(animation)).toEqual([{ from: 0, to: 2 }]);
	const { scenes } = squeezeAnimation(animation, tightenSilence({ length: 4, pauses: [[0, 3]], fps: 30, keep: silentScenes(animation) }), true);
	expect(scenes[0]).toMatchObject({ from: 0, to: 2 });
	expect(scenes[1].to).toBeCloseTo(3.17, 1);
});

test("one mistake is told once, and a long shot over several lines goes nearer unless it was to hold", () => {
	const lines = [{ who: "Dad", says: "go home", from: 0.2, to: 1.4 }, { who: "Dad", says: "go home", from: 1.8, to: 3 }, { who: "Dad", says: "go home", from: 3.4, to: 4.6 }], shots = [{ shot: "face", on: "Dad" }];
	const story = (at: string, more = {}) => ({ lines, scenes: [{ place: "yard", cast: [{ who: "Ann", at }, { who: "Dad", at: "right" }], actions: [{ who: "Ann", do: "nod", when: 1 }], ...more }] });
	expect(read(story("back-rihgt", { shots: [{ shot: "close", on: "Ann" }] }), undefined, { heard: null, length: 5 }).problems).toHaveLength(1);
	const notes = (more = {}) => buildAnimation(read(story("left", more), undefined, { heard: null, length: 5 }).animation, { canvas, assets, id: "a" });
	const nearer = notes({ shots: [{ shot: "close", on: "Dad" }] });
	expect(nearer.notes).toEqual([expect.stringContaining("at 1.7 and 3.3 s the camera goes nearer")]);
	expect(nearer.shots.map(({ shot, at }) => [shot, at])).toEqual([["close", 0], ["face", 1.74], ["face", 3.34]]);
	expect(notes({ shots: [{ ...shots[0], move: "still" }] })).toMatchObject({ notes: [], shots: [{ shot: "face" }] });
	expect(notes().notes).toEqual([]);
	// Nobody planned: it opens on the speaker, shows both, and goes nearer when he goes on.
	expect(notes().shots.length).toBeGreaterThan(1);
});

test("captions stay on one line", () => {
	const lines = [{ who: "Ann", says: "aku mau di rumah saja menyelesaikannyasendiri dong", from: 0, to: 4 }];
	const { captions } = buildAnimation(read({ lines, scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left" }] }] }, ["Ann"], { heard: null, length: 4 }).animation, { canvas, assets, id: "a" });
	expect(captions.map(({ caption }) => caption!.text)).toEqual(["aku mau di", "rumah saja", "menyelesaikannyasendiri", "dong"]);
	const sizes = captions.map(({ caption }) => (caption!.style as { fontSize: number }).fontSize);
	expect(sizes[0]).toBe(4.8);
	expect(sizes[2]).toBeLessThan(3.5);
});

test("guessed times are noticed: another speaker in the middle of a sound, a line in a pause, a sound nobody says", () => {
	const sounds = soundsBetween([[0, 0.2], [2, 2.6], [3.5, 3.6], [6, 7], [9, 10]], 10);
	expect(sounds).toEqual([{ from: 0, to: 2 }, { from: 2.6, to: 6 }, { from: 7, to: 9 }]);
	const line = (who: string, from: number, to: number) => ({ who, from, to });
	expect(doubtfulTimes([line("Ann", 0.2, 2), line("Dad", 2.5, 6.1), line("Dad", 7, 8), line("Dad", 8, 9)], sounds)).toEqual([]);
	expect(doubtfulTimes([line("Ann", 0.2, 4), line("Dad", 4, 6), line("Ann", 6, 7)], sounds)).toEqual([
		"lines[1] (Dad, 4.0–6.0 s) starts in the middle of a sound that goes from 2.6–6.0 s", "lines[2] (Ann, 6.0–7.0 s) is mostly where the voice is quiet", "the voice sounds from 7.0–9.0 s, but no line is there",
	]);
});

test("the camera looks at the neck of somebody else's model, and stands back for a large head", () => {
	const person = (more: object): Person[] => [{ name: "Ann", at: () => ({ x: 0, z: 0 }), facing: () => 0, low: () => false, ...more }], shot = (name: "wide" | "face") => ({ shot: name, on: ["Ann"], from: 0, to: 2, move: "still" as const });
	// Over a shoulder on a tall picture the whole head of the one who is seen is in it, also when the camera comes nearer.
	for (const head of [1, 1.5, 2]) for (const move of ["still", "in"] as const) for (const [x, z] of [[1.1, 0], [1.6, 0.5], [-1.4, -0.3]]) {
		const two = [{ ...person({ head })[0], name: "Back", at: () => ({ x: -x / 2, z: -z / 2 }) }, { ...person({ head })[0], name: "Seen", at: () => ({ x: x / 2, z: z / 2 }) }];
		const over = viewOf({ shot: "over-shoulder", on: ["Back", "Seen"], move, from: 0, to: 2 }, two, { width: 1080, height: 1920 }), turn = (over.orbit * Math.PI) / 180;
		const across = Math.abs((x / 2 - over.x) * Math.cos(turn) - (z / 2 - over.z) * Math.sin(turn)), away = over.distance * (move === "in" ? 0.88 : 1) - (x / 2 - over.x) * Math.sin(turn) - (z / 2 - over.z) * Math.cos(turn);
		expect(across + 0.3 * head).toBeLessThan(away * Math.tan(Math.PI / 9) * (1080 / 1920));
	}
	const blocky = viewOf(shot("face"), person({}), canvas), small = viewOf(shot("face"), person({ neck: 1, head: 2 }), canvas);
	expect(small.distance).toBeCloseTo(blocky.distance * 2);
	expect(small.y - 1).toBeCloseTo((blocky.y - 1.5) * 2);
	expect(viewOf(shot("wide"), person({ neck: 1, head: 2 }), canvas).distance).toBe(viewOf(shot("wide"), person({}), canvas).distance);
	// Only joints it has are moved, its legs bend by their own length, and its pictures are not made into pixels.
	const { animation } = read(example), own = { joints: new Set(["Head", "LegR"]), neck: 1, hips: 0.5, head: 2 };
	const ann = inside(buildAnimation(animation, { canvas, id: "x", assets: { ...assets, character: (name: string) => ({ mediaId: name, ...(name === "Ann" && { own }) }) } }).scenes[0]).find(({ name }) => name === "Ann")!;
	expect([...new Set(ann.keyframes!.flatMap(({ path }) => /^part\.([^.]+)/.exec(path)?.[1] ?? []))].sort()).toEqual(["Head", "LegR"]);
	expect(ann.model3d!.params).toEqual({ modelPlacement: "file", rotationY: expect.any(Number) });
	expect(ann).not.toHaveProperty("own");
});

test("without a voice there is time for what is done last (L039)", () => {
	const cast = [{ who: "Ann", at: "left", holds: "Phone" }, { who: "Dad", at: "right" }];
	const { animation, problems } = read({ scenes: [{ place: "yard", cast, actions: [{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 3 }] }] }, ["Ann", "Dad"], { heard: null, length: null });
	expect(problems).toEqual([]);
	const [scene] = animation.scenes, take = scene.actions[1];
	expect([take.to - take.from, scene.to - take.to >= 0.15]).toEqual([expect.closeTo(0.9, 2), true]);
});
