// The keyframes that keep a clip on a point of a video's picture, made of where the point was at each frame
// (pure). They are written as if the video stood still where it was when the point was picked: the clip is
// attached to the video, which carries it when the video is moved, turned or zoomed (see follow.ts).
import { getChannel, setChannel, splitAnimationsAtTime } from "@/animation";
import { getBezierPoint, getDefaultLeftHandle, getDefaultRightHandle, solveBezierProgressForTime } from "@/animation/bezier";
import { isScalarChannel } from "@/animation/interpolation";
import type { ElementAnimations, ScalarAnimationKey } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { type MediaTime, mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { placed, type Pose, within } from "./pose";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
const AXES = { x: "transform.positionX", y: "transform.positionY" } as const;

const STILL: Pose = { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 };
/** Where a place in the picture (shares of it, from its top left) is on the canvas, from the canvas's middle. `picture`: its size at scale 1. */
export function onCanvas(at: Point, pose: Pose, picture: Size): Point {
	const { x, y } = placed(pose, { ...STILL, x: (at.x - 0.5) * picture.width, y: (at.y - 0.5) * picture.height }, false);
	return { x, y };
}
/** The other way round: the place in the picture that is at a point of the canvas. */
export function inPicture(point: Point, pose: Pose, picture: Size): Point {
	const { x, y } = within(pose, { ...STILL, ...point }, false);
	return { x: x / picture.width + 0.5, y: y / picture.height + 0.5 };
}

/** Where the clip has to be at one frame: a time of the clip (ticks) and its position. `lost`: the point was not seen. */
export interface PathSample extends Point { time: number; lost: boolean }
/** A stretch of the clip (ticks from its start) where the point was not seen and the clip waits. */
export type LostStretch = { from: number; to: number };

/** A loss this short is bridged: the clip goes straight on to where the point is seen again. */
const BRIDGED = TICKS_PER_SECOND / 4;
/** Fewer frames than this between two losses are not trusted. */
const FEWEST = 3;

/** The runs of frames where the point was seen, as indexes [first, last]. */
function seenRuns(samples: readonly PathSample[]): [number, number][] {
	const runs: [number, number][] = [];
	samples.forEach(({ lost }, i) => {
		const last = runs[runs.length - 1];
		if (lost) return;
		if (last && last[1] === i - 1) last[1] = i;
		else runs.push([i, i]);
	});
	return runs;
}

/** The samples with a run too short to be trusted taken for lost, unless it is the only one. */
function trusted(samples: readonly PathSample[]): readonly PathSample[] {
	const runs = seenRuns(samples);
	const short = new Set(runs.length === 1 ? [] : runs.filter(([from, to]) => to - from + 1 < FEWEST).flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i)));
	return short.size === 0 ? samples : samples.map((sample, i) => (short.has(i) ? { ...sample, lost: true } : sample));
}

/** The stretches where the point was seen, with short losses bridged. */
function seenStretches(samples: readonly PathSample[]): [number, number][] {
	const joined: [number, number][] = [];
	for (const run of seenRuns(samples)) {
		const last = joined[joined.length - 1];
		if (last && samples[run[0]].time - samples[last[1]].time <= BRIDGED) last[1] = run[1];
		else joined.push([...run]);
	}
	return joined;
}

/** The samples of one stretch, the bridged ones on the straight line between those beside them. */
function bridged(samples: readonly PathSample[], [from, to]: [number, number]): PathSample[] {
	const path = samples.slice(from, to + 1);
	let seen = 0;
	path.forEach((sample, i) => {
		if (sample.lost) return;
		for (let j = seen + 1; j < i; j++) {
			const share = (path[j].time - path[seen].time) / (sample.time - path[seen].time);
			path[j] = { ...path[j], lost: false, x: path[seen].x + (sample.x - path[seen].x) * share, y: path[seen].y + (sample.y - path[seen].y) * share };
		}
		seen = i;
	});
	return path;
}

/** Without the last trembling of the measuring; a bend of the path stays as it is. */
const steadied = (path: readonly PathSample[]): PathSample[] => path.map((sample, i) => {
	const around = path.slice(i - 2, i + 3);
	if (i < 2 || around.length < 5) return sample;
	const through = (axis: "x" | "y") => [-3, 12, 17, 12, -3].reduce((sum, weight, j) => sum + weight * around[j][axis], 0) / 35;
	return { ...sample, x: through("x"), y: through("y") };
});

/** A smooth piece between two samples: how steep each axis leaves the first and arrives at the second, over the whole piece. */
type Piece = { from: number; to: number; x: [number, number]; y: [number, number] };

