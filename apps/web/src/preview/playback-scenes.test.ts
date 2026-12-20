import { expect, test } from "bun:test";
import { CompoundNode } from "@/services/renderer/nodes/compound-node";
import { Model3dNode } from "@/services/renderer/nodes/model3d-node";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { Space3dNode, SpaceModelNode } from "@/services/renderer/nodes/space3d-node";
import { type SceneStart, startingScenes } from "@/services/renderer/resolve";
import { TICKS_PER_SECOND } from "@/wasm";
import { createPlaybackScenes } from "./playback-scenes";

const t = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
const look = { transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 }, opacity: 1, trimEnd: 0 };
const model = (start: number, end: number) => new SpaceModelNode({ ...look, mediaId: "robot", file: new File([], "robot.glb"), params: {}, timeOffset: t(start), duration: t(end - start), trimStart: 0 } as unknown as ConstructorParameters<typeof SpaceModelNode>[0]);
/** A model on its own, as a clip of the timeline or of a compound. */
const alone = (start: number, end: number, mediaId = "robot", params = {}) => new Model3dNode({ ...look, mediaId, file: new File([], "robot.glb"), params, timeOffset: t(start), duration: t(end - start), trimStart: 0 } as unknown as ConstructorParameters<typeof Model3dNode>[0]);
const scene = (...models: SpaceModelNode[]) => models.reduce((node, each) => node.add(each), new Space3dNode());
/** A 3D scene on the timeline from `start` to `end`, from `from` of its own time on. */
const clip = (space: Space3dNode, start: number, end: number, from = 0) => new CompoundNode({ ...look, content: new RootNode({ duration: t(60) }).add(space) as RootNode, timeOffset: t(start), duration: t(end - start), trimStart: t(from) });
const tree = (...clips: CompoundNode[]) => clips.reduce((root, node) => root.add(node), new RootNode({ duration: t(60) }));
const seconds = ({ at, local }: SceneStart) => [at / t(1), local / t(1)];
const later = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a 3D scene starts with its clip, and again where a model joins it", () => {
	const town = scene(model(0, 20), model(0, 20), model(5, 8));
	expect(startingScenes(tree(clip(town, 10, 30)), t(7), t(30)).map(seconds)).toEqual([[10, 0], [15, 5]]);
	// From 3 s of its own time on: the models that were there by then are there at once.
	expect(startingScenes(tree(clip(town, 10, 30, 3)), t(7), t(30)).map(seconds)).toEqual([[10, 3], [12, 5]]);
	// Cut off before a model joins, or already gone when it starts.
	expect(startingScenes(tree(clip(town, 10, 14)), t(7), t(30)).map(seconds)).toEqual([[10, 0]]);
	expect(startingScenes(tree(clip(scene(model(0, 2)), 10, 14, 3)), t(7), t(30))).toEqual([]);
	// On screen already, or too far away.
	expect(startingScenes(tree(clip(town, 10, 30)), t(10), t(14))).toEqual([]);
	// Open on its own.
	expect(startingScenes(new RootNode({ duration: t(60) }).add(town), t(1), t(6)).map(seconds)).toEqual([[5, 5]]);
});

test("a model on its own starts with its clip, also in a compound", () => {
	const root = () => new RootNode({ duration: t(60) }).add(alone(2, 6)).add(alone(6, 9, "car")).add(alone(40, 45));
	expect(startingScenes(root(), t(1), t(11)).map(seconds)).toEqual([[2, 2], [6, 6]]);
	// On screen already.
	expect(startingScenes(root(), t(2), t(4))).toEqual([]);
	// The same in a tree built anew.
	expect(startingScenes(root(), t(1), t(11)).map(({ key }) => key)).toEqual(startingScenes(root(), t(1), t(11)).map(({ key }) => key));
	const compound = new CompoundNode({ ...look, content: new RootNode({ duration: t(60) }).add(alone(1, 3)).add(alone(5, 8)) as RootNode, timeOffset: t(10), duration: t(6), trimStart: t(2) });
	// Cut into its first model: that shows at once, a second into it.
	expect(startingScenes(tree(compound), t(7), t(30)).map(seconds)).toEqual([[10, 2], [13, 5]]);
});

