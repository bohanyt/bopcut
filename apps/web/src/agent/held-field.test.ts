import { expect, test } from "bun:test";
import { heldFrom, heldShort, heldText, readHeld } from "@/rendering/held";
import type { AgentElement } from "./elements";
import { buildAnimation, readAnimation } from "./acting/script";
import type { TScene } from "@/timeline";
import type { DraftOp } from "./draft";
import { checkHeld, curveNamed, heldLine, heldParams, heldVideo, measureHeldFields, readParams, withCurves } from "./held-field";
import { meantOp } from "./op-fields";

/** A made-up measured movement: one second that comes round. */
const curve = heldText(heldFrom(20, Array.from({ length: 20 }, (_, i) => ({ turn: Math.sin((Math.PI * i) / 10), up: 0.5 * Math.cos((Math.PI * i) / 10), roll: 0, near: 0 }))));
const said = (run: () => unknown): string => { try { run(); } catch (error) { return (error as Error).message; } return ""; };
const meant = (op: object) => meantOp(op as DraftOp) as unknown as Record<string, any>;

test("one field names the movement: by its name, with how much of it, or none", () => {
	expect(heldParams("walk", "cam")).toEqual({ "held.like": "walk", "held.curve": "", "held.start": 0 });
	expect(heldParams({ like: "run", strength: 0.8, smooth: 0.5, start: 3 }, "cam")).toEqual({ "held.like": "run", "held.curve": "", "held.strength": 0.8, "held.smooth": 0.5, "held.start": 3 });
	// A jolt comes at a second of the clip.
	expect(heldParams({ like: "jolt", at: 1.5 }, "cam")).toEqual({ "held.like": "jolt", "held.curve": "", "held.start": 1.5 });
	expect(readHeld(heldParams({ like: "jolt", at: 1.5 }, "cam") as Record<string, string | number>)).toMatchObject({ move: "jolt", start: -1.5 });
	expect(heldParams(false, "cam")).toEqual({ "held.like": "none" });
	expect(heldParams("none", "cam")).toEqual({ "held.like": "none" });
	// A measured movement is its curve; where it starts was said when it was measured.
	expect(heldParams({ curve, strength: 2 }, "cam")).toEqual({ "held.like": "video", "held.curve": curve, "held.strength": 2, "held.start": 0 });
});

test("what is wrong with the field is said with what to send", () => {
	expect(said(() => heldParams({ like: "dance" }, "cam"))).toBe('cam.held.like: "dance" is none of calm, walk, run, jolt, none. For the movement of a video: {"video": "its file"}');
	expect(said(() => heldParams({ like: "walk", strength: 3 }, "cam"))).toBe("cam.held.strength: 0 to 2 (1 is the movement as it is)");
	expect(said(() => heldParams({ like: "walk", smooth: -1 }, "cam"))).toBe("cam.held.smooth: 0 to 1 (1 takes the fast trembling out)");
	expect(said(() => heldParams({ like: "walk", at: 1 }, "cam"))).toBe('cam.held.at: the second of the clip a jolt comes at, with like: "jolt" and without start');
	expect(said(() => heldParams({ like: "walk", video: "a.mp4" }, "cam")).startsWith("cam.held: held takes one of like (calm, walk, run, jolt, none) and video (a file)")).toBe(true);
	expect(said(() => heldParams({ like: "walk", shake: 2 }, "cam")).startsWith("cam.held: unknown shake; held takes one of like")).toBe(true);
	expect(said(() => heldParams({}, "cam")).startsWith("cam.held: held takes one of like")).toBe(true);
	expect(said(() => heldParams({ curve: "h1:20:!!" }, "cam"))).toBe("cam.held.curve: not a measured movement. Send video with a file, or like: calm, walk, run, jolt");
	// A video that nobody measured: where it is measured, and what works here.
	expect(said(() => heldParams({ video: "walk.mp4" }, "cam"))).toBe("cam.held.video: the movement of walk.mp4 is measured when the draft is sent with submit_draft, or the animation with make_animation. Here, send like: calm, walk, run, jolt");
});

