// A look at files before they are placed: 1 to 12 pictures or moments of videos on one sheet, for an agent that can
// see. Each is as large as fits, with lines to read places from when they are wanted, and with the box of what is
// drawn when something shows through it.
//
// FFmpeg opens each file, in a process of its own: one that is damaged, or that takes too long, is left out, and the
// others still show. The sheet is put together here.

import { spawn } from "node:child_process";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";

export const MOST = 12;
/** The longest side of a sheet, and of one with a single picture. */
const SIDE = 1200;
const ALONE = 960;
/** A picture is not made larger than so many times. */
const LARGER = 12;
/** More pixels than this are not opened. */
const PIXELS = 120e6;
/** Milliseconds for one file, and for all of them. */
const PATIENCE = { one: 15000, all: 60000 };
const GAP = 12;
const HEAD = 14;
const GROUND = [46, 48, 54];
/** What a see-through picture may lie on: the one its edge is least like. */
const GROUNDS = { light: [240, 240, 240], dark: [24, 24, 26], green: [40, 150, 70], blue: [40, 80, 200] };
const DAMAGED = "It cannot be read as a picture; it may be damaged or of another kind than its name says.";

/** Runs FFmpeg or ffprobe. Answers its output; `null` when it is not installed. Fails when it does, or takes too long. */
export function ran(command, args, { input, time = PATIENCE.one } = {}) {
	return new Promise((done, fail) => {
		const child = spawn(command, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
		const parts = [];
		const late = setTimeout(() => child.kill("SIGKILL"), time);
		child.stdout.on("data", (part) => parts.push(part));
		child.on("error", (error) => {
			clearTimeout(late);
			if (error.code === "ENOENT") done(null);
			else fail(error);
		});
		child.on("close", (code) => {
			clearTimeout(late);
			if (code === 0) done(Buffer.concat(parts));
			else fail(Error(`it ended with ${code}`));
		});
		child.stdin.on("error", () => {});
		child.stdin.end(input);
	});
}

/** How many columns make `sizes` largest on a sheet of `side`, and the room each of them has then. */
export function roomOf(sizes, side) {
	let best = null;
	for (let columns = 1; columns <= sizes.length; columns += 1) {
		const rows = Math.ceil(sizes.length / columns);
		const width = Math.floor((side - GAP * (columns + 1)) / columns);
		const height = Math.floor((side - GAP * (rows + 1)) / rows) - HEAD;
		// By what is seen of all of them together.
		const seen = sizes.reduce((sum, [w, h]) => sum + w * h * Math.min(width / w, height / h, LARGER) ** 2, 0);
		if (!best || seen > best.seen) best = { columns, rows, width, height, seen };
	}
	return best;
}

/** The picture in FFmpeg's answer, a PAM file: `{ width, height, data }` with four bytes a pixel. */
export function pictureIn(pam) {
	const end = pam?.indexOf("ENDHDR\n") ?? -1;
	const head = end < 0 ? "" : pam.toString("latin1", 0, end);
	const [width, height] = ["WIDTH", "HEIGHT"].map((name) => Number(new RegExp(`^${name} (\\d+)$`, "m").exec(head)?.[1]));
	const data = pam?.subarray(end + 7);
	if (!(width > 0 && height > 0) || data.length < width * height * 4) throw Error("no picture came");
	return { width, height, data };
}

/** Whether anything shows through a picture. */
export function isThrough({ data }) {
	for (let at = 3; at < data.length; at += 4) if (data[at] < 250) return true;
	return false;
}

/** The box of the pixels that are at least half opaque, as `[left, top, width, height]` in fractions of what `looks` leaves of the picture. */
async function drawnIn(ffmpeg, opened, looks, time) {
	const filter = [...looks, "format=rgba", "alphaextract", "bbox=min_val=127", "metadata=print:file=-"].join(",");
	const said = String(await ran(ffmpeg, [...opened, "-vf", filter, "-f", "null", "-"], { time }));
	const of = (name) => Number(new RegExp(`bbox\\.${name}=(\\d+)`).exec(said)?.[1]);
	return of("w") > 0 ? ["x1", "y1", "w", "h"].map(of) : null;
}

/** The ground a see-through picture's edge is least like. */
export function groundFor({ width, height, data }) {
	const far = Object.fromEntries(Object.keys(GROUNDS).map((name) => [name, 0]));
	const opaque = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] >= 128;
	for (let y = 0; y < height; y += 1)
		for (let x = 0; x < width; x += 1) {
			if (!opaque(x, y) || (opaque(x - 1, y) && opaque(x + 1, y) && opaque(x, y - 1) && opaque(x, y + 1))) continue;
			const at = (y * width + x) * 4;
			for (const name in GROUNDS) far[name] += Math.abs(data[at] - GROUNDS[name][0]) + Math.abs(data[at + 1] - GROUNDS[name][1]) + Math.abs(data[at + 2] - GROUNDS[name][2]);
		}
	return Object.keys(far).reduce((best, name) => (far[name] > far[best] ? name : best), "light");
}