/** Scenes that take `steps` steps of 5 ms each (the last but one a wait), and what was done when. */
function fake(steps = 3, fails = false) {
	let clock = 0;
	const log: string[] = [];
	const signals: AbortSignal[] = [];
	const scenes = createPlaybackScenes(async (start, signal) => {
		signals.push(signal);
		log.push(`read ${start.at / t(1)}`);
		if (fails) throw new Error("no file");
		return (function* () {
			for (let i = 1; i < steps; i++) { log.push(`step ${i}`); clock += 5; yield i === steps - 1; }
			log.push("draw");
		})();
	}, () => clock);
	const play = async (root: RootNode, from: number, to: number, rate = 1) => {
		for (let time = from; time <= to + 1e-6; time += 0.1) { scenes.drawn({ tree: root, time: t(time), rate }); log.push("|"); await later(); }
	};
	/** What was done, frame by frame, since the last look; frames without anything are left out. */
	const did = () => log.splice(0).join(" ").split("|").map((frame) => frame.trim()).filter(Boolean);
	return { did, signals, scenes, play };
}

test("the next scene is got ready ten seconds before it, a little in each frame, and once", async () => {
	const { did, play, scenes } = fake(6);
	const root = tree(clip(scene(model(0, 5)), 12, 14), clip(scene(model(0, 5), model(0, 5)), 14, 16));
	await play(root, 0, 1.4);
	expect(did()).toEqual([]);
	await play(root, 2, 3.4);
	// 12 ms of a frame at most begins steps, and a wait ends it.
	expect(did()).toEqual(["read 12", "step 1 step 2 step 3", "step 4 step 5", "draw"]);
	await play(root, 4, 6);
	expect(did()).toEqual(["read 14", "step 1 step 2 step 3", "step 4 step 5", "draw"]);
	// Played again, it is ready.
	scenes.stop();
	await play(root, 4, 6);
	expect(did()).toEqual([]);
});

test("what is not ready when its scene starts, or when playback stops, is left to the scene's own frame", async () => {
	const { did, signals, play, scenes } = fake(1000);
	const root = tree(clip(scene(model(0, 5)), 6, 10));
	await play(root, 5, 6.5);
	expect(signals[0].aborted).toBe(true);
	expect(did().length).toBeGreaterThan(5);
	await play(root, 6.6, 7);
	expect(did()).toEqual([]);
	await play(root, 5, 5.3);
	scenes.stop();
	expect(signals[1].aborted).toBe(true);
	did();
	// Backwards it is drawn from its end: nothing is got ready.
	await play(root, 4, 5, -1);
	expect(did()).toEqual([]);
});

test("models on their own that follow each other are got ready one after the other", async () => {
	const { did, play } = fake(4);
	const root = new RootNode({ duration: t(60) }).add(alone(0, 3)).add(alone(3, 6, "car")).add(alone(6, 9, "tree"));
	await play(root, 0, 1);
	expect(did()).toEqual(["read 3", "step 1 step 2 step 3", "draw", "read 6", "step 1 step 2 step 3", "draw"]);
});

test("a model whose look changed is got ready again, one that stayed as it was is not", async () => {
	const { did, play } = fake(4);
	const root = (params: object) => new RootNode({ duration: t(60) }).add(alone(4, 8, "robot", params));
	await play(root({}), 0, 0.4);
	expect(did()).toHaveLength(3);
	await play(root({}), 0.5, 0.9);
	expect(did()).toEqual([]);
	await play(root({ modelShading: "toon" }), 1, 1.4);
	expect(did()).toEqual(["read 4", "step 1 step 2 step 3", "draw"]);
	// Two clips of one file that start together, each with its own look.
	await play(new RootNode({ duration: t(60) }).add(alone(5, 8)).add(alone(5, 8, "robot", { modelShading: "toon" })), 2, 3);
	expect(did().filter((step) => step.startsWith("read"))).toEqual(["read 5", "read 5"]);
});

test("a tree built anew in the meantime goes on where it was", async () => {
	const { did, play } = fake(9);
	const root = () => tree(clip(scene(model(0, 5)), 6, 10));
	for (const from of [1, 1.1, 1.2, 1.3, 1.4, 1.5]) await play(root(), from, from);
	expect(did()).toEqual(["read 6", "step 1 step 2 step 3", "step 4 step 5 step 6", "step 7 step 8", "draw"]);
	// Something else in it: gone through again.
	await play(tree(clip(scene(model(0, 5), model(0, 5)), 6, 10)), 1.6, 1.7);
	expect(did()).toEqual(["read 6", "step 1 step 2 step 3"]);
});

test("a scene whose file cannot be read is asked for once", async () => {
	const { did, play } = fake(3, true);
	const root = tree(clip(scene(model(0, 5)), 6, 10));
	await play(root, 3, 5);
	expect(did()).toEqual(["read 6"]);
});
