// The sound of a timeline without a page: what `reel` names, read by FFmpeg, with the speed, the volume, the pitch and
// the effects of each clip and track. The page plays with the same modules (`web/sources/sound.js`); this one is for
// listening to a few seconds, not for an export: an effect does not know what came before them.

import { spawn } from "node:child_process";
import { Reader, Room } from "../web/frame/read.js";
import { Chain } from "../web/sound/chain.js";
import { delay } from "../web/sound/settings.js";
import { spans, Stretch } from "../web/sound/stretch.js";
import { ONLY_MEDIA } from "./only-media.js";

/** A second, in the ticks of the timeline. */
export const SECOND = 120000;
export const RATE = 48000;

/** What sounds in a film from one tick to another, as `[{ key, name, start, end, points, settings, buses, … }]`. */
export function soundsOf(film) {
	const room = new Room(film.wasm);
	const reader = new Reader();
	film.again();
	return (from, to) => {
		const isNew = room.fill((at, cells) => film.sounds(from, to, at, cells));
		if (isNew === null) return [];
		const out = [];
		// The reader fills the same objects again the next time.
		for (const sound of reader.read(film.wasm.memory.buffer, room.at).sounds) {
			const { count } = sound.points;
			if (count < 2) continue;
			const points = new Float64Array(count * 3);
			for (let i = 0; i < count; i++) points.set([sound.points.time(i) / SECOND, sound.points.gain(i), sound.points.media(i) / SECOND], i * 3);
			out.push({
				key: [...sound.within, sound.clip].join("/"),
				name: sound.name,
				inProject: sound.source !== "library",
				start: sound.start,
				end: sound.start + sound.duration,
				keepsPitch: sound.keepsPitch,
				settings: sound.settings.all(),
				buses: [...sound.buses].map((bus) => ({ key: [...bus.within, bus.track].join("/"), settings: bus.settings.all() })),
				points,
			});
		}
		return out;
	};
}

/** FFmpeg puts one channel on two sides 3 dB softer. A page does not: this keeps it as loud as there. */
const AS_IN_A_PAGE = "pan=stereo|FL=FL+FC+0.707*BL+0.707*SL|FR=FR+FC+0.707*BR+0.707*SR";

