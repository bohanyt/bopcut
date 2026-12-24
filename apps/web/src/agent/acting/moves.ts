// Moves of one's own: a pose or a few poses in time under a name, written as angles or taken from a character on the
// timeline that somebody posed by hand. From then on they are asked for as any gesture is. And how a gesture is done:
// how strongly, how fast, with which arm.
import type { Clip } from "./kept";
import { type Body, JOINT_KEYS, type Joint, type Pose } from "./body";
import { numbers } from "./check";
import type { Gesture } from "./gestures";
import type { Side } from "./rig";

type Angles = readonly [number, number, number];
/** Poses in time, by the names the joints have on a clip (`ArmR`): `at` in seconds. */
export type MoveKey = { at: number } & Record<string, number | Angles>;
/** `stays`: until something else is asked of these joints; `repeat`: again and again until its end. */
export type Move = { keys: MoveKey[]; stays?: boolean; repeat?: boolean };
/** Where a move is taken from: a character on the timeline, by the seconds of the timeline. */
export type MoveFrom = { projectId?: string; who: string; at: number; to?: number };

const NAMES = Object.fromEntries(Object.entries(JOINT_KEYS).map(([joint, name]) => [name, joint])) as Record<string, Joint>;
export const MOVE_JOINTS = Object.keys(NAMES);
const MOVE_NAME = /^[a-z][a-z0-9-]{0,31}$/, LONGEST = 20, MOST_KEYS = 400;
const isRaw = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function poseProblems(raw: Record<string, unknown>, label: string): string[] {
	const joints = Object.entries(raw).filter(([key]) => key !== "at");
	if (!joints.length) return [`${label}: at least one joint, such as "ArmR": [-90, 0, 0]. Joints: ${MOVE_JOINTS.join(", ")}`];
	return joints.flatMap(([joint, angles]) => (!(joint in NAMES) ? [`${label} has no joint ${joint}. Joints: ${MOVE_JOINTS.join(", ")}`]
		: Array.isArray(angles) && angles.length === 3 && angles.every((angle) => isNumber(angle) && Math.abs(angle) <= 180) ? [] : [`${label}.${joint}: three angles in degrees, [x, y, z], each -180 to 180; x below 0 brings an arm or a leg forward`]));
}

/** What `moves` of make_animation says. `wanted`: those that are taken from a timeline. */
export function readMoves(input: unknown, taken: readonly string[]): { moves: Record<string, Move>; wanted: Record<string, MoveFrom & Pick<Move, "stays" | "repeat">>; problems: string[] } {
	const moves: Record<string, Move> = {}, wanted: Record<string, MoveFrom & Pick<Move, "stays" | "repeat">> = {}, problems: string[] = [];
	if (input === undefined) return { moves, wanted, problems };
	if (!Array.isArray(input)) return { moves, wanted, problems: ["moves: a list of {name, pose} or {name, keys} or {name, from: {who, at, to?}}"] };
	input.forEach((raw: unknown, i) => {
		const label = `moves[${i}]`, before = problems.length;
		if (!isRaw(raw)) { problems.push(`${label}: an object {name, and pose, keys or from}`); return; }
		const { name, pose, keys, from, stays, repeat, ...rest } = raw;
		for (const key of Object.keys(rest)) problems.push(`${label} has no ${key}: it takes name, pose, keys, from, stays, repeat`);
		if (typeof name !== "string" || !MOVE_NAME.test(name)) problems.push(`${label}.name: small letters, digits and -, such as proud`);
		else if (taken.includes(name)) problems.push(`${label}.name: ${name} is there already as a gesture. Take another name`);
		else if (name in moves || name in wanted) problems.push(`${label}.name: ${name} is in moves twice`);
		for (const [key, value] of [["stays", stays], ["repeat", repeat]] as const) if (value !== undefined && typeof value !== "boolean") problems.push(`${label}.${key}: true or false`);
		if ([pose, keys, from].filter((each) => each !== undefined).length !== 1) { problems.push(`${label}: one of pose {ArmR: [x, y, z], …}, keys [{at: 0, ArmR: …}, …] or from {who, at, to?}`); return; }
		const how = { ...(typeof stays === "boolean" && { stays }), ...(repeat === true && { repeat }) };
		if (pose !== undefined) {
			if (!isRaw(pose)) problems.push(`${label}.pose: joints with their angles, {"ArmR": [-90, 0, 0]}`); else problems.push(...poseProblems(pose, `${label}.pose`));
			if (problems.length === before) moves[name as string] = { keys: [{ ...(pose as Record<string, Angles>), at: 0 }], stays: true, ...how };
		} else if (keys !== undefined) {
			if (!Array.isArray(keys) || !keys.length || keys.length > MOST_KEYS) { problems.push(`${label}.keys: 1 to ${MOST_KEYS} of {at: seconds from its start, and joints}`); return; }
			keys.forEach((key: unknown, k) => {
				const where = `${label}.keys[${k}]`;
				if (!isRaw(key)) { problems.push(`${where}: an object {at, and joints}`); return; }
				if (!isNumber(key.at) || key.at < 0 || key.at > LONGEST) problems.push(`${where}.at: seconds from its start, 0 to ${LONGEST}`);
				problems.push(...poseProblems(key, where));
			});
			if (problems.length === before) moves[name as string] = { keys: [...(keys as MoveKey[])].sort((a, b) => a.at - b.at), ...how };
		} else {
			const { projectId, who, at, to, ...other } = isRaw(from) ? from : ({} as Record<string, unknown>);
			for (const key of Object.keys(other)) problems.push(`${label}.from has no ${key}: it takes who, at, to, projectId`);
			if (typeof who !== "string" || !who || !isNumber(at) || at < 0) problems.push(`${label}.from: {who: the name of a character's clip, at: seconds on the timeline, to?: for a movement}`);
			else if (to !== undefined && !(isNumber(to) && to > at && to - at <= LONGEST)) problems.push(`${label}.from.to: after at, at most ${LONGEST} s`);
			else if (projectId !== undefined && typeof projectId !== "string") problems.push(`${label}.from.projectId: from list_projects`);
			if (problems.length === before) wanted[name as string] = { who: who as string, at: at as number, ...(isNumber(to) && { to }), ...(typeof projectId === "string" && { projectId }), ...how };
		}
	});
	return { moves, wanted, problems };
}