/** The curve between two samples that is nearest to those in between, where it stays `close` to them. */
function pieceThrough(path: readonly PathSample[], from: number, to: number, close: number): Piece | undefined {
	const span = path[to].time - path[from].time;
	const fit = (axis: "x" | "y"): [number, number] | undefined => {
		const [start, end] = [path[from][axis], path[to][axis]];
		const straight: [number, number] = [end - start, end - start];
		// What is left over the straight line is shared by the two ends (least squares).
		let aa = 0, ab = 0, bb = 0, ar = 0, br = 0;
		for (let i = from + 1; i < to; i++) {
			const t = (path[i].time - path[from].time) / span;
			const [a, b] = [t * (1 - t) ** 2, -(t ** 2) * (1 - t)];
			const rest = path[i][axis] - (start + (end - start) * t);
			aa += a * a; ab += a * b; bb += b * b; ar += a * rest; br += b * rest;
		}
		const even = aa * bb - ab * ab;
		// Through the only one in between it bends evenly.
		const bow = to - from === 2 ? ar / aa / 2 : 0;
		const bend: [number, number] = to - from < 3 ? [bow, -bow] : [(ar * bb - br * ab) / even, (br * aa - ar * ab) / even];
		for (let i = from + 1; i < to; i++) {
			const t = (path[i].time - path[from].time) / span;
			const value = start + (end - start) * t + t * (1 - t) ** 2 * bend[0] - t ** 2 * (1 - t) * bend[1];
			if (Math.abs(value - path[i][axis]) > close) return undefined;
		}
		return [straight[0] + bend[0], straight[1] + bend[1]];
	};
	const x = fit("x");
	const y = x && fit("y");
	return x && y && { from, to, x, y };
}

/** As few curves as stay `close` to every sample, one after the other, each as long as it can be. */
function piecesThrough(path: readonly PathSample[], close: number): Piece[] {
	const pieces: Piece[] = [];
	for (let from = 0; from < path.length - 1;) {
		let best = pieceThrough(path, from, from + 1, close)!;
		let step = 1, tooFar = path.length;
		while (best.to + 1 < tooFar) {
			const to = Math.min(best.to + step, tooFar - 1);
			const longer = pieceThrough(path, from, to, close);
			if (longer) { best = longer; step *= 2; }
			else { tooFar = to; step = Math.max(1, Math.floor((tooFar - best.to) / 2)); }
		}
		pieces.push(best);
		from = best.to;
	}
	return pieces;
}

type Keys = { x: ScalarAnimationKey[]; y: ScalarAnimationKey[] };
const ticks = (time: number) => mediaTime({ ticks: Math.round(time) });
const rounded = (value: number) => Math.round(value * 100) / 100 + 0;

/**
 * Keyframes through the samples (in order of time), as few as stay `close` to them. Where the point was lost
 * for longer the clip waits: a step from the last place it was seen at, before the first one that place already.
 */
export function pathKeys(measured: readonly PathSample[], close: number): Keys & { lost: LostStretch[] } {
	const samples = trusted(measured);
	const keys: Keys = { x: [], y: [] };
	const lost: LostStretch[] = [];
	const add = (time: number, { x, y }: Point, segmentToNext: ScalarAnimationKey["segmentToNext"]) => {
		keys.x.push({ id: generateUUID(), time: ticks(time), value: rounded(x), segmentToNext, tangentMode: "broken" });
		keys.y.push({ id: generateUUID(), time: ticks(time), value: rounded(y), segmentToNext, tangentMode: "broken" });
	};
	const stretches = seenStretches(samples);
	if (stretches.length === 0) return { ...keys, lost };
	const [first, last] = [samples[0], samples[samples.length - 1]];
	for (const [index, stretch] of stretches.entries()) {
		const path = steadied(bridged(samples, stretch));
		if (index === 0 && path[0].time - first.time > BRIDGED) {
			add(first.time, path[0], "step");
			lost.push({ from: first.time, to: path[0].time });
		}
		add(path[0].time, path[0], "linear");
		for (const { from, to, x, y } of piecesThrough(path, close)) {
			const third = ticks((path[to].time - path[from].time) / 3);
			add(path[to].time, path[to], "linear");
			for (const [axis, [leaves, arrives]] of [["x", x], ["y", y]] as const) {
				const [before, after] = keys[axis].slice(-2);
				Object.assign(before, { segmentToNext: "bezier", rightHandle: { dt: third, dv: leaves / 3 } });
				after.leftHandle = { dt: ticks(-third), dv: -arrives / 3 };
			}
		}
		const end = path[path.length - 1];
		const next = stretches[index + 1] ? samples[stretches[index + 1][0]].time : last.time;
		if (next - end.time <= (stretches[index + 1] ? 0 : BRIDGED)) continue;
		for (const axis of [keys.x, keys.y]) axis[axis.length - 1].segmentToNext = "step";
		if (!stretches[index + 1]) add(last.time, end, "linear");
		lost.push({ from: end.time, to: next });
	}
	return { ...keys, lost };
}