test("in a draft the field becomes the clip's settings: on a set, and on the element of an add", () => {
	expect(meant({ op: "set", match: { agentId: "cam" }, held: { like: "walk", strength: 0.8 } })).toEqual({ op: "set", match: { agentId: "cam" }, params: { "held.like": "walk", "held.curve": "", "held.strength": 0.8, "held.start": 0 } });
	// The clip's own params are the more exact word.
	expect(meant({ op: "set", match: { agentId: "cam" }, held: "calm", params: { "held.strength": 1.5, cameraOrbit: 20 } }).params).toEqual({ "held.like": "calm", "held.curve": "", "held.strength": 1.5, "held.start": 0, cameraOrbit: 20 });
	const added = meant({ op: "add", track: { name: "Camera" }, element: { agent_id: "cam", name: "Camera", graphic: { definitionId: "camera3d" }, start: 0, duration: 4, held: { like: "run" } } });
	expect(added.element.held).toBeUndefined();
	expect(added.element.params).toEqual({ "held.like": "run", "held.curve": "", "held.start": 0 });
	// An op without the field is the same object, as before.
	const plain = { op: "set", match: { agentId: "cam" }, params: { cameraOrbit: 20 } } as unknown as DraftOp;
	expect(meantOp(plain)).toBe(plain);
	// A field that cannot be read stays, and the op says why when it runs.
	const wrong = meant({ op: "set", match: { agentId: "cam" }, held: { like: "walk", strength: 9 } });
	expect(wrong.held).toEqual({ like: "walk", strength: 9 });
	expect(said(() => checkHeld(wrong))).toBe("set.held.strength: 0 to 2 (1 is the movement as it is)");
	expect(said(() => checkHeld(meant({ op: "add", element: { agent_id: "cam", name: "Camera", start: 0, duration: 1, held: { video: "walk.mp4" } } }))).startsWith("cam.held.video: the movement of walk.mp4 is measured when the draft is sent")).toBe(true);
	expect(said(() => checkHeld({ op: "delete", match: { agentId: "cam" }, held: "walk" }))).toBe("delete: held goes on the clip: in element, or on a set");
	expect(said(() => checkHeld(meant({ op: "set", match: { agentId: "cam" }, held: "walk" })))).toBe("");
});

test("a video named in the field is measured once the draft comes in, and the draft carries its curve", async () => {
	const asked: object[] = [];
	const measure = async (input: { video: string; start?: number; seconds?: number }) => { asked.push(input); return { curve }; };
	const ops = [
		{ op: "set", match: { agentId: "cam" }, held: { video: "walk.mp4", strength: 0.8, start: 2, seconds: 4 } },
		{ op: "add", element: { agent_id: "title", name: "Title", start: 0, duration: 2, held: { video: "walk.mp4" } } },
		{ op: "set", match: { agentId: "other" }, held: "calm" },
	];
	expect(ops.map((op) => heldVideo(op.held ?? (op as { element?: { held?: unknown } }).element?.held))).toEqual(["walk.mp4", "walk.mp4", undefined]);
	const measured = await measureHeldFields(ops, (op, index) => `ops[${index}] (${op.op})`, measure);
	expect(asked).toEqual([{ video: "walk.mp4", start: 2, seconds: 4 }, { video: "walk.mp4" }]);
	expect(measured.map(meant)).toEqual([
		{ op: "set", match: { agentId: "cam" }, params: { "held.like": "video", "held.curve": curve, "held.strength": 0.8, "held.start": 0 } },
		{ op: "add", element: { agent_id: "title", name: "Title", start: 0, duration: 2, params: { "held.like": "video", "held.curve": curve, "held.start": 0 } } },
		{ op: "set", match: { agentId: "other" }, params: { "held.like": "calm", "held.curve": "", "held.start": 0 } },
	]);
	// What was sent is not changed.
	expect(ops[0].held).toEqual({ video: "walk.mp4", strength: 0.8, start: 2, seconds: 4 });
	// A video that cannot be measured says which clip's it was; too much of it is refused before anything runs.
	const failed = await measureHeldFields([ops[0]], () => "ops[0] (set)", async () => { throw new Error("No video in walk.mp4."); }).then(() => "", (error: Error) => error.message);
	expect(failed).toBe("ops[0] (set).held.video: No video in walk.mp4.");
	const long = await measureHeldFields([{ op: "set", held: { video: "walk.mp4", seconds: 90 } }], () => "ops[0] (set)", measure).then(() => "", (error: Error) => error.message);
	expect(long).toBe("ops[0] (set).held.seconds: how much of the video is measured, 1 to 20 (6 when left out)");
});

