// The page of the cutouts: a video and the file that says what is kept of it, both with the numbers of their frames,
// asked for as the player does. Which pairs come out, at rest, while it plays and for an export.

import { held, openDecoders } from "./counts.js";
import { Sources } from "../../web/sources/sources.js";
import { address, goesOn, limited, numberOf, TICKS } from "./readers.js";

const report = { ready: false };
window.check = report;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** What is open in the end: a decoder closes a moment after it is told. */
async function left() {
	for (let i = 0; i < 60 && held().decoders + held().frames; i++) await pause(50);
	return { ...held(), who: openDecoders() };
}

/** A layer as the reader answers it: at `seconds` of its file, its cutout at `time` of its own, or a still one. */
const layerOf = ({ name, mask, source = "video" }, seconds, time) => {
	const values = { mask, ...(time === null ? {} : { time }) };
	const settings = { get: (key, otherwise) => values[key] ?? otherwise, has: (key) => key in values };
	return { clip: "a", source, name, time: Math.round(seconds * TICKS), seconds: null, settings: { get: (_, otherwise) => otherwise, has: () => false }, look: { effects: mask ? [{ kind: "cutout", settings, seconds: 0 }] : [] } };
};
/** What the player gets for a moment: the numbers of the picture and of its cutout, or nothing. */
function ask(sources, clip, seconds, time) {
	const read = layerOf(clip, seconds, time);
	sources.begin();
	const source = sources.layer(read, null);
	const pair = clip.mask ? sources.cutout(read, read.look.effects[0].settings, source) : source && { source, mask: null };
	if (!pair) return null;
	return { picture: numberOf(pair.source).n, mask: pair.mask ? numberOf(pair.mask).n : null };
}

/** Each moment exactly, as an export asks. `apart`: how far the clock of the cutout is ahead; null: a still one. */
report.exact = ({ clip, times, apart = 0 }) =>
	limited(
		(async () => {
			const sources = new Sources({ address, exact: true });
			const out = [];
			for (const seconds of times) {
				goesOn();
				let one = null;
				for (let round = 0; round < 6 && !one; round++) {
					one = ask(sources, clip, seconds, apart === null ? null : seconds + apart);
					if (!one) await sources.settled();
				}
				out.push(one);
			}
			const { notes } = sources;
			sources.close();
			return { out, notes, left: await left() };
		})(),
	);

/** Goes to each moment and stays until nothing new comes: every pair on the way, and the one in the end. */
report.jumps = ({ clip, times, apart = 0 }) =>
	limited(
		(async () => {
			let isNew = true;
			const sources = new Sources({ address, changed: () => (isNew = true) });
			const out = [];
			for (const seconds of times) {
				goesOn();
				const seen = [];
				isNew = true;
				for (let still = 0; still < 500; still += 4) {
					if (isNew) {
						isNew = false;
						seen.push(ask(sources, clip, seconds, apart === null ? null : seconds + apart));
						still = 0;
					}
					await pause(4);
				}
				out.push({ seen, last: seen.at(-1) });
			}
			const { notes } = sources;
			sources.close();
			return { out, notes, left: await left() };
		})(),
	);

/**
 * One clip whose cutout changes: each step says what it is now, `{ clip, seconds, apart, forget, mask }`. Every picture
 * of a step from the first one on, until the cutout with the number `mask` is there and nothing new comes any more.
 */
report.changes = ({ steps, exact = false }) =>
	limited(
		(async () => {
			let isNew = true;
			const sources = new Sources({ address, exact, changed: () => (isNew = true) });
			const out = [];
			for (const { clip, seconds, apart = 0, forget = null, mask = null } of steps) {
				if (forget) sources.forget(forget);
				const seen = [];
				const began = performance.now();
				const isThere = () => (seen.at(-1) && seen.at(-1).mask === mask) || performance.now() - began > 15000;
				for (let still = 0; still < 300 || !isThere(); still += 4) {
					if (isNew) still = 0;
					isNew = false;
					const one = ask(sources, clip, seconds, apart === null ? null : seconds + apart);
					if (JSON.stringify(one) !== JSON.stringify(seen.at(-1))) seen.push(one);
					await pause(4);
				}
				out.push(seen);
			}
			const { notes } = sources;
			sources.close();
			return { out, notes, left: await left() };
		})(),
	);

/** Plays by the clock, from `from` on. */
report.play = ({ clip, from, seconds, rate = 1 }) =>
	limited(
		(async () => {
			const sources = new Sources({ address, changed: () => {} });
			sources.videos.pace = "play";
			const out = [];
			const began = performance.now();
			for (;;) {
				const at = ((performance.now() - began) / 1000) * rate;
				if (at > seconds) break;
				out.push({ at: from + at, ...ask(sources, clip, from + at, from + at) });
				await new Promise(requestAnimationFrame);
			}
			const most = held().frames;
			sources.close();
			return { out, most, left: await left() };
		})(),
	);

report.ready = true;