/**
 * The clip's keyframes with these in the place of those of its position (or of `paths`). `after` (ticks of the
 * clip): the ones up to there stay, and so do those from `until` on.
 */
export function withPath({ animations, keys, paths = AXES, after, until }: { animations: ElementAnimations | undefined; keys: Keys; paths?: { readonly x: string; readonly y?: string }; after?: number; until?: number }): ElementAnimations | undefined {
	let next = animations;
	for (const axis of ["x", "y"] as const) {
		const propertyPath = paths[axis];
		if (propertyPath === undefined) continue;
		const channel = getChannel({ animations, propertyPath });
		const old = channel && isScalarChannel(channel) ? channel.keys : [];
		const side = (time: number, which: "leftAnimations" | "rightAnimations"): ScalarAnimationKey[] => {
			const only = setChannel({ animations: undefined, propertyPath, channel });
			const part = getChannel({ animations: splitAnimationsAtTime({ animations: only, splitTime: time as MediaTime })[which], propertyPath });
			if (!part || !isScalarChannel(part)) return [];
			return which === "leftAnimations" ? part.keys.filter((key) => key.time <= time) : part.keys.map((key) => ({ ...key, time: ticks(key.time + time) })).filter((key) => key.time >= time);
		};
		const added = after === undefined ? keys[axis] : keys[axis].filter(({ time }) => time > after);
		const before = after !== undefined && old.length > 0 ? side(after, "leftAnimations") : [];
		// Not seen again right after what stays: the clip waits from there on, where it was.
		const [first, second] = added;
		const waits = before.length > 0 && first?.segmentToNext === "step" && second?.value === first.value && second.time > first.time;
		const joined = before.map((key, i) => (i === before.length - 1 ? { ...key, rightHandle: undefined, segmentToNext: waits ? "step" as const : "linear" as const } : key));
		const past = until !== undefined && old.some(({ time }) => time > until) ? side(until, "rightAnimations") : [];
		const { rule: _, follow: __, ...rest } = channel && isScalarChannel(channel) ? channel : { keys: [] };
		next = setChannel({ animations: next, propertyPath, channel: { ...rest, keys: [...joined, ...(waits ? added.slice(1) : added), ...past] } });
	}
	return next;
}

type Pair = [ScalarAnimationKey, ScalarAnimationKey];
/** Two keyframes with the handles that make what is between them, also where that is a straight line. */
function withHandles(leftKey: ScalarAnimationKey, rightKey: ScalarAnimationKey): Pair {
	const isStraight = leftKey.segmentToNext === "linear";
	const own = (handle: { dt: number; dv: number } | undefined, straight: { dt: number; dv: number }) => { const { dt, dv } = (!isStraight && handle) || straight; return { dt: ticks(dt), dv }; };
	return [
		{ ...leftKey, segmentToNext: "bezier", rightHandle: own(leftKey.rightHandle, getDefaultRightHandle({ leftKey, rightKey })) },
		{ ...rightKey, leftHandle: own(rightKey.leftHandle, getDefaultLeftHandle({ leftKey, rightKey })) },
	];
}
/** A smooth piece between two keyframes with handles, cut at a moment in between: the curve stays as it is. */
function cutAt(left: ScalarAnimationKey, right: ScalarAnimationKey, time: number): [ScalarAnimationKey, ...Pair] {
	const p = solveBezierProgressForTime({ time, leftKey: left, rightKey: right });
	const [out, back] = [left.rightHandle!, right.leftHandle!];
	const part = (p0: number, p1: number, p2: number, p3: number) => {
		const between = (one: number, other: number) => one + (other - one) * p;
		const [a, b, c] = [between(p0, p1), between(p1, p2), between(p2, p3)];
		const [d, e] = [between(a, b), between(b, c)];
		return { leaves: a - p0, arrives: d - between(d, e), middle: between(d, e), goesOn: e - between(d, e), ends: c - p3 };
	};
	const [times, values] = [part(left.time, left.time + out.dt, right.time + back.dt, right.time), part(left.value, left.value + out.dv, right.value + back.dv, right.value)];
	const handle = (which: "leaves" | "arrives" | "goesOn" | "ends") => ({ dt: ticks(times[which]), dv: values[which] });
	return [
		{ ...left, rightHandle: handle("leaves") },
		{ id: generateUUID(), time: ticks(time), value: values.middle, segmentToNext: "bezier", tangentMode: "broken", leftHandle: handle("arrives"), rightHandle: handle("goesOn") },
		{ ...right, leftHandle: handle("ends") },
	];
}

/** How near, in canvas pixels, a way that was moved comes to where it should be between two keyframes. */
const NEAR = 0.3;
/** Two keyframes are never closer than this because of it (ticks). */
const SHORTEST = TICKS_PER_SECOND / 15;

