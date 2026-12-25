import { describe, expect, test } from "bun:test";
import { AnimationClip, BoxGeometry, Group, Mesh, MeshBasicMaterial, VectorKeyframeTrack } from "three";
import { TICKS_PER_SECOND } from "@/wasm";
import { animationClock, animationTimeAt, modelSourceSeconds } from "./animation-time";
import { frameKey, poseModel, prepareModel, shownAnimations } from "./render";
import { model3dState } from "./state";

describe("the time of a model's animation", () => {
	test("counts from the start of the clip's source, so a split goes on", () => {
		expect(modelSourceSeconds(2 * TICKS_PER_SECOND, 0)).toBe(2);
		expect(modelSourceSeconds(0.5 * TICKS_PER_SECOND, 1.5 * TICKS_PER_SECOND)).toBe(2);
	});

	test("plays at its speed from its start, or holds the start frame", () => {
		expect(animationClock(model3dState({}), 2)).toBe(2);
		expect(animationClock(model3dState({ modelAnimationSpeed: 0.5, modelAnimationStart: 1 }), 2)).toBe(2);
		expect(animationClock(model3dState({ modelAnimationSpeed: 0 , modelAnimationStart: 0.7 }), 2)).toBe(0.7);
		expect(animationClock(model3dState({ modelAnimation: "still", modelAnimationStart: 0.25 }), 9)).toBe(0.25);
		expect(model3dState({ modelAnimationSpeed: -2, modelAnimationStart: -1, modelAnimationLoop: "bounce" })).toMatchObject({ speed: 0, start: 0, loop: "once", animationName: "" });
	});

	test("past the end holds the last frame, starts again or plays back", () => {
		expect([0.5, 2, 3.7].map((t) => animationTimeAt(t, 2, "once"))).toEqual([0.5, 2, 2]);
		expect(animationTimeAt(4.5, 2, "loop")).toBeCloseTo(0.5);
		expect([1.5, 2.5, 3.5, 4.5].map((t) => animationTimeAt(t, 2, "pingpong"))).toEqual([1.5, 1.5, 0.5, 0.5]);
		expect(animationTimeAt(3, 0, "loop")).toBe(0);
	});
});

describe("a model's animations", () => {
	/** Two animations, each sliding its own node from x 0 to 2: `slide` in 1 s, `lift` (y) in 2 s. */
	function twoAnimations() {
		const root = new Group();
		const a = new Group();
		a.name = "a";
		a.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
		const b = new Group();
		b.name = "b";
		b.position.set(5, 0, 0);
		b.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
		root.add(a, b);
		const slide = new AnimationClip("slide", 1, [new VectorKeyframeTrack("a.position", [0, 1], [0, 0, 0, 2, 0, 0])]);
		const lift = new AnimationClip("lift", 2, [new VectorKeyframeTrack("b.position", [0, 2], [5, 0, 0, 5, 2, 0])]);
		return { root, a, b, model: prepareModel(root, [slide, lift]) };
	}
	const file = (params: Record<string, string | number> = {}) => model3dState({ modelPlacement: "file", ...params });

	test("a pose depends on its time alone, also after one past an animation's end", () => {
		const { a, model } = twoAnimations();
		poseModel(model, file(), 5);
		expect(a.position.x).toBeCloseTo(2);
		// Stepping the mixer past the end used to leave the animation there, so this drew its first frame.
		poseModel(model, file(), 0.25);
		expect(a.position.x).toBeCloseTo(0.5);
		poseModel(model, file(), 0.75);
		expect(a.position.x).toBeCloseTo(1.5);
	});

	test("held at one time it stays there, also when the parts were set by hand in between", () => {
		const { a, model } = twoAnimations(), held = { modelAnimationSpeed: 0, modelAnimationStart: 0.5 };
		for (const moved of [{}, { "part.b.positionX": 1 }, {}, { "part.a.positionY": 1 }, {}] as Record<string, number>[]) {
			poseModel(model, file({ ...held, ...moved }), 1);
			expect(a.position.x).toBeCloseTo(1);
		}
		for (const time of [5, 6, 7]) {
			poseModel(model, file(), time);
			expect(a.position.x).toBeCloseTo(2);
		}
	});

	test("one picked by name plays alone; the others hold their nodes as stored", () => {
		const { a, b, model } = twoAnimations();
		expect(shownAnimations(model, "").map((animation) => animation.name)).toEqual(["slide", "lift"]);
		poseModel(model, file(), 1);
		expect([a.position.x, b.position.y]).toEqual([2, 1]);
		poseModel(model, file({ modelAnimationName: "lift" }), 1);
		expect(a.position.x).toBe(0);
		expect(b.position.y).toBeCloseTo(1);
		poseModel(model, file({ modelAnimationName: "slide" }), 0.5);
		expect(b.position.toArray()).toEqual([5, 0, 0]);
		expect(a.position.x).toBeCloseTo(1);
		// A name the file does not have plays them all.
		expect(shownAnimations(model, "jump")).toHaveLength(2);
	});

	test("loops on each animation's own length, at its speed and from its start", () => {
		const { a, b, model } = twoAnimations();
		poseModel(model, file({ modelAnimationLoop: "loop" }), 2.5);
		expect(a.position.x).toBeCloseTo(1);
		expect(b.position.y).toBeCloseTo(0.5);
		poseModel(model, file({ modelAnimationLoop: "pingpong", modelAnimationName: "slide" }), 1.25);
		expect(a.position.x).toBeCloseTo(1.5);
		poseModel(model, file({ modelAnimationSpeed: 2, modelAnimationStart: 0.25, modelAnimationName: "slide" }), 0.25);
		expect(a.position.x).toBeCloseTo(1.5);
		poseModel(model, file({ modelAnimation: "still", modelAnimationStart: 0.5, modelAnimationName: "slide" }), 0.9);
		expect(a.position.x).toBeCloseTo(1);
	});

	test("its picture is drawn again while it moves, and not once it holds", () => {
		const { model } = twoAnimations();
		const key = (params: Record<string, string | number>, time: number) =>
			frameKey({ id: "m", model, state: file(params), width: 64, height: 64, time, pixelScale: 1 });
		// Only the 1-second animation plays: it holds from 1 s, though the other is 2 s long.
		expect(key({ modelAnimationName: "slide" }, 1)).toBe(key({ modelAnimationName: "slide" }, 1.8));
		expect(key({}, 1)).not.toBe(key({}, 1.8));
		expect(key({ modelAnimationLoop: "loop" }, 3)).not.toBe(key({ modelAnimationLoop: "loop" }, 4));
		expect(key({ modelAnimationSpeed: 0 }, 1)).toBe(key({ modelAnimationSpeed: 0 }, 2));
	});
});
