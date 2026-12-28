// Compares what the new drawer drew (run.mjs) with three things: the answer worked out in JavaScript numbers
// (expect.mjs), the picture of the editor before this one (references.mjs), and its own picture at half the
// size. It needs no browser.
//
//   SCRATCH=<the folder run.mjs and references.mjs wrote to> node compare.mjs [name starts with] [--table] [--old]
//   SCRATCH=<the same> node compare.mjs [name starts with] --answers
//
// `--answers` sets the worked-out answers against the old editor's pictures and needs nothing drawn: it says
// how well the formulas themselves agree with that editor, on a computer without a graphics card too.
//
// A figure is the PSNR in decibels over red, green and blue of all pixels, 99 when no pixel differs. It fails
// when a case is under the limit of its group, or its own: `LIMITS` and `OWN_LIMITS` in cases.mjs say them, the
// first for the drawer against the worked-out answer and the second for the picture at half the size.

import fs from "node:fs";
import path from "node:path";
import { CASES } from "./cases.mjs";
import { expected } from "./expect.mjs";
import { decode } from "./png.mjs";

const scratch = process.env.SCRATCH;
if (!scratch) {
	console.error("Set SCRATCH.");
	process.exit(2);
}
const prefix = process.argv[2]?.startsWith("--") ? "" : (process.argv[2] ?? "");
const asTable = process.argv.includes("--table");
/** Only against the editor before this one: quick, since nothing is worked out. */
const onlyOld = process.argv.includes("--old");
const onlyAnswers = process.argv.includes("--answers");

const read = (folder, name) => {
	const file = path.join(scratch, folder, `${name}.png`);
	return fs.existsSync(file) ? decode(fs.readFileSync(file)) : null;
};

/** PSNR over the colours of two pictures of one size, and the largest difference of one part. */
export function psnr(a, b) {
	let sum = 0;
	let worst = 0;
	const n = a.width * a.height;
	for (let i = 0; i < n * 4; i += 4) {
		for (let c = 0; c < 3; c++) {
			const d = a.data[i + c] - b.data[i + c];
			sum += d * d;
			if (d > worst) worst = d;
			else if (-d > worst) worst = -d;
		}
	}
	return { db: sum === 0 ? 99 : Math.min(99, 10 * Math.log10((255 * 255 * n * 3) / sum)), worst };
}

/** A picture at half its size: each pixel the average of four, as colours multiplied by their opacity. */
function halved(p) {
	const w = p.width >> 1;
	const h = p.height >> 1;
	const data = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const sum = [0, 0, 0, 0];
			for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
				const i = ((2 * y + dy) * p.width + 2 * x + dx) * 4;
				const a = p.data[i + 3] / 255;
				sum[0] += p.data[i] * a;
				sum[1] += p.data[i + 1] * a;
				sum[2] += p.data[i + 2] * a;
				sum[3] += p.data[i + 3];
			}
			const o = (y * w + x) * 4;
			const a = sum[3] / 4 / 255;
			for (let c = 0; c < 3; c++) data[o + c] = a > 0 ? Math.round(sum[c] / 4 / a) : 0;
			data[o + 3] = Math.round(sum[3] / 4);
		}
	return { width: w, height: h, data };
}

const show = (r) => (r ? `${r.db.toFixed(1).padStart(5)}` : "    -");
if (onlyAnswers) {
	let n = 0;
	console.log(`${"case".padEnd(34)} answer against the old editor, worst`);
	for (const c of CASES) {
		if (!c.name.startsWith(prefix)) continue;
		const ref = read("ref", c.name);
		const want = ref ? expected(c) : null;
		if (!ref) continue;
		n++;
		if (!want || want.width !== ref.width) console.log(`${c.name.padEnd(34)}    -  ${want ? "another size" : "no answer"}`);
		else {
			const r = psnr(want, ref);
			console.log(`${c.name.padEnd(34)}${show(r)}  ${r.worst}`);
		}
	}
	console.log(`${n} cases with a reference`);
	process.exit(0);
}
const rows = [];
let failed = 0;
for (const c of CASES) {
	if (!c.name.startsWith(prefix)) continue;
	const mine = read("mine", c.name);
	if (!mine) continue;
	const ref = read("ref", c.name);
	const half = read("half", c.name);
	const want = onlyOld ? null : expected(c);
	const row = {
		name: c.name,
		group: c.group,
		noisy: !!c.noisy,
		math: want ? psnr(mine, want) : null,
		old: ref && ref.width === mine.width ? psnr(mine, ref) : null,
		half: half ? psnr(half, halved(mine)) : null,
	};
	const [leastMath, leastHalf] = c.least;
	row.least = c.least;
	row.fails = (row.math && leastMath !== null && row.math.db < leastMath ? "math " : "") + (row.half && leastHalf !== null && row.half.db < leastHalf ? "half" : "");
	if (row.fails) failed++;
	rows.push(row);
}

if (asTable) {
	console.log("| case | worked out | old editor | half size |\n|---|---|---|---|");
	for (const r of rows) console.log(`| ${r.name} | ${show(r.math).trim()} | ${show(r.old).trim()} | ${show(r.half).trim()} |${r.fails ? ` under ${r.least.join(" / ")}: ${r.fails}` : ""}`);
} else {
	console.log(`${"case".padEnd(34)} math   old  half  worst (math, old)`);
	for (const r of rows) console.log(`${r.name.padEnd(34)}${show(r.math)} ${show(r.old)} ${show(r.half)}  ${r.math?.worst ?? "-"}, ${r.old?.worst ?? "-"}  ${r.fails}`);
}
if (!onlyOld && !prefix) fs.writeFileSync(path.join(scratch, "compare.json"), JSON.stringify(rows, null, 1));
console.log(`${rows.length} cases, ${failed} under the bar`);
process.exit(failed ? 1 : 0);