/**
 * The keyframes of the position with the way between them moved by what `by` says for each moment (ticks of the clip).
 * It bends at the moments `at`; where the curves would not come near it, there are more keyframes after this.
 */
export function movedAlong(animations: ElementAnimations | undefined, by: (time: number) => Point, at: readonly number[]): ElementAnimations | undefined {
	/** How fast it goes at a moment, looking to the side of `reach` (ticks). */
	const speed = (time: number, reach: number): Point => { const [now, then] = [by(time), by(time + reach)]; return { x: (then.x - now.x) / reach, y: (then.y - now.y) / reach }; };
	const reach = (from: number, to: number) => (to - from) / 1000;
	const moments = new Set<number>();
	const bendBetween = (from: number, to: number): void => {
		const span = to - from;
		const [first, last, leaves, arrives] = [by(from), by(to), speed(from, reach(from, to)), speed(to, reach(to, from))];
		const isNear = [0.25, 0.5, 0.75].every((p) => {
			const is = by(from + span * p);
			const off = (axis: "x" | "y") => getBezierPoint({ progress: p, p0: first[axis], p1: first[axis] + (leaves[axis] * span) / 3, p2: last[axis] - (arrives[axis] * span) / 3, p3: last[axis] }) - is[axis];
			return Math.hypot(off("x"), off("y")) <= NEAR;
		});
		if (isNear || span < 2 * SHORTEST) return;
		const middle = Math.round(from + span / 2);
		moments.add(middle);
		bendBetween(from, middle);
		bendBetween(middle, to);
	};
	const channels = (["x", "y"] as const).map((axis) => { const channel = getChannel({ animations, propertyPath: AXES[axis] }); return channel && isScalarChannel(channel) ? channel : undefined; });
	const steps = new Set<number>();
	for (const channel of channels) for (const { time, segmentToNext } of channel?.keys ?? []) { moments.add(time); if (segmentToNext === "step") steps.add(time); }
	const ends = [...moments].sort((one, other) => one - other);
	for (const time of at) if (time > ends[0] && time < ends[ends.length - 1]) moments.add(time);
	const bends = [...moments].sort((one, other) => one - other);
	for (const [i, to] of bends.entries()) if (i > 0 && !steps.has(ends.findLast((time) => time < to)!)) bendBetween(bends[i - 1], to);
	const all = [...moments].sort((one, other) => one - other);

	let next = animations;
	for (const [i, axis] of (["x", "y"] as const).entries()) {
		const channel = channels[i];
		if (!channel) continue;
		const keys: ScalarAnimationKey[] = [];
		for (const key of channel.keys) {
			const before = keys.pop();
			if (!before) { keys.push(key); continue; }
			if (before.segmentToNext === "step" || before.time >= key.time) { keys.push(before, key); continue; }
			let [left, right] = withHandles(before, key);
			for (const time of all) {
				if (time <= before.time || time >= key.time) continue;
				const [done, ...rest] = cutAt(left, right, time);
				keys.push(done);
				[left, right] = rest;
			}
			keys.push(left, right);
		}
		const moved = keys.map((key, n): ScalarAnimationKey => {
			/** A handle goes by as fast as what moves it does on its side; beside a step nothing shows it. */
			const bent = (handle: ScalarAnimationKey["leftHandle"], beside: ScalarAnimationKey | undefined, isStep: boolean) =>
				handle && beside && !isStep && beside.time !== key.time ? { ...handle, dv: handle.dv + speed(key.time, reach(key.time, beside.time))[axis] * handle.dt } : handle;
			const [back, out] = [bent(key.leftHandle, keys[n - 1], keys[n - 1]?.segmentToNext === "step"), bent(key.rightHandle, keys[n + 1], key.segmentToNext === "step")];
			return { ...key, value: key.value + by(key.time)[axis], ...(back && { leftHandle: back }), ...(out && { rightHandle: out }) };
		});
		next = setChannel({ animations: next, propertyPath: AXES[axis], channel: { ...channel, keys: moved } });
	}
	return next;
}

/** The stretches where a clip on a point waits because the point was not seen; none for a clip that is not on one. */
export function lostStretches({ attachedTo, animations, duration }: Pick<TimelineElement, "attachedTo" | "animations" | "duration">): LostStretch[] {
	if (!attachedTo?.offset) return [];
	const channel = getChannel({ animations, propertyPath: AXES.x });
	if (!channel || !isScalarChannel(channel)) return [];
	return channel.keys.flatMap(({ time, segmentToNext }, i) => {
		const next = channel.keys[i + 1];
		const [from, to] = [Math.max(0, time), Math.min(duration, next?.time ?? 0)];
		return segmentToNext === "step" && next && to > from ? [{ from, to }] : [];
	});
}