/** Digits, three by five dots. */
const DIGITS = ["111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001", "111100111001111", "111100111101111", "111001010010010", "111101111101111", "111101111001111"];

class Sheet {
	constructor(width, height) {
		Object.assign(this, { width, height, data: Buffer.alloc(width * height * 3) });
		for (let i = 0; i < width * height; i += 1) this.data.set(GROUND, i * 3);
	}
	/** A line that is seen on light and on dark: each pixel moves away from what it was. */
	mark(x, y, much = 0.45) {
		if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
		const at = (y * this.width + x) * 3;
		const to = this.data[at] * 0.3 + this.data[at + 1] * 0.6 + this.data[at + 2] * 0.1 > 127 ? 0 : 255;
		for (let i = 0; i < 3; i += 1) this.data[at + i] += Math.round((to - this.data[at + i]) * much);
	}
	/** A number on a dark plate, twice the size of its dots. Answers how wide it is. */
	number(text, x, y) {
		const letters = [...text];
		const width = letters.reduce((sum, one) => sum + (one === "." ? 4 : 8), 2);
		for (let j = 0; j < 14; j += 1) for (let i = 0; i < width; i += 1) if (x + i >= 0 && x + i < this.width && y + j >= 0 && y + j < this.height) this.data.set([18, 18, 20], ((y + j) * this.width + x + i) * 3);
		let from = x + 2;
		for (const one of letters) {
			const dots = one === "." ? null : DIGITS[Number(one)];
			for (let k = 0; k < (dots ? 15 : 1); k += 1) {
				if (dots && dots[k] === "0") continue;
				const [i, j] = dots ? [(k % 3) * 2, Math.floor(k / 3) * 2] : [0, 8];
				for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
					const [px, py] = [from + i + a, y + 2 + j + b];
					if (px < this.width && py < this.height && px >= 0 && py >= 0) this.data.set([255, 214, 90], (py * this.width + px) * 3);
				}
			}
			from += dots ? 8 : 4;
		}
		return width;
	}
	put({ width, height, data }, left, top, ground) {
		for (let y = 0; y < height; y += 1)
			for (let x = 0; x < width; x += 1) {
				const from = (y * width + x) * 4;
				const to = ((top + y) * this.width + left + x) * 3;
				const alpha = data[from + 3] / 255;
				for (let i = 0; i < 3; i += 1) this.data[to + i] = Math.round(data[from + i] * alpha + ground[i] * (1 - alpha));
			}
	}
}

/** Where lines go along a side of `length` pixels that shows `from` to `to` of a picture: `[{ at, says }]`, 28 px apart at least and 11 at most. */
export function linesOf(length, from, to) {
	const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5].find((one) => (one / (to - from)) * length >= 28 && (to - from) / one <= 11.001);
	if (!step) return [];
	const out = [];
	for (let n = Math.max(0, Math.ceil(from / step - 1e-6)); n * step <= to + 1e-6; n += 1) {
		const value = Math.round(n * step * 100) / 100;
		out.push({ at: Math.min(length - 1, Math.round(((value - from) / (to - from)) * length)), says: n % 2 === 0 ? String(value) : null });
	}
	return out;
}

