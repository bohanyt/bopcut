// Where the keyframes of a clip go when the voice they were timed to changes (pure). A movement (a wind-up, a
// hit and what swings after it) keeps its own pace and goes with the word it is on; only the still stretches
// between movements get longer or shorter. Long ones, and movements that would run into each other, stretch
// with the words, as evenly as they can.
import { getChannelsFromData, isAnimationStorageKey } from "@/animation/channel-data";
import { isScalarChannel } from "@/animation/interpolation";
import type { AnimationChannel, ElementAnimations } from "@/animation/types";
import { TICKS_PER_SECOND } from "@/wasm";
import type { VoiceMap } from "./time-map";

/** A stretch between two keys longer than this is a slow change, and no part of a movement. */
const SLOW = TICKS_PER_SECOND;
/** A movement is at most this long. */
const LONGEST = 2 * TICKS_PER_SECOND;
/** What starts this soon after another movement is part of it. */
const TOUCHING = 0.05 * TICKS_PER_SECOND;
/** A movement up to this long is a quick one (a pop, a slam): standing still after it is what it is for. */
const QUICK = 0.5 * TICKS_PER_SECOND;
/** Standing still for this much longer than before is seen. */
const SEEN = 0.2 * TICKS_PER_SECOND;
/** A key this close to the start of a word is on that word. */
const ON_WORD = 0.1 * TICKS_PER_SECOND;

/** `hit`: where it goes fastest to. */
interface Movement { from: number; to: number; hit: number; speed: number; keys: number[] }

function channelsOf(animations: ElementAnimations): AnimationChannel[] {
	return Object.entries(animations).flatMap(([key, data]) => (isAnimationStorageKey({ key }) ? getChannelsFromData({ data }) : []));
}

function movementsIn(channel: AnimationChannel): Movement[] {
	// A switch, or a value that jumps, happens at once.
	if (!isScalarChannel(channel)) return channel.keys.map(({ time }) => ({ from: time, to: time, hit: time, speed: 0, keys: [time] }));
	const values = channel.keys.map(({ value }) => value);
	const range = values.reduce((most, value) => Math.max(most, value), -Infinity) - values.reduce((least, value) => Math.min(least, value), Infinity);
	if (!(range > 0)) return [];
	const found: Movement[] = [];
	let open: Movement | undefined;
	for (let i = 1; i < channel.keys.length; i++) {
		const a = channel.keys[i - 1], b = channel.keys[i];
		const jump = a.segmentToNext === "step";
		if (a.value === b.value || (!jump && b.time - a.time > SLOW)) { open = undefined; continue; }
		const speed = Math.abs(b.value - a.value) / range / Math.max(1, b.time - a.time);
		if (jump || !open) found.push((open = { from: jump ? b.time : a.time, to: b.time, hit: b.time, speed, keys: jump ? [b.time] : [a.time, b.time] }));
		else {
			open.to = b.time;
			open.keys.push(b.time);
			if (speed > open.speed) [open.hit, open.speed] = [b.time, speed];
		}
		if (jump) open = undefined;
	}
	return found.filter(({ from, to }) => to - from <= LONGEST);
}

/** The movements of all channels together: those that overlap or touch are one. */
export function movementsOf(animations: ElementAnimations | undefined): Movement[] {
	if (!animations) return [];
	const merged: Movement[] = [];
	for (const next of channelsOf(animations).flatMap(movementsIn).sort((a, b) => a.from - b.from || a.to - b.to)) {
		const last = merged[merged.length - 1];
		if (!last || next.from > last.to + TOUCHING) { merged.push({ ...next, keys: [...next.keys] }); continue; }
		last.to = Math.max(last.to, next.to);
		last.keys.push(...next.keys);
		if (next.speed > last.speed) [last.hit, last.speed] = [next.hit, next.speed];
	}
	return merged.filter(({ from, to }) => to - from <= LONGEST);
}

/**
 * Where the moments of a clip go (ticks from its start, old and new), so that its movements keep their pace.
 * `starts`: where the old voice's words start on the timeline, in order.
 */
export function keyTimes({ animations, map, starts, was, now }: {
	animations: ElementAnimations | undefined; map: VoiceMap; starts: readonly number[];
	was: { start: number; duration: number }; now: { start: number; duration: number };
}): (time: number) => number {
	const { start, duration } = was;
	// The clip's own ends are where its edges went, whatever a pause there does.
	const went = (time: number) => (time <= 0 ? time : time >= duration ? time - duration + now.duration : map.exact.at(start + time) - now.start);
	const wordNear = (time: number) => {
		let lo = 0, hi = starts.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (starts[mid] < start + time) lo = mid + 1;
			else hi = mid;
		}
		return Math.min(...[starts[lo - 1], starts[lo]].map((word) => (word === undefined ? Infinity : Math.abs(word - start - time))));
	};
	const edge = TOUCHING / 2;
	const held = movementsOf(animations).filter(({ from, to }) => to > 0 && from < duration).map(({ from, to, hit, keys }) => {
		// In and out with the clip, else with the word the hit, or the start, or any of its keys is on.
		const on = from <= edge ? 0 : to >= duration - edge ? duration
			: [hit, from].find((time) => wordNear(time) <= ON_WORD) ?? keys.find((time) => wordNear(time) <= ON_WORD) ?? from;
		const shift = went(on) - on;
		return { from, to, shift };
	});
	// What moved nearly all the time (a whole scene does) would stop dead where the clip got longer.
	const stops = (length: number, still: number, longer: number) => length > QUICK && still < length / 3 && longer - still > SEEN;
	// Two that would run into each other, or leave next to nothing of the still stretch between them, cannot both
	// keep their pace: the longer one gives.
	for (let i = 0; i < held.length;) {
		const { from, to, shift } = held[i], next = held[i + 1];
		const length = to - from, nextLength = next ? next.to - next.from : 0;
		// One that comes in or goes out with the clip is cut off there when the clip got shorter than it, but not one that fills it.
		const starts = from <= edge, ends = to >= duration - edge;
		const outside = !starts && !ends && (from + shift < 0 || to + shift > now.duration);
		const fills = starts && ends && length > QUICK;
		const still = next ? next.from - to : duration - to;
		const longer = (next ? next.from + next.shift : now.duration) - to - shift;
		if (outside || fills || (i === 0 && stops(length, from, from + shift)) || (!next && stops(length, still, longer))) held.splice(i, 1);
		else if (next && (longer < still / 3 || stops(Math.max(length, nextLength), still, longer))) held.splice(length > nextLength ? i : i + 1, 1);
		else { i++; continue; }
		i = Math.max(0, i - 1);
	}
	return (time) => {
		let lo = 0, hi = held.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (held[mid].from <= time) lo = mid + 1;
			else hi = mid;
		}
		const before = held[lo - 1], after = held[lo];
		if (before && time <= before.to) return time + before.shift;
		// A still stretch, from the end of one movement to the start of the next.
		if (time <= 0 || time >= duration) return went(time);
		const a = before ? { from: before.to, to: before.to + before.shift } : { from: 0, to: 0 };
		const b = after ? { from: after.from, to: after.from + after.shift } : { from: duration, to: now.duration };
		const [left, here, right] = [a.from, time, b.from].map((at) => map.even.at(start + at));
		const part = right - left > 1 ? (here - left) / (right - left) : (time - a.from) / (b.from - a.from);
		return a.to + Math.min(1, Math.max(0, part)) * (b.to - a.to);
	};
}