/** Seconds `from` to `to` of an audio track of a file, as two channels, and the sample they begin with. Null when it has none. `exact`: as loud as a page hears it. */
export function decoded(ffmpeg, path, from, to, { rate = RATE, track = 0, exact = false } = {}) {
	const first = Math.max(0, Math.floor(from * rate));
	const long = Math.max(0.01, to - first / rate);
	return new Promise((done, fail) => {
		const child = spawn(ffmpeg, ["-v", "error", "-nostdin", "-ss", (first / rate).toFixed(6), "-t", long.toFixed(6), ...ONLY_MEDIA, "-i", path, "-map", `0:a:${track}`, ...(exact ? ["-af", AS_IN_A_PAGE] : []), "-ac", "2", "-ar", String(rate), "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
		const parts = [];
		child.stdout.on("data", (part) => parts.push(part));
		child.once("error", fail);
		child.once("close", () => {
			const bytes = Buffer.concat(parts);
			const count = Math.floor(bytes.length / 8);
			if (!count) return done(null);
			const both = new Float32Array(count * 2);
			new Uint8Array(both.buffer).set(bytes.subarray(0, count * 8));
			const [left, right] = [new Float32Array(count), new Float32Array(count)];
			for (let i = 0; i < count; i++) [left[i], right[i]] = [both[i * 2], both[i * 2 + 1]];
			done({ first, left, right });
		});
	});
}

/** One sound from `seconds` on, `frames` samples, with its own speed, volume, pitch and effects; null when it can't be read. */
async function alone(sound, whole, seconds, frames, read) {
	const how = { pitch: sound.settings.pitch ?? 0, keepsPitch: sound.keepsPitch };
	const points = sound.keepsPitch || Number(how.pitch) ? (whole() ?? sound.points) : sound.points;
	const stretch = Stretch.needed(points, how) ? new Stretch({ points, rate: RATE, ...how }) : null;
	const [left, right] = [new Float32Array(frames), new Float32Array(frames)];
	for (const { first: skipped, count: many, low: from, high: to } of spans(sound.points, seconds, frames, RATE)) {
		const begins = seconds + skipped / RATE;
		const [low, high] = stretch ? stretch.reach(begins, many) : [from, to];
		const file = await read(sound, low - 0.02, high + 0.02);
		if (!file) return null;
		const at = (channel, i) => channel[i - file.first] ?? 0;
		if (stretch) {
			stretch.fill(begins, many, (first, count, l, r) => {
				for (let i = 0; i < count; i++) [l[i], r[i]] = [at(file.left, first + i), at(file.right, first + i)];
			}, left.subarray(skipped, skipped + many), right.subarray(skipped, skipped + many));
			continue;
		}
		for (let p = 3; p < sound.points.length; p += 3) {
			const [t0, g0, m0, t1, g1, m1] = sound.points.subarray(p - 3, p + 3);
			if (!(t1 > t0) || (g0 === 0 && g1 === 0)) continue;
			const last = Math.min(skipped + many, Math.ceil((t1 - seconds) * RATE - 1e-9));
			for (let k = Math.max(skipped, Math.ceil((t0 - seconds) * RATE - 1e-9)); k < last; k++) {
				const share = (seconds + k / RATE - t0) / (t1 - t0);
				const place = (m0 + (m1 - m0) * share) * RATE;
				const i = Math.floor(place);
				const gain = g0 + (g1 - g0) * share;
				left[k] = gain * (at(file.left, i) + (place - i) * (at(file.left, i + 1) - at(file.left, i)));
				right[k] = gain * (at(file.right, i) + (place - i) * (at(file.right, i + 1) - at(file.right, i)));
			}
		}
	}
	return { ...worked(sound.settings, left, right), buses: sound.buses };
}

/** A sound through effects, without what they hold it back. */
function worked(settings, left, right) {
	const late = delay(settings);
	const [l, r] = [left, right].map((side) => {
		const all = new Float32Array(side.length + late);
		all.set(side);
		return all;
	});
	new Chain(RATE, settings).run(l, r);
	return { left: l.subarray(late), right: r.subarray(late) };
}

/** Several sounds as they come out of their tracks together. What goes into one track is one sound for its effects. */
function together(parts, frames) {
	const empty = () => ({ left: new Float32Array(frames), right: new Float32Array(frames) });
	const add = (to, from) => {
		for (let i = 0; i < frames; i++) {
			to.left[i] += from.left[i];
			to.right[i] += from.right[i];
		}
	};
	const out = empty();
	let open = parts;
	while (open.length) {
		const later = new Set(open.flatMap((one) => one.buses.slice(1).map((bus) => bus.key)));
		const [next, tracks] = [[], new Map()];
		for (const one of open) {
			const [bus, ...rest] = one.buses;
			if (!bus) add(out, one);
			// Another sound still comes into this track, out of a compound clip on it.
			else if (later.has(bus.key)) next.push(one);
			else {
				const track = tracks.get(bus.key) ?? { ...empty(), settings: bus.settings, buses: rest };
				tracks.set(bus.key, track);
				add(track, one);
			}
		}
		for (const track of tracks.values()) {
			next.push({ ...track, ...worked(track.settings, track.left, track.right) });
		}
		open = next;
	}
	return [out.left, out.right];
}

/**
 * One clip by itself over a stretch in seconds, without the effects of its track, or null where it is not heard. With a
 * compound clip all that plays in it.
 */
export async function only(sounds, clip, from, to, read) {
	const frames = Math.max(1, Math.round((to - from) * RATE));
	const parts = [];
	for (const sound of sounds(Math.floor(from * SECOND), Math.ceil(to * SECOND))) {
		// Clips inside of a compound clip may have the id of one beside it.
		if (sound.key.split("/")[0] !== clip) continue;
		const whole = () => sounds(Math.floor(sound.start), Math.ceil(sound.end)).find((one) => one.key === sound.key)?.points;
		const part = await alone(sound, whole, from, frames, read);
		if (part) parts.push({ ...part, buses: [] });
	}
	return parts.length ? together(parts, frames) : null;
}

/**
 * The sound `key` of a stretch in seconds, and all the others there: `{ mine, rest }`, each `[left, right]`; `mine` is
 * null when it can't be read. `read(sound, from, to)` answers those seconds of its file as `decoded` does, or null.
 */
export async function apart(sounds, key, from, to, read) {
	const frames = Math.max(1, Math.round((to - from) * RATE));
	const parts = await Promise.all(
		sounds(Math.floor(from * SECOND), Math.ceil(to * SECOND)).map(async (sound) => {
			const whole = () => sounds(Math.floor(sound.start), Math.ceil(sound.end)).find((one) => one.key === sound.key)?.points;
			return { key: sound.key, part: await alone(sound, whole, from, frames, read) };
		}),
	);
	const mine = parts.find((one) => one.key === key)?.part;
	return { mine: mine ? together([mine], frames) : null, rest: together(parts.filter((one) => one.key !== key && one.part).map((one) => one.part), frames) };
}
