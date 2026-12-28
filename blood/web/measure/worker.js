// The worker of `measure.js`: reads the frames of a file and hands them, small and grey, to what measures.

import { partsOf } from "../sources/parts.js";
import { Cuts, CUTS_SIZE } from "./cuts.js";
import { Follower, pick, sureOf } from "./follow.js";
import { Shake } from "./shake.js";
import { Small } from "./small.js";

/** Points of the longer side of the small pictures. More are more exact, and slower. */
const FOLLOWED = 640;
const SHAKEN = 480;
/** At most so many looks a second: a film of 60 frames a second is looked at every second one. */
const LOOKS = 30;
/** Going backwards, a stretch of so many seconds is read forwards and kept: 0.9 MB for each picture. */
const STRETCH = 2;
const CACHE = 24 * 1024 * 1024;
/** A frame that begins so little after a moment counts as begun: as in the player. */
const SOON = 0.001;

const CLIPPED = (time, from, to) => time >= from - SOON && time <= to + SOON;

let told = 0;
/** Says how far it is, at most ten times a second. */
function tell(share) {
	const now = performance.now();
	if (now - told < 100) return;
	told = now;
	postMessage({ share: Math.max(0, Math.min(1, share)) });
}

/** The frames of a file as small pictures, from a second on, in their order: `{ time, picture }`. */
class Film {
	static async open(address, reader) {
		const { ALL_FORMATS, Input, UrlSource, VideoSampleSink } = await import(reader);
		const { fetchFn, isGone } = partsOf(() => {});
		const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(address, { maxCacheSize: CACHE, fetchFn, getRetryDelay: (tries) => (tries < 2 && !isGone() ? 0.3 : null) }) });
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw Error("This file has no picture.");
		if (typeof VideoDecoder !== "function" || !(await track.canDecode())) throw Error(`This browser cannot read the frames of this video${track.codec ? ` (${track.codec})` : ""}.`);
		const film = new Film();
		film.width = track.displayWidth;
		film.height = track.displayHeight;
		film.first = await track.getFirstTimestamp();
		film.end = await track.computeDuration();
		film.sink = new VideoSampleSink(track);
		return film;
	}

	/** Seconds asked for that are in the file. */
	range(from, to) {
		const range = [Math.max(this.first, from ?? this.first), Math.min(this.end, to ?? this.end)];
		if (!(range[1] > range[0])) throw Error("There is nothing to measure: the file has no picture at that time.");
		return range;
	}

	async *frames(from, to, small, looks = LOOKS) {
		let last = -Infinity;
		for await (const sample of this.sink.samples(from, to + 2 * SOON)) {
			try {
				const time = sample.timestamp;
				if (time > to + SOON) return;
				// The first may have begun before.
				if (time - last < 1 / looks - 0.006) continue;
				last = time;
				const frame = sample.toVideoFrame();
				let picture;
				try {
					picture = await small.of(frame, { rotation: sample.rotation, width: this.width, height: this.height });
				} finally {
					frame.close();
				}
				yield { time, picture };
			} finally {
				sample.close();
			}
		}
	}
}

/** What isn't there is all of the file; what is no number is a mistake of who asks, and is said. */
function checked(name, value) {
	if (value !== undefined && value !== null && !Number.isFinite(value)) throw Error(`\`${name}\` has to be a number of seconds of the file, and it is ${typeof value === "string" ? `"${value}"` : String(value)}.`);
}