test("a read shows a kept movement by a short name, which stands for the curve when it is sent back", () => {
	const named = heldText({ ...heldFrom(20, Array.from({ length: 120 }, (_, i) => ({ turn: Math.sin((Math.PI * i) / 60), up: 0, roll: 0, near: 0 }))), from: { name: "walk, 1.mp4", at: 1.5 } });
	const params = { "held.like": "video", "held.curve": named, "held.strength": 0.8, opacity: 1 };
	const short = heldShort(named);
	expect(named.length).toBeGreaterThan(1200);
	expect(short).toMatch(/^walk, 1\.mp4 from 1\.5 s #[0-9a-z]{7}$/);
	expect(readParams(params)).toEqual({ ...params, "held.curve": short });
	const plain = { opacity: 1, "held.like": "walk", "held.curve": "" };
	expect(readParams(plain)).toBe(plain);
	// In one line, which `held` takes back whole.
	expect(heldLine(params)).toBe(`${short}, strength 0.8`);
	expect(heldLine({ "held.like": "jolt", "held.start": 1.5 })).toBe("jolt, at 1.5");
	expect(heldLine({ "held.like": "video" })).toBe("from a video, none taken yet");
	for (const none of [{}, { "held.like": "none", "held.strength": 0.8 }]) expect(heldLine(none)).toBeUndefined();
	expect(heldParams(`${short}, strength 0.8, start 2`, "cam")).toEqual({ "held.like": "video", "held.curve": short, "held.strength": 0.8, "held.start": 2 });
	expect(heldParams("jolt, at 1.5", "cam")).toEqual({ "held.like": "jolt", "held.curve": "", "held.start": 1.5 });
	expect(heldParams({ curve: short }, "cam")).toMatchObject({ "held.like": "video", "held.curve": short });
	// Every name in an op becomes the curve of the clip that has it; what holds none is the same object.
	const scenes = [{ tracks: { overlay: [], main: { elements: [{ params }] }, audio: [] } }] as unknown as TScene[];
	const back = <T>(op: T) => withCurves(op, curveNamed(() => scenes));
	expect(back({ op: "set", params: { "held.curve": short, opacity: 0.5 } })).toEqual({ op: "set", params: { "held.curve": named, opacity: 0.5 } });
	expect(back([{ field: "params.held.curve", from: short, to: "" }])).toEqual([{ field: "params.held.curve", from: named, to: "" }]);
	const other = { op: "set", params: { opacity: 0.5, content: short } };
	expect(back(other)).toBe(other);
	expect(said(() => back({ params: { "held.curve": "walk.mp4 from 0 s #0000000" } }))).toBe('held.curve: no clip here has the movement "walk.mp4 from 0 s #0000000". Leave it out to keep a clip\'s own, or take one from a video: held: {"video": "its file"}');
});

const canvas = { width: 1920, height: 1080 };
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }), sound: () => 0 };
const lines = [{ who: "Ann", says: "look at this", from: 0.6, to: 1.6 }];
const scene = (more: object) => ({ place: "yard", cast: [{ who: "Ann", at: "left" }], shots: [{ shot: "wide" }, { shot: "close", on: "Ann", when: 2 }], ...more });
const cameras = (scenes: object[]): AgentElement[] => {
	const { animation, problems } = readAnimation({ lines, scenes }, ["Ann"], { heard: null, length: 4 });
	expect(problems).toEqual([]);
	return buildAnimation(animation, { canvas, assets, id: "a" }).scenes.flatMap((each) => each.compound!.elements!.filter((clip) => clip.graphic?.definitionId === "camera3d"));
};

test("a scene of an animation held by hand: every camera of it gets the movement, and a scene without is as before", () => {
	const still = cameras([scene({})]), held = cameras([scene({ held: { like: "walk", strength: 0.6 } })]);
	expect(still.length).toBe(2);
	for (const clip of still) expect(Object.keys(clip.params ?? {}).filter((key) => key.startsWith("held."))).toEqual([]);
	for (const clip of held) expect(clip.params).toMatchObject({ "held.like": "walk", "held.strength": 0.6 });
	// Nothing else of the cameras changes: where they stand, what they look at and how they move.
	const without = (clip: AgentElement) => ({ ...clip, params: Object.fromEntries(Object.entries(clip.params ?? {}).filter(([key]) => !key.startsWith("held."))) });
	expect(held.map(without)).toEqual(still.map(without));
	// A shot that sways as well would sway twice: the scene's movement wins, once said. A jolt is a hit and stays.
	const shots = (first: string) => [{ shot: "wide", move: first }, { shot: "close", on: "Ann", when: 2, move: "jolt" }];
	const built = (more: object) => buildAnimation(readAnimation({ lines, scenes: [scene(more)] }, ["Ann"], { heard: null, length: 4 }).animation, { canvas, assets, id: "a" });
	const keys = ({ scenes }: ReturnType<typeof built>) => scenes[0].compound!.elements!.filter((clip) => clip.graphic?.definitionId === "camera3d").map((clip) => clip.keyframes ?? []);
	const both = built({ held: "calm", shots: shots("handheld") }), one = built({ held: "calm", shots: shots("still") });
	expect(keys(both)).toEqual(keys(one));
	expect(keys(both)[0]).toEqual([]);
	expect(keys(both)[1].filter(({ path }) => path === "cameraRoll").length).toBeGreaterThan(3);
	expect(both.notes.filter((note) => note.includes("handheld"))).toEqual(['scenes[0]: held already moves its cameras as a hand does, so move: "handheld" of the shot at 0.0 s is left out. Use one of the two']);
	expect(one.notes.filter((note) => note.includes("handheld"))).toEqual([]);
	// Without held, or with it taken off, the shot sways as before.
	for (const more of [{}, { held: false }]) {
		const swaying = built({ ...more, shots: shots("handheld") });
		expect(keys(swaying)[0].length).toBeGreaterThan(50);
		expect(swaying.notes.filter((note) => note.includes("handheld"))).toEqual([]);
	}
	const { problems } = readAnimation({ lines, scenes: [scene({ held: { like: "wobble" } })] }, ["Ann"], { heard: null, length: 4 });
	expect(problems).toEqual(['scenes[0].held.like: "wobble" is none of calm, walk, run, jolt, none. For the movement of a video: {"video": "its file"}']);
});
