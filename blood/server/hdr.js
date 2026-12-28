// A photo with real light in it (`.hdr`, Radiance RGBE) as an ordinary picture, in the form the 3D scenes read
// (`web/space/photo.js`): twice as high, above the photo with what is brighter than white cut off at white in its own
// colour, below how many times brighter than white each point is, as grey.
//
// The work is done in a thread of its own (hdr-worker.js), so that the server goes on answering.

import { rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { crc32, deflateSync } from "node:zlib";

/** The largest file that is read, in points, and the width it is halved to. */
const [MOST_WIDE, MOST_HIGH, KEPT_WIDE] = [8192, 4096, 4096];
/** The grey below goes from as bright as white (0) to this many doublings of it (255). */
const BRIGHT_STOPS = 18;
/** Longer than this no picture is waited for, in milliseconds. */
const LONGEST = 120000;

const bad = (why) => Object.assign(Error(why), { name: "Refusal" });

/** What stands before the points: `{ width, height, down, at }`; `down` false when the rows go from the bottom up. */
export function headOfHdr(bytes) {
	const text = bytes.subarray(0, 65536).toString("latin1");
	const found = /^#\?\w+[^\n]*\n(?:[^\n]+\n)*\r?\n([-+])Y (\d+) \+X (\d+)\r?\n/.exec(text);
	if (!found || (/^FORMAT=(.*)$/m.exec(found[0])?.[1].trim() ?? "32-bit_rle_rgbe") !== "32-bit_rle_rgbe") throw bad("It can't be read as a photo with light.");
	const [height, width] = [Number(found[2]), Number(found[3])];
	if (!width || !height) throw bad("It has no size.");
	if (width > MOST_WIDE || height > MOST_HIGH) throw bad(`It is ${width}x${height}: ${MOST_WIDE}x${MOST_HIGH} is the most.`);
	return { width, height, down: found[1] === "-", at: found[0].length };
}

/** Reads one row of points into `row`, four bytes each. Answers where the next one begins. */
function readRow(bytes, start, width, row) {
	let at = start;
	const cut = () => bad("It ends before its last point.");
	if (width >= 8 && width < 32768 && bytes[at] === 2 && bytes[at + 1] === 2 && bytes[at + 2] < 128) {
		if ((bytes[at + 2] << 8) + bytes[at + 3] !== width) throw bad("One of its rows has another length.");
		at += 4;
		// One channel after the other, each in runs.
		for (let channel = 0; channel < 4; channel++)
			for (let x = 0; x < width; ) {
				if (at + 1 >= bytes.length) throw cut();
				const count = bytes[at++];
				const same = count > 128;
				const many = same ? count - 128 : count;
				if (!many || x + many > width) throw bad("One of its rows has another length.");
				if (!same && at + many > bytes.length) throw cut();
				for (let i = 0; i < many; i++) row[(x + i) * 4 + channel] = bytes[same ? at : at + i];
				at += same ? 1 : many;
				x += many;
			}
		return at;
	}
	// Point after point. In old files 1, 1, 1, n says that the one before comes n times more.
	for (let x = 0, shift = 0; x < width; at += 4) {
		if (at + 4 > bytes.length) throw cut();
		if (bytes[at] === 1 && bytes[at + 1] === 1 && bytes[at + 2] === 1 && x) {
			const many = bytes[at + 3] * 2 ** shift;
			if (x + many > width) throw bad("One of its rows has another length.");
			for (let i = 0; i < many; i++, x++) row.copyWithin(x * 4, x * 4 - 4, x * 4);
			shift += 8;
			continue;
		}
		row.set(bytes.subarray(at, at + 4), x * 4);
		x++;
		shift = 0;
	}
	return at;
}

const toSrgb = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/** The picture of an `.hdr`: `{ width, height, data }`, three bytes a point, `height` twice that of the photo. */
export function photoOfHdr(bytes) {
	const { width: wide, height: high, down, at: first } = headOfHdr(bytes);
	let step = 1;
	while (wide / step > KEPT_WIDE) step *= 2;
	const [width, rows] = [Math.floor(wide / step), Math.max(1, Math.floor(high / step))];
	const data = new Uint8Array(width * rows * 2 * 3);
	const row = new Uint8Array(wide * 4);
	const light = new Float64Array(width * 3);
	// A point is three numbers and how often they are doubled.
	const times = Float64Array.from({ length: 256 }, (_, power) => (power ? 2 ** (power - 136) : 0));
	const srgb = Uint8Array.from({ length: 65536 }, (_, value) => Math.round(toSrgb(value / 65535) * 255));
	let at = first;
	for (let y = 0; y < rows; y++) {
		light.fill(0);
		for (let v = 0; v < Math.min(step, high); v++) {
			at = readRow(bytes, at, wide, row);
			for (let x = 0; x < width * step; x++) {
				const into = Math.floor(x / step) * 3;
				const many = times[row[x * 4 + 3]];
				for (let i = 0; i < 3; i++) light[into + i] += row[x * 4 + i] * many;
			}
		}
		const to = (down ? y : rows - 1 - y) * width * 3;
		const points = step * Math.min(step, high);
		for (let x = 0; x < width * 3; x += 3) {
			const most = Math.max(light[x], light[x + 1], light[x + 2]) / points;
			const grey = most > 1 ? Math.min(255, Math.round((Math.log2(most) / BRIGHT_STOPS) * 255)) : 0;
			const white = points * 2 ** ((grey / 255) * BRIGHT_STOPS);
			for (let i = 0; i < 3; i++) data[to + x + i] = srgb[Math.round(Math.min(1, light[x + i] / white) * 65535)];
			data.fill(grey, data.length / 2 + to + x, data.length / 2 + to + x + 3);
		}
	}
	return { width, height: rows * 2, data };
}

/** A picture of three bytes a point as a PNG. */
export function pngOf({ width, height, data }) {
	const long = width * 3;
	// Each byte is written as how far it is from the nearest of its three neighbours (the filter named after Paeth).
	const lines = Buffer.alloc((long + 1) * height);
	for (let y = 0; y < height; y++) {
		const [from, to] = [y * long, y * (long + 1)];
		lines[to] = 4;
		for (let x = 0; x < long; x++) {
			const left = x < 3 ? 0 : data[from + x - 3];
			const up = y ? data[from + x - long] : 0;
			const corner = x < 3 || !y ? 0 : data[from + x - long - 3];
			const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
			lines[to + 1 + x] = data[from + x] - (a <= b && a <= c ? left : b <= c ? up : corner);
		}
	}
	const part = (name, body) => {
		const all = Buffer.alloc(body.length + 12);
		all.writeUInt32BE(body.length, 0);
		all.write(name, 4, "latin1");
		all.set(body, 8);
		all.writeUInt32BE(crc32(all.subarray(4, body.length + 8)), body.length + 8);
		return all;
	};
	const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
	head.writeUInt32BE(width, 0);
	head.writeUInt32BE(height, 4);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(lines)), part("IEND", Buffer.alloc(0))]);
}

/** Writes the picture of the `.hdr` at `path` to `to`. Fails with a refusal that says what is wrong with the file. */
export async function hdrPicture(path, to) {
	const work = new Worker(fileURLToPath(new URL("./hdr-worker.js", import.meta.url)), { workerData: { path } });
	let timer = null;
	try {
		const png = await new Promise((done, fail) => {
			timer = setTimeout(() => fail(bad("Reading it takes too long.")), LONGEST);
			work.on("message", ({ png, why }) => (png ? done(png) : fail(bad(why))));
			work.on("error", (error) => fail(bad(`It can't be read: ${error.message}`)));
		});
		await writeFile(to, png);
	} catch (error) {
		await rm(to, { force: true }).catch(() => {});
		throw error;
	} finally {
		clearTimeout(timer);
		await work.terminate();
	}
}