const jobs = {
	async cuts(film, { from, to }) {
		const [start, end] = film.range(from, to);
		const cuts = new Cuts();
		const found = [];
		for await (const { time, picture } of film.frames(start, end, new Small(CUTS_SIZE, { isColour: true }), 120)) {
			found.push(...cuts.next(time, picture));
			tell((time - start) / (end - start));
		}
		found.push(...cuts.end());
		return { cuts: found };
	},

	async shake(film, { from, to }) {
		const [start, end] = film.range(from, to);
		const shake = new Shake();
		const steps = [];
		for await (const { time, picture } of film.frames(start, end, new Small(SHAKEN), 120)) {
			const { x, y, ...rest } = shake.next(picture);
			steps.push({ time, x: x / picture.width, y: y / picture.height, ...rest });
			tell((time - start) / (end - start));
		}
		return { steps };
	},

	async follow(film, { at, x, y, width, height, from, to }) {
		if (![at, x, y, width ?? 1, height ?? 1].every(Number.isFinite) || x < 0 || x > 1 || y < 0 || y > 1) throw Error("Say where the thing is: `at` in seconds, `x` and `y` from 0 to 1, and for a box its `width` and `height`.");
		const [start, end] = film.range(from, to);
		if (!CLIPPED(at, start, end)) throw Error("The moment of the pick is not in the part to follow.");
		const small = new Small(FOLLOWED);
		const points = [];
		let picked = null;
		let picture = null;
		const add = (time, { pose, like, seen }) => {
			if (!CLIPPED(time, start, end) && time !== first) return;
			if (!seen) return points.push({ time, seen: false, sure: 0 });
			const [px, py, a, b] = pose;
			const size = Math.hypot(a, b);
			points.push({ time, x: (px + 0.5) / picture.width, y: (py + 0.5) / picture.height, ...(picked.isBox ? { width: width * size, height: height * size } : {}), size, turn: turnOf(a, b), sure: sureOf(like), seen: true });
		};
		const turnOf = (a, b) => {
			// Goes on past half a turn: from 170 to 190, not to -170.
			let turn = (Math.atan2(b, a) * 180) / Math.PI;
			while (turn - lastTurn > 180) turn -= 360;
			while (turn - lastTurn < -180) turn += 360;
			return (lastTurn = turn);
		};
		let lastTurn = 0;
		let first = null;
		// From the pick on.
		let follower = null;
		for await (const one of film.frames(at + SOON, end, small)) {
			picture = one.picture;
			if (!picked) {
				first = one.time;
				picked = pick(picture, { x: x * picture.width - 0.5, y: y * picture.height - 0.5, width: (width ?? 0) * picture.width, height: (height ?? 0) * picture.height });
				follower = new Follower(picked);
				add(first, { pose: picked.pose, like: 1, seen: true });
			} else add(one.time, follower.next(picture));
			tell((one.time - first) / (end - start));
		}
		if (!picked) throw Error("There is no picture at that moment.");
		// And back from it: a stretch is read forwards, and gone through from its end.
		follower = new Follower(picked);
		lastTurn = 0;
		for (let until = first; until > start + SOON; ) {
			const begin = Math.max(start, until - STRETCH);
			const stretch = [];
			for await (const one of film.frames(begin, until, small)) if (one.time < until - SOON && one.time >= start - SOON) stretch.push(one);
			for (const one of stretch.reverse()) {
				picture = one.picture;
				add(one.time, follower.next(picture));
				tell((end - one.time) / (end - start));
			}
			until = Math.min(begin, stretch.at(-1)?.time ?? begin);
		}
		points.sort((a, b) => a.time - b.time);
		return { points, lost: lostOf(points, start, end) };
	},
};

/** The times at which it is not seen: from the first moment without it to the next one with it. */
function lostOf(points, start, end) {
	const lost = [];
	for (let i = 0; i < points.length; i++) {
		if (points[i].seen) continue;
		const from = i ? points[i].time : start;
		while (i < points.length && !points[i].seen) i++;
		lost.push([from, points[i]?.time ?? end]);
	}
	return lost;
}

self.onmessage = async ({ data: { kind, address, reader, wishes } }) => {
	try {
		for (const name of ["from", "to"]) checked(name, wishes[name]);
		const answer = await jobs[kind](await Film.open(address, reader), wishes);
		postMessage({ share: 1 });
		postMessage({ answer });
	} catch (e) {
		const why = String(e?.message ?? e);
		postMessage({ error: /https?:/.test(why) ? `This file could not be read${/ (\d{3})\b/.test(why) ? `: the server answers ${/ (\d{3})\b/.exec(why)[1]}` : ""}.` : why });
	}
};
