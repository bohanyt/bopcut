// The page of the `smooth` check: plays a film and writes down what had to be made while each picture was drawn.

import { Ahead } from "../../web/sources/ahead.js";
import { openFilm, Show } from "../../web/sources/show.js";
import { space3d } from "../../web/space/source.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

const address = (_, name) => `/scratch/media/${name}`;
const canvas = document.getElementById("film");
const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
instance.exports._initialize?.();

let [show, film, pictures] = [null, null, []];
/** What was done to get 3D ready, one thing after the other. */
let steps = [];
const watched = (given) => {
	const made = space3d(given);
	for (const name of ["soonLayer", "soonSpace"]) {
		const real = made[name].bind(made);
		made[name] = (...asked) => {
			const began = performance.now();
			const said = real(...asked);
			if (said === "more") steps.push({ seconds: show.time, at: began, ms: performance.now() - began, what: asked[3].said ?? "" });
			return said;
		};
	}
	return made;
};
report.open = async ({ text, files }) => {
	show?.close();
	film?.close();
	film = openFilm(instance.exports, text, { files });
	show = await Show.open({
		canvas,
		film,
		address,
		space: watched,
		told({ kind, seconds }) {
			if (kind !== "picture" || !show) return;
			const { firsts, left } = show.stats;
			pictures.push({ seconds, firsts, missing: left.sources + left.spaces, isPlaying: show.playing });
		},
	});
};
/** Whether what comes is got ready, or only its files are opened: to see what that changes. */
const { work } = Ahead.prototype;
report.getReady = (is) => void (Ahead.prototype.work = is ? work : () => {});
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Goes to a second and waits until its picture is whole; then plays to another, `speed` times as fast. */
report.play = async ({ from, to, speed = 1 }) => {
	show.at(from);
	const until = performance.now() + 20000;
	do await pause(300);
	while ((show.stats.left.sources || show.stats.left.spaces) && performance.now() < until);
	pictures = [];
	steps = [];
	show.measure(8);
	const { measured } = show;
	await show.play(from, speed);
	while (show.playing && show.time < to) await pause(20);
	show.stop();
	const played = pictures.filter(({ isPlaying }) => isPlaying);
	return { pictures: played, slowest: measured.list, count: measured.count, longest: measured.longestStep, steps, notes: show.notes };
};

/** A film that stands still: what it does and holds after a while, and after it was stopped short before something new. */
report.rests = async ({ from, to }) => {
	const held = ({ kept, keptBytes, decoders }) => ({ kept, keptBytes, decoders });
	show.at(from);
	await pause(2500);
	const before = held(show.stats);
	await show.play(from);
	while (show.time < to) await pause(20);
	const during = held(show.stats);
	show.stop();
	show.at(from);
	await pause(6000);
	const after = held(show.stats);
	// From here on nothing may run: every task of the page that somebody asks for is counted.
	const real = { setTimeout: window.setTimeout, requestAnimationFrame: window.requestAnimationFrame };
	let asked = 0;
	for (const name in real) window[name] = (...given) => (asked++, real[name].call(window, ...given));
	const pictures = show.stats.passes;
	await new Promise((done) => real.setTimeout.call(window, done, 1500));
	Object.assign(window, real);
	return { before, during, after, asked, isSame: show.stats.passes === pictures };
};
report.close = () => show.close();
report.ready = true;
