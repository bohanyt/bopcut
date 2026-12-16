// What an agent reads about a multicam clip (#1816), in few tokens: its angles and sounds by name, the angle
// that shows from each time on, and where an angle has no picture (pure).
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { angleOf, angleTracks } from "@/multicam/angles";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { TICKS_PER_SECOND } from "@/wasm";
import { orderedTracks, type SceneInstance, toRootInterval } from "./scene-graph";

type Interval = [from: number, to: number];
const sec = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

/** The intervals in order of time, those that touch or overlap as one. */
export function joined(intervals: readonly Interval[]): Interval[] {
	const out: Interval[] = [];
	for (const [from, to] of intervals.toSorted((a, b) => a[0] - b[0])) {
		const last = out.at(-1);
		if (last && from <= last[1]) last[1] = Math.max(last[1], to);
		else out.push([from, to]);
	}
	return out;
}

const without = ([from, to]: Interval, covered: readonly Interval[]): Interval[] => {
	const left: Interval[] = [];
	let at = from;
	for (const [start, end] of joined(covered)) {
		if (start > at) left.push([at, Math.min(start, to)]);
		at = Math.max(at, end);
	}
	if (at < to) left.push([at, to]);
	return left;
};

export type MulticamFacts = {
	/** Angle 1 is the first. */
	angles: string[];
	/** What is heard, under every piece. */
	sound: string[];
	/** `[time, angle]` in seconds of the root timeline: the angle shows from there until the next entry. */
	cuts?: [number, number][];
	/** Where an angle (by number) was not recorded while the clip plays. */
	noPicture?: Record<string, [number, number][]>;
};

/** The pieces of a clip (`instances` of its scene) by the track of `root` they are on, and last those inside other compound clips. Two tracks can show two angles at the same time. */
export function rowsOf(root: TScene, instances: readonly SceneInstance[]): SceneInstance[][] {
	const trackOf = new Map(orderedTracks(root.tracks).flatMap(({ id, elements }) => elements.map((element) => [element.id, id] as const)));
	const rows = new Map<string | undefined, SceneInstance[]>();
	for (const instance of instances) {
		const key = instance.chain.length > 1 ? "" : trackOf.get(instance.chain[0].id);
		const row = rows.get(key);
		if (row) row.push(instance);
		else rows.set(key, [instance]);
	}
	return [...rows].sort(([a], [b]) => Number(a === "") - Number(b === "")).map(([, row]) => row);
}

/** The facts of a multicam clip with these pieces (`instances` of its scene), or null for any other compound clip. */
export function multicamFacts(scene: TScene, instances: readonly SceneInstance[]): MulticamFacts | null {
	const angles = angleTracks(scene);
	if (angles.length === 0) return null;
	const pieces = instances.flatMap(({ chain }) => {
		const clip = chain.at(-1) as CompoundElement;
		const interval = toRootInterval(clip.startTime, clip.startTime + clip.duration, chain.slice(0, -1));
		return interval ? [{ chain, interval, number: angleOf(scene, clip)!.number }] : [];
	}).sort((a, b) => a.interval[0] - b.interval[0]);
	const cuts: [number, number][] = [];
	for (const { interval, number } of pieces) if (cuts.at(-1)?.[1] !== number) cuts.push([sec(interval[0]), number]);
	const noPicture = Object.fromEntries(angles.flatMap(({ elements }, index) => {
		const gaps = joined(pieces.flatMap(({ chain, interval }) => without(interval, elements.filter(({ hidden }) => !hidden).flatMap(({ startTime, duration }) => {
			const covered = toRootInterval(startTime, startTime + duration, chain);
			return covered ? [covered] : [];
		}))));
		return gaps.length > 0 ? [[String(index + 1), gaps.map(([from, to]): [number, number] => [sec(from), sec(to)])]] : [];
	}));
	return {
		angles: angles.map(({ name }) => name),
		sound: [...angles, ...scene.tracks.audio].filter((track) => !isTrackSilent(track)).map(({ name }) => name),
		cuts, ...(Object.keys(noPicture).length > 0 && { noPicture }),
	};
}
