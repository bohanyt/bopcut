// Two sounds beside each other: how far one lies behind the other, and what is left when they lie on each other.
import { spawnSync } from "node:child_process";
import fs from "node:fs";

export const RATE = 48000;

/** A file as both sides, one after the other, as another program reads it. */
export function heardIn(file) {
	const { stdout, stderr } = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "2", "-ar", String(RATE), "-f", "f32le", "-"], { maxBuffer: 2 ** 30 });
	if (!stdout.length) throw Error(`no sound in ${file}: ${stderr}`);
	return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length));
}
export const rawSound = (file) => {
	const bytes = fs.readFileSync(file);
	return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
};

/** How many samples `b` lies behind `a`, at most `most`: where the difference is least, over a stretch where `a` is heard. */
export function behind(a, b, most, from = -most) {
	// Coarse to fine: each sixteenth sample first, of sounds that are softened as much.
	const soft = (x, by) => {
		const out = new Float32Array(Math.floor(x.length / 2 / by));
		for (let i = 0; i < out.length; i++) for (let k = 0; k < by; k++) out[i] += x[2 * (i * by + k)] / by;
		return out;
	};
	const least = (x, y, low, high) => {
		const all = [];
		for (let off = low; off <= high; off++) {
			let sum = 0;
			let count = 0;
			for (let i = Math.max(0, -off); i < x.length && i + off < y.length; i += 1) {
				const d = x[i] - y[i + off];
				sum += d * d;
				count++;
			}
			if (count > x.length * 0.6) all.push([sum / count, off]);
		}
		// A tone lies on itself again after some of its waves: of those that are as good, the nearest.
		const good = Math.min(...all.map(([left]) => left)) * 1.2 + 1e-9;
		const [[, best]] = all.filter(([left]) => left <= good).sort(([, p], [, q]) => Math.abs(p) - Math.abs(q));
		return best;
	};
	const coarse = least(soft(a, 16), soft(b, 16), Math.floor(from / 16), Math.ceil(most / 16)) * 16;
	return least(soft(a, 1), soft(b, 1), coarse - 24, coarse + 24);
}

/** The share of `a` that is another one in `b`, which lies `off` samples behind, in decibels: -60 is a thousandth. And where it is most. */
export function apart(a, b, off, skip = 0) {
	let [all, other, worst, at, missing] = [0, 0, 0, 0, 0];
	for (let i = skip; i < a.length / 2 - skip; i++)
		for (let side = 0; side < 2; side++) {
			const x = a[2 * i + side];
			const y = b[2 * (i + off) + side];
			if (y === undefined) {
				missing++;
				continue;
			}
			all += x * x;
			const d = Math.abs(x - y);
			other += d * d;
			if (d > worst) [worst, at] = [d, i / RATE];
		}
	return { db: 10 * Math.log10(Math.max(other, 1e-12) / Math.max(all, 1e-9)), worst, at, missing: missing / 2 };
}
