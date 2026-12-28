// The page of the checks that measure whole files: it only calls what a page calls.

import { findBehind, findCuts, follow, measureShake, pathOf } from "../../web/measure/measure.js";

const report = { ready: false };
window.check = report;
/** The picture as text, for who can't be handed bytes. */
const behind = async (...sent) => {
	const { picture, isSteady } = await findBehind(...sent);
	const bytes = new Uint8Array(await picture.arrayBuffer());
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return { isSteady, picture: btoa(text) };
};
const calls = { cuts: findCuts, follow, shake: measureShake, behind };

/** Measures a file: the answer, how long it took, what was told of the way there, and how long the page stood still at most. */
report.measure = async ({ kind, name, wishes = {}, path = false }) => {
	const shares = [];
	let [still, last, isOver] = [0, performance.now(), false];
	const watch = () => {
		const now = performance.now();
		still = Math.max(still, now - last);
		last = now;
		if (!isOver) setTimeout(watch, 5);
	};
	watch();
	const began = performance.now();
	try {
		const answer = await calls[kind](`/scratch/films/${name}`, { ...wishes, progress: (share) => shares.push(share) });
		return { answer, path: path ? pathOf(answer) : undefined, ms: performance.now() - began, still, isRising: shares.every((share, i) => !i || share >= shares[i - 1] - 1e-9), shares: shares.length, last: shares.at(-1) };
	} catch (e) {
		return { error: e.message, ms: performance.now() - began };
	} finally {
		isOver = true;
	}
};

/** Stops it after the first word of the way: how it ends, how soon, and whether anything is told after that. */
report.stopped = async ({ kind, name, wishes = {} }) => {
	const stop = new AbortController();
	let [at, after] = [0, 0];
	const progress = () => {
		if (at) after++;
		else {
			at = performance.now();
			stop.abort();
		}
	};
	let failure = null;
	await calls[kind](`/scratch/films/${name}`, { ...wishes, progress, signal: stop.signal }).catch((e) => (failure = e.name));
	const ms = performance.now() - at;
	const early = await calls[kind](`/scratch/films/${name}`, { ...wishes, signal: stop.signal }).catch((e) => e.name);
	await new Promise((done) => setTimeout(done, 500));
	return { failure, ms, after, early };
};

report.ready = true;
