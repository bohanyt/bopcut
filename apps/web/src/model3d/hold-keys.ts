// A hold (see hold) turned into ordinary values and keyframes of its arm: the turns that put the hand on the
// part on every frame, as the rotation channels of the upper arm and the forearm. The hand holds nothing then.
import { Euler, MathUtils, Quaternion } from "three";
import { curveKeys } from "@/animation/rule-keys";
import type { ElementAnimations, ScalarAnimationChannel } from "@/animation/types";
import { getChannelEntriesFromData } from "@/animation/channel-data";
import type { ParamValues } from "@/params";
import type { ImageElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { modelSourceSeconds } from "./animation-time";
import { holdParamKey, parseHoldKey } from "./hold";
import { armParts } from "./hold-solver";
import { modelParamsAt } from "./params-at-time";
import { parsePartKey, partParamKey } from "./parts";
import { poseModel, type PreparedModel } from "./render";
import { model3dState } from "./state";

/** Degrees a joint may be off: a hand at the end of an arm of a metre stays within about a millimetre. */
const CLOSE = 0.05;
/** Ticks between the moments looked at. */
const LOOK = TICKS_PER_SECOND / 60;
const CHANNELS = ["rotationX", "rotationY", "rotationZ"] as const;

/** The same turn in other angles (degrees, in the order XYZ), as near as it gets to `near`: so the angles never jump. */
function nearest(angles: readonly number[], near: readonly number[]): number[] {
	const [x, y, z] = angles;
	const round = (candidate: readonly number[]) => candidate.map((angle, axis) => angle + 360 * Math.round((near[axis] - angle) / 360));
	const off = (candidate: readonly number[]) => candidate.reduce((sum, angle, axis) => sum + (angle - near[axis]) ** 2, 0);
	const [one, other] = [round([x, y, z]), round([x + 180, 180 - y, z + 180])];
	return off(other) < off(one) ? other : one;
}

/** The clip's settings without the hold of `hand`, its arm keyed to play the same from the clip's start to its end; null when that hand holds nothing it can hold. */
export function holdAsKeys({ model, element, hand }: { model: PreparedModel; element: Pick<ImageElement, "params" | "animations" | "duration" | "trimStart">; hand: string }): { params: ParamValues; animations: ElementAnimations } | null {
	const { params, animations, duration, trimStart } = element;
	const named = (channel: "object" | "forearm" | "upperArm") => {
		const value = params[holdParamKey(hand, channel)];
		return typeof value === "string" ? value : "";
	};
	const arm = named("object") ? armParts(model, { hand, forearm: named("forearm"), upperArm: named("upperArm") }) : null;
	if (!arm) return null;
	const joints = [arm.upperArm, arm.forearm].map((name) => ({ name, node: model.parts.get(name)!.node }));

	/** Both joints' angles at a moment of the clip, the first three those of the upper arm. */
	const anglesAt = (localTime: number, near: readonly number[]): number[] => {
		const state = model3dState(modelParamsAt({ params, animations, localTime }));
		const seconds = modelSourceSeconds(localTime, trimStart);
		poseModel(model, { ...state, holds: undefined }, seconds);
		const posed = joints.map(({ node }) => node.quaternion.clone());
		poseModel(model, state, seconds);
		return joints.flatMap(({ name, node }, joint) => {
			// What the hold adds, after the turn the part has already.
			const turn = new Quaternion().setFromEuler(new Euler(...(state.parts.get(name)?.rotation ?? [0, 0, 0])))
				.multiply(posed[joint].invert()).multiply(node.quaternion);
			const { x, y, z } = new Euler().setFromQuaternion(turn.normalize(), "XYZ");
			return nearest([x, y, z].map(MathUtils.radToDeg), near.slice(joint * 3, joint * 3 + 3));
		});
	};
	const own = modelParamsAt({ params, animations, localTime: 0 });
	const start = joints.flatMap(({ name }) => CHANNELS.map((channel) => Number(own[partParamKey(name, channel)] ?? 0)));

	const moving = Object.entries(animations ?? {}).filter(([path]) => parsePartKey(path) || parseHoldKey(path));
	const still = moving.length === 0 && (!model.mixer || params.modelAnimation === "still");
	const looks: number[][] = [];
	for (let index = 0; index === 0 || (!still && (index - 1) * LOOK < duration); index++) looks.push(anglesAt(Math.min(duration, index * LOOK), looks[index - 1] ?? start));
	const seen = new Map<number, number[]>();
	const at = (time: number) => {
		const index = Math.min(looks.length - 1, Math.round(time / LOOK));
		if (index * LOOK === time) return looks[index];
		let angles = seen.get(time);
		if (!angles) seen.set(time, angles = anglesAt(time, looks[index]));
		return angles;
	};
	// A key wherever the parts or the hold have one: what the arm follows can change its course there.
	const times = moving.flatMap(([, data]) => getChannelEntriesFromData({ data }).flatMap(([, { keys }]) => keys.map(({ time }) => time as number)));
	const stops = [0, ...[...new Set(times)].filter((time) => time > 0 && time < duration).sort((one, other) => one - other), Math.max(1, duration)];

	const nextParams: ParamValues = { [holdParamKey(hand, "object")]: "" };
	const next: ElementAnimations = Object.fromEntries(Object.entries(animations ?? {}).filter(([path]) => parseHoldKey(path)?.hand !== hand));
	joints.forEach(({ name }, joint) => CHANNELS.forEach((channel, axis) => {
		const path = partParamKey(name, channel);
		const slot = joint * 3 + axis;
		const values = looks.map((angles) => angles[slot]);
		delete next[path];
		nextParams[path] = Math.round(values[0] * 1000) / 1000;
		if (Math.max(...values) - Math.min(...values) < CLOSE) return;
		const keys = curveKeys({ valueAt: (time) => at(time)[slot], stops, close: CLOSE }).map((key) => ({ ...key, id: generateUUID() }));
		next[path] = { keys } satisfies ScalarAnimationChannel;
	}));
	return { params: nextParams, animations: next };
}