/** The pose of a character's clip at `at`, or its movement until `to`: seconds of the scene it is in. */
export function moveOf(clip: Clip, at: number, to?: number): MoveKey[] {
	const value = numbers(clip), read = MOVE_JOINTS.map((joint) => [joint, (["X", "Y", "Z"] as const).map((axis) => value(`part.${joint}.rotation${axis}`))] as const);
	const steps = to === undefined ? 0 : Math.max(1, Math.round((to - at) / 0.1));
	const all = Array.from({ length: steps + 1 }, (_, i) => { const time = steps ? at + ((to! - at) * i) / steps : at; return read.map(([joint, axes]) => [joint, axes.map((axis) => Math.round(axis(time) * 10) / 10)] as const); });
	// A joint that is at rest all along is left to whatever else moves it.
	const used = MOVE_JOINTS.filter((_, j) => all.some((pose) => pose[j][1].some((angle) => Math.abs(angle) > 1)));
	return all.map((pose, i): MoveKey => ({ ...Object.fromEntries(pose.filter(([joint]) => used.includes(joint))), at: steps ? Math.round(((to! - at) * i * 100) / steps) / 100 : 0 }) as MoveKey);
}

/** A move as a gesture. */
export function gestureOfMove({ keys, stays = false, repeat = false }: Move): Gesture & { arms: Side[] } {
	const poses = keys.map(({ at, ...joints }) => ({ at, pose: Object.fromEntries(Object.entries(joints).map(([joint, angles]) => [NAMES[joint], angles])) as Pose })), last = poses[poses.length - 1].at;
	const arms = (["R", "L"] as const).filter((side) => keys.some((key) => `Arm${side}` in key || `Forearm${side}` in key));
	return {
		what: "a move of your own", hands: arms.length > 0, arms, length: stays && !last ? 0.6 : last + 0.4, ...(stays && { stays }),
		act: (body, from, to) => {
			for (let start = from; start === from || (repeat && last > 0.2 && start + last <= to + 0.05); start += Math.max(last, 0.2)) for (const { at, pose } of poses) {
				// Cut short: it stops where it is, and goes back.
				if (!stays && start + at > to + 1e-6) break;
				body.pose(start + at, pose);
			}
			if (stays) body.settle(from + last, Object.assign({}, ...poses.map(({ pose }) => pose)) as Pose); else body.back(to);
		},
	};
}

export type Manner = { /** 1: as it is. */ strength?: number; speed?: number; side?: "left" | "right" };
/** What a gesture asks of a body. */
export type Mover = Pick<Body, "pose" | "settle" | "back" | "hop">;
const other = (joint: Joint) => (/[RL]$/.test(joint) ? (`${joint.slice(0, -1)}${joint.endsWith("R") ? "L" : "R"}` as Joint) : joint);

/** The body for one gesture that starts at `from`: it takes what the gesture asks for in this manner, and gives back only the joints it used. */
export function inManner(body: Body, from: number, { strength = 1, speed = 1, side = "right" }: Manner): Mover & { /** Back to how the joints it used were before. */ undo: (time: number) => void } {
	const used = new Set<Joint>(), before: Partial<Record<Joint, Angles>> = {}, flips = side === "left", when = (time: number) => from + (time - from) / speed;
	const made = (pose: Pose): Pose => Object.fromEntries((Object.entries(pose) as [Joint, Angles][]).map(([asked, angles]) => {
		const joint = flips ? other(asked) : asked, [x, y, z] = flips ? [angles[0], -angles[1], -angles[2]] : angles, rest = body.restOf(joint);
		used.add(joint);
		before[joint] ??= rest;
		// Arms that go much further than asked end up behind the head, so the body does most of it.
		const by = strength > 1 && /^(arm|fore)/.test(joint) ? 1 + (strength - 1) * 0.3 : strength;
		return [joint, by === 1 ? [x, y, z] : [x, y, z].map((angle, i) => rest[i] + (angle - rest[i]) * by)];
	}));
	return {
		undo: (time) => body.settle(time, before),
		pose: (time, pose) => body.pose(when(time), made(pose)), settle: (time, pose) => body.settle(when(time), made(pose)),
		back: (time, ...joints) => { const mine = joints.length ? joints.map((joint) => (flips ? other(joint) : joint)) : [...used]; if (mine.length) body.back(when(time), ...mine); },
		hop: (at, height, length) => body.hop(when(at), height * strength, length / Math.sqrt(speed)),
	};
}