/**
 * Draws `items` on one sheet. Each is `{ name, path, at, area }`: `at` is a moment of a video in seconds, `area` the
 * part to see, `[left, top, width, height]` in fractions of the picture. Answers `{ image: { type, data }, shown,
 * skipped }`: `shown` has for each its number on the sheet, how large the file's picture is, and `drawn`, the box of
 * what is not see-through, in fractions of the whole picture. Null when FFmpeg is not installed.
 */
export async function lookAt(items, { grid = false, patience = PATIENCE, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", ffprobe = process.env.BLOOD_FFPROBE || "ffprobe" } = {}) {
	const until = Date.now() + patience.all;
	const skipped = [];
	const seen = [];
	const skip = (item, why) => skipped.push({ name: item.name, why });
	const time = () => Math.min(patience.one, until - Date.now());
	for (const item of items) {
		if (time() <= 0) {
			skip(item, "The files before it took too long: look at it in another call.");
			continue;
		}
		try {
			const read = await ran(ffprobe, ["-v", "error", ...ONLY_MEDIA, "-of", "json", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", item.path], { time: time() });
			if (read === null) return null;
			const { streams = [], format = {} } = JSON.parse(read);
			const { width, height } = streams[0] ?? {};
			if (!(width > 0 && height > 0)) skip(item, DAMAGED);
			else if (width * height > PIXELS) skip(item, `It has ${Math.round((width * height) / 1e6)} million pixels, and ${PIXELS / 1e6} are the most.`);
			else if (item.at > 0 && Number(format.duration) > 0 && item.at > Number(format.duration)) skip(item, `It is ${Number(format.duration)} s long: there is nothing at ${item.at} s.`);
			else seen.push({ item, width, height });
		} catch {
			skip(item, DAMAGED);
		}
	}
	// The room is for the pictures as they are read; one on its side is turned when it comes, and may leave some free.
	const side = seen.length > 1 ? SIDE : ALONE;
	const parts = seen.map(({ item, width, height }) => [width * (item.area?.[2] ?? 1), height * (item.area?.[3] ?? 1)]);
	const room = seen.length ? roomOf(parts, side) : null;
	const pictures = [];
	for (const one of seen) {
		const { item } = one;
		if (time() <= 0) {
			skip(item, "The files before it took too long: look at it in another call.");
			continue;
		}
		const [x, y, w, h] = item.area ?? [0, 0, 1, 1];
		const size = `min(${LARGER},min(${room.width}/iw,${room.height}/ih))`;
		const part = item.area ? [`crop=max(1\\,iw*${w}):max(1\\,ih*${h}):iw*${x}:ih*${y}:exact=1`] : [];
		const looks = [...part, `scale=w='max(1,round(iw*${size}))':h='max(1,round(ih*${size}))':flags=lanczos`, "format=rgba"];
		try {
			const opened = ["-v", "error", "-nostdin", ...ONLY_MEDIA, ...(item.at > 0 ? ["-ss", String(item.at)] : []), "-i", item.path, "-map", "0:v:0", "-frames:v", "1"];
			const args = [...opened, "-vf", looks.join(","), "-c:v", "pam", "-f", "image2pipe", "-"];
			const picture = pictureIn(await ran(ffmpeg, args, { time: time() }));
			// A picture that lies on its side in the file comes turned.
			const across = (a, b) => Math.abs(Math.log((picture.width / picture.height) * (b / a)));
			const turned = across(one.height * w, one.width * h) + 0.02 < across(one.width * w, one.height * h);
			if (turned) [one.width, one.height] = [one.height, one.width];
			const through = isThrough(picture);
			const box = through ? await drawnIn(ffmpeg, opened, part, Math.max(1, time())) : null;
			pictures.push({ ...one, picture, through, box: box && [x + box[0] / one.width, y + box[1] / one.height, box[2] / one.width, box[3] / one.height] });
		} catch {
			skip(item, DAMAGED);
		}
	}
	if (!pictures.length) return { image: null, shown: [], skipped };

	const { columns } = room;
	const rows = Math.ceil(pictures.length / columns);
	const cells = pictures.map(({ picture }, i) => ({ column: i % columns, row: Math.floor(i / columns), picture }));
	const widths = Array.from({ length: Math.min(columns, pictures.length) }, (_, c) => Math.max(...cells.filter((one) => one.column === c).map((one) => one.picture.width)));
	const heights = Array.from({ length: rows }, (_, r) => Math.max(...cells.filter((one) => one.row === r).map((one) => one.picture.height)));
	const sum = (list, to = list.length) => list.slice(0, to).reduce((all, one) => all + one, 0);
	const sheet = new Sheet(sum(widths) + GAP * (widths.length + 1), sum(heights) + (GAP + HEAD) * rows + GAP);
	const shown = [];
	pictures.forEach(({ item, width, height, picture, through, box }, i) => {
		const { column, row } = cells[i];
		const left = GAP * (column + 1) + sum(widths, column);
		const top = (GAP + HEAD) * (row + 1) + sum(heights, row);
		const ground = through ? groundFor(picture) : null;
		sheet.put(picture, left, top, ground ? GROUNDS[ground] : GROUND);
		sheet.number(String(i + 1), left, top - HEAD);
		const [x, y, w, h] = item.area ?? [0, 0, 1, 1];
		if (grid) {
			const [down, along] = [linesOf(picture.width, x, x + w), linesOf(picture.height, y, y + h)];
			for (const { at } of down) for (let j = 0; j < picture.height; j += 1) sheet.mark(left + at, top + j);
			for (const { at } of along) for (let j = 0; j < picture.width; j += 1) sheet.mark(left + j, top + at);
			for (const { at, says } of down) if (says) sheet.number(says, left + Math.min(at + 1, picture.width - 20), top + 1);
			for (const { at, says } of along) if (says && says !== "0") sheet.number(says, left + 1, top + Math.min(at + 1, picture.height - 14));
		}
		const cut = (value) => Math.round(value * 1000) / 1000;
		shown.push({ number: i + 1, name: item.name, width, height, ...(item.at > 0 && { at: item.at }), ...(through && { ground, drawn: box ? box.map(cut) : [] }) });
	});
	const data = await ran(ffmpeg, ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${sheet.width}x${sheet.height}`, "-i", "-", "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "-"], { input: sheet.data });
	return { image: { type: "image/png", data: data.toString("base64") }, shown, skipped };
}

/** The files an operation names, as `lookAt` takes them. `find(one)` answers `{ name, path }` of one of them. */
export async function wantedIn(asked, find, op) {
	const how = 'Send "of" with 1 to 12 files, as "of":["take-1",{"media":"take-2","at":12.5},{"path":"art/red.png","area":[0.5,0,0.5,0.5]}].';
	// Without "of", what is beside it: "media":"take","at":[36,38] is two moments of one video.
	if (asked === undefined && op && (typeof op.media === "string" || typeof op.path === "string")) {
		const { media, path, at, area } = op;
		asked = (Array.isArray(at) ? at : [at]).map((moment) => ({ ...(media !== undefined ? { media } : { path }), ...(moment !== undefined && { at: moment }), ...(area !== undefined && { area }) }));
	}
	const list = Array.isArray(asked) ? asked : asked === undefined ? [] : [asked];
	if (!list.length || list.length > MOST) throw new Refusal("call", how);
	const items = [];
	const skipped = [];
	for (const one of list) {
		const wish = typeof one === "string" ? { media: one } : one;
		if (!wish || typeof wish !== "object" || (typeof wish.media !== "string" && typeof wish.path !== "string")) throw new Refusal("call", how);
		const { at, area } = wish;
		if (at !== undefined && !(typeof at === "number" && at >= 0)) throw new Refusal("call", '"at" is a moment of the video in seconds, as "at":12.5.');
		if (area !== undefined && !(Array.isArray(area) && area.length === 4 && area.every((n) => typeof n === "number" && n >= 0 && n <= 1) && area[2] > 0 && area[3] > 0 && area[0] + area[2] <= 1.0001 && area[1] + area[3] <= 1.0001))
			throw new Refusal("call", '"area" is the part to see, as [left, top, width, height] in fractions of the picture: [0.5,0,0.5,0.5] is its upper right quarter.');
		try {
			items.push({ ...(await find(wish)), ...(at !== undefined && { at }), ...(area && { area }) });
		} catch (error) {
			if (error?.name !== "Refusal") throw error;
			skipped.push({ name: String(wish.media ?? wish.path), why: error.message });
		}
	}
	return { items, skipped };
}
