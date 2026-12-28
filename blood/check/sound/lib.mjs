// What the checks of `web/sound` share: made-up sounds, ways to measure them, and a count of what fails.

export const RATE = 48000;
export const db = (ratio) => 20 * Math.log10(ratio);

export const make = (seconds, at, rate = RATE) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => at(i));
export const sine = (hz, level, rate = RATE) => (i) => level * Math.sin((2 * Math.PI * hz * i) / rate);

/** Noise that is the same in every run. */
export function noise(level, seed = 7) {
	let state = seed;
	return () => {
		state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
		return level * (((state ^ (state >>> 13)) >>> 0) / 2 ** 31 - 1);
	};
}

export function rms(data, from = 0, to = data.length) {
	let sum = 0;
	for (let i = from; i < to; i++) sum += data[i] * data[i];
	return Math.sqrt(sum / Math.max(1, to - from));
}

export function peak(data, from = 0, to = data.length) {
	let top = 0;
	for (let i = from; i < to; i++) top = Math.max(top, Math.abs(data[i]));
	return top;
}

/** The furthest two sounds are apart, `late` samples between them. */
export function apart(a, b, from = 0, to = Math.min(a.length, b.length), late = 0) {
	let most = 0;
	for (let i = from; i < to; i++) most = Math.max(most, Math.abs(a[i + late] - b[i]));
	return most;
}

/** How strong one tone is in a stretch of a sound, as an amplitude. */
export function tone(data, hz, from = 0, to = data.length, rate = RATE) {
	let [re, im, all] = [0, 0, 0];
	for (let i = from; i < to; i++) {
		const w = 1 - Math.cos((2 * Math.PI * (i - from + 0.5)) / (to - from));
		re += data[i] * w * Math.cos((2 * Math.PI * hz * i) / rate);
		im += data[i] * w * Math.sin((2 * Math.PI * hz * i) / rate);
		all += w;
	}
	return (2 * Math.hypot(re, im)) / all;
}

/** The sharpest bend of a sound: a click bends far more than a low tone does. */
export function bend(data, from = 2, to = data.length) {
	let most = 0;
	for (let i = Math.max(2, from); i < to; i++) most = Math.max(most, Math.abs(data[i] - 2 * data[i - 1] + data[i - 2]));
	return most;
}

/** How much more sharply a sound bends than a tone of `hz` as loud as it is there: 1 for the tone itself. */
export function sharper(data, hz, from) {
	let most = 0;
	for (let i = from; i + 480 <= data.length; i += 480) most = Math.max(most, bend(data, i, i + 480) / peak(data.slice(i, i + 480)));
	return most / (2 - 2 * Math.cos((2 * Math.PI * hz) / RATE));
}

let failed = 0;
let done = 0;

export function check(name, isRight, detail = "") {
	done++;
	if (!isRight) failed++;
	console.log(`${isRight ? "ok    " : "FAILS "} ${name}${detail === "" ? "" : `: ${detail}`}`);
}

/** Between two numbers, or at most one. */
export const within = (name, value, low, high, unit = "") => check(name, value >= low && value <= high, `${Number(value.toPrecision(4))}${unit} (${low} to ${high})`);

export function finish() {
	console.log(failed ? `${failed} of ${done} failed` : `all ${done} passed`);
	process.exitCode = failed ? 1 : 0;
}
