// A picture of a part of the timeline for an agent that can see, and what only the files tell for one that can't. The
// message agent.view says what stands where (agent/view.blood); here that is drawn: a lane for each track as they lie on
// each other, every clip with its id, pictures out of the videos, how loud the sounds are, and the cuts.
import { encodePng } from "./blocks/png.js";
import { pictureIn, ran } from "./look.js";
import { FALLS } from "../web/sound/loud.js";
import { ONLY_MEDIA } from "./only-media.js";

const WIDTH = 1280;
/** Left of the lanes stands which track it is. */
const LEFT = 104;
const RIGHT = 16;
const RULER = 24;
const HIGH = { main: 60, audio: 40, other: 30 };
const BETWEEN = 4;
/** So many seconds fit in a row before there are two, and so many rows there are. */
const ROW_SECONDS = 15;
const ROWS = 4;
const MOST_LANES = 12;
const MOST_STILLS = 24;
/** A stretch without sound is told from so many seconds on. */
const SILENCE = 0.5;

const INK = [236, 238, 244];
const QUIET = [150, 156, 170];
const GROUND = [22, 24, 30];
const LANE = [34, 37, 46];
const CUT = [255, 214, 90];
const HOLE = [214, 70, 70];
const COLORS = { video: [52, 98, 156], image: [44, 122, 128], audio: [38, 112, 72], text: [134, 84, 176], caption: [104, 78, 168], shape: [166, 112, 44], effect: [98, 102, 112], compound: [150, 74, 96] };
const colorOf = (kind) => COLORS[kind] ?? (/audio|sound/.test(kind) ? COLORS.audio : COLORS.shape);
/** What the colors mean, for the text that comes with it. */
export const LEGEND = "Blue is video, teal a picture, green sound with how loud it is, purple words, orange shapes and stickers, yellow lines are cuts, red stripes a hole.";

/** Letters of five by seven dots: a number for each row, its bits from left to right. */
const LETTERS = new Map(
	Object.entries({
		A: "14,17,17,31,17,17,17", B: "30,17,17,30,17,17,30", C: "14,17,16,16,16,17,14", D: "30,17,17,17,17,17,30", E: "31,16,16,30,16,16,31", F: "31,16,16,30,16,16,16",
		G: "14,17,16,23,17,17,15", H: "17,17,17,31,17,17,17", I: "14,4,4,4,4,4,14", J: "7,2,2,2,2,18,12", K: "17,18,20,24,20,18,17", L: "16,16,16,16,16,16,31",
		M: "17,27,21,21,17,17,17", N: "17,25,21,19,17,17,17", O: "14,17,17,17,17,17,14", P: "30,17,17,30,16,16,16", Q: "14,17,17,17,21,18,13", R: "30,17,17,30,20,18,17",
		S: "15,16,16,14,1,1,30", T: "31,4,4,4,4,4,4", U: "17,17,17,17,17,17,14", V: "17,17,17,17,17,10,4", W: "17,17,17,21,21,27,17", X: "17,17,10,4,10,17,17",
		Y: "17,17,10,4,4,4,4", Z: "31,1,2,4,8,16,31", a: "0,0,14,1,15,17,15", b: "16,16,30,17,17,17,30", c: "0,0,14,16,16,17,14", d: "1,1,15,17,17,17,15",
		e: "0,0,14,17,31,16,14", f: "6,8,28,8,8,8,8", g: "0,15,17,17,15,1,14", h: "16,16,30,17,17,17,17", i: "4,0,12,4,4,4,14", j: "2,0,6,2,2,18,12",
		k: "16,16,18,20,24,20,18", l: "12,4,4,4,4,4,14", m: "0,0,26,21,21,21,21", n: "0,0,30,17,17,17,17", o: "0,0,14,17,17,17,14", p: "0,30,17,17,30,16,16",
		q: "0,15,17,17,15,1,1", r: "0,0,22,25,16,16,16", s: "0,0,15,16,14,1,30", t: "8,8,28,8,8,9,6", u: "0,0,17,17,17,19,13", v: "0,0,17,17,17,10,4",
		w: "0,0,17,17,21,21,10", x: "0,0,17,10,4,10,17", y: "0,17,17,17,15,1,14", z: "0,0,31,2,4,8,31", 0: "14,17,19,21,25,17,14", 1: "4,12,4,4,4,4,14",
		2: "14,17,1,2,4,8,31", 3: "31,2,4,2,1,17,14", 4: "2,6,10,18,31,2,2", 5: "31,16,30,1,1,17,14", 6: "6,8,16,30,17,17,14", 7: "31,1,2,4,8,8,8",
		8: "14,17,17,14,17,17,14", 9: "14,17,17,15,1,2,12", ".": "0,0,0,0,0,12,12", ",": "0,0,0,0,12,4,8", "-": "0,0,0,31,0,0,0", _: "0,0,0,0,0,0,31",
		":": "0,12,12,0,12,12,0", "'": "12,4,8,0,0,0,0", "!": "4,4,4,4,0,0,4", "?": "14,17,1,2,4,0,4", "/": "0,1,2,4,8,16,0", '"': "10,10,10,0,0,0,0",
		"(": "2,4,8,8,8,4,2", ")": "8,4,2,2,2,4,8", "%": "24,25,2,4,8,19,3", "+": "0,4,4,31,4,4,0", "&": "12,18,20,8,21,18,13", "#": "10,10,31,10,31,10,10", " ": "0,0,0,0,0,0,0",
	}).map(([letter, rows]) => [letter, rows.split(",").map(Number)]),
);
const UNKNOWN = [31, 17, 17, 17, 17, 17, 31];
/** A text in letters that there are, on one line. */
const plain = (text) => String(text).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

class Canvas {
	constructor(width, height) {
		Object.assign(this, { width, height, rgba: new Uint8Array(width * height * 4) });
		this.fill(0, 0, width, height, GROUND);
	}
	/** `much` of the color over what is there. */
	fill(left, top, wide, high, [r, g, b], much = 1) {
		const [x0, x1] = [left, left + wide].map((x) => Math.max(0, Math.min(this.width, Math.round(x))));
		const [y0, y1] = [top, top + high].map((y) => Math.max(0, Math.min(this.height, Math.round(y))));
		for (let y = y0; y < y1; y += 1)
			for (let x = x0, at = (y * this.width + x0) * 4; x < x1; x += 1, at += 4) {
				this.rgba[at] += (r - this.rgba[at]) * much;
				this.rgba[at + 1] += (g - this.rgba[at + 1]) * much;
				this.rgba[at + 2] += (b - this.rgba[at + 2]) * much;
				this.rgba[at + 3] = 255;
			}
	}
	/** Writes as much of `text` as `wide` pixels hold, each dot `size` of them. Answers how wide that is. */
	write(text, left, top, { size = 2, color = INK, wide = Infinity } = {}) {
		const fits = Math.floor((wide + size) / (6 * size));
		const all = [...plain(text)];
		const seen = all.length <= fits ? all : fits >= 5 ? [...all.slice(0, fits - 2), ".", "."] : all.slice(0, Math.max(0, fits));
		seen.forEach((letter, i) => {
			(LETTERS.get(letter) ?? UNKNOWN).forEach((row, j) => {
				for (let k = 0; k < 5; k += 1) if (row & (16 >> k)) this.fill(left + (i * 6 + k) * size, top + j * size, size, size, color);
			});
		});
		return Math.max(0, seen.length * 6 * size - size);
	}
	stripes(left, top, wide, high) {
		const to = Math.min(this.width, Math.round(left + wide));
		for (let y = Math.round(top); y < top + high; y += 1) for (let x = Math.round(left); x < to; x += 1) if ((x + y) % 12 < 5) this.fill(x, y, 1, 1, HOLE);
	}
	put({ width, height, data }, left, top, until) {
		for (let y = 0; y < height; y += 1)
			for (let x = 0; x < width && left + x < until; x += 1) {
				const from = (y * width + x) * 4;
				this.fill(Math.round(left) + x, top + y, 1, 1, [data[from], data[from + 1], data[from + 2]], data[from + 3] / 255);
			}
	}
}

/** The rows a part of `from` to `to` seconds is drawn in, as `[from, to]`. */
export function rowsOf(from, to) {
	const count = Math.max(1, Math.min(ROWS, Math.ceil((to - from) / ROW_SECONDS - 1e-6)));
	return Array.from({ length: count }, (_, i) => [from + ((to - from) * i) / count, from + ((to - from) * (i + 1)) / count]);
}

const stepOf = (seconds) => [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((one) => seconds / one <= 12) ?? 7200;
const short = (x) => String(Math.round(x * 100) / 100);

/** Where a clip is in its file at a moment of the timeline. */
const inFile = (clip, time) => clip.at + ((clip.until - clip.at) * (time - clip.from)) / Math.max(1e-6, clip.to - clip.from);

/** Reads what `shapes.wave` keeps, `"25:AAx9…"`: how loud a file is at a second of it, from 0 to 1. */
export function levelsOf(wave) {
	const [, rate, letters] = /^(\d+):(.*)$/s.exec(wave ?? "") ?? [];
	if (!rate) return null;
	const value = (code) => (code >= 97 ? code - 71 : code >= 65 ? code - 65 : code >= 48 ? code + 4 : code === 43 ? 62 : 63) / 63;
	const level = (at) => (at >= 0 && at < letters.length ? value(letters.charCodeAt(at)) : 0);
	const loud = (second) => level(Math.floor(second * rate));
	// The levels fall slowly after a sound, for the eye: one that only falls is heard no more.
	loud.isHeard = (second) => {
		const at = Math.floor(second * rate);
		return level(at) > level(at - 1) * FALLS + 1 / 63;
	};
	return loud;
}

/** The clips that are heard. One without `media` is a compound clip or a sound of the library: nobody knows how loud. */
const heardOf = (lanes) => lanes.filter(({ muted }) => !muted).flatMap(({ kind, clips }) => clips.filter((clip) => !clip.silent && (clip.media !== undefined || clip.kind === "compound" || kind === "audio")));

/** The stretches of `from` to `to` in which nothing is heard, as `[[from, to], …]`. Under a clip that is not measured is none. */
export function silentIn(lanes, levels, from, to) {
	const heard = heardOf(lanes).filter((clip) => clip.media === undefined || levels.get(soundOf(clip)));
	const out = [];
	const step = 0.05;
	let since = null;
	const over = (at) => {
		if (since !== null && at - since >= SILENCE - 1e-6) out.push([since, at]);
		since = null;
	};
	for (let n = 0; from + n * step < to - 1e-6; n += 1) {
		const at = from + n * step;
		const isHeard = heard.some((clip) => clip.from <= at && at < clip.to && (clip.media === undefined || levels.get(soundOf(clip)).isHeard(inFile(clip, at))));
		if (isHeard) over(at);
		else since ??= at;
	}
	over(to);
	return out;
}
export const soundOf = ({ media, sound = 0 }) => `${media}/${sound}`;

/** The lanes there is room for: those of the sounds are the last, and a third of the room is theirs. */
function lanesIn(all) {
	const sounds = all.filter(({ kind }) => kind === "audio");
	const others = all.filter(({ kind }) => kind !== "audio");
	const room = Math.max(MOST_LANES - others.length, Math.min(sounds.length, Math.floor(MOST_LANES / 3)));
	const main = others.filter(({ kind }) => kind === "main");
	const seen = new Set([...main, ...others.filter(({ kind }) => kind !== "main").slice(0, MOST_LANES - main.length - Math.min(room, sounds.length)), ...sounds.slice(0, room)]);
	return all.filter((lane) => seen.has(lane));
}

/** The pictures out of the videos that there is room for, as `{ clip, at, left }` of a row. */
function stillsIn(clips, xOf, [from, to]) {
	return clips
		.filter(({ kind, media }) => media !== undefined && (kind === "video" || kind === "image"))
		.flatMap((clip) => {
			const [left, right] = [xOf(Math.max(clip.from, from)), xOf(Math.min(clip.to, to))];
			if (right - left < 24) return [];
			const count = clip.kind === "image" ? 1 : Math.max(1, Math.floor((right - left) / 190));
			return Array.from({ length: count }, (_, i) => {
				const x = left + ((right - left) * i) / count;
				return { clip, left: x, right: left + ((right - left) * (i + 1)) / count, second: Math.max(0, inFile(clip, Math.max(clip.from, from) + ((Math.min(clip.to, to) - Math.max(clip.from, from)) * (i + 0.15)) / count)) };
			});
		});
}

/**
 * Draws `{ from, to, lanes }` of agent.view. `pathOf(media)` answers where a file is or null, `waveOf(media, track)` how
 * loud it is (hear.js), null when nobody knows yet and false without the file. Answers `{ image: { type, data }, lines }`: `lines` tell what only the files know.
 */
export async function drawn({ from, to, lanes: all }, { pathOf, waveOf, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", patience = 12000 } = {}) {
	const until = Date.now() + patience;
	const lanes = lanesIn(all);
	const highOf = ({ kind }) => HIGH[kind] ?? HIGH.other;
	const rows = rowsOf(from, to);
	const deep = RULER + lanes.reduce((sum, lane) => sum + highOf(lane) + BETWEEN, 0) + 10;
	const canvas = new Canvas(WIDTH, rows.length * deep + 6);

	const levels = new Map();
	const unheard = new Set();
	const missing = new Set();
	// Of all lanes, also of those without room in the picture.
	const heard = heardOf(all);
	const sounding = heard.filter(({ media }) => media !== undefined);
	const unmeasured = heard.filter(({ media }) => media === undefined);
	await Promise.all(
		[...new Map(sounding.map((clip) => [soundOf(clip), clip])).values()].map(async (clip) => {
			const wave = await waveOf(clip.media, clip.sound ?? 0).catch(() => null);
			if (wave) levels.set(soundOf(clip), levelsOf(wave));
			else if (wave === false) missing.add(clip.media);
			else unheard.add(clip.media);
		}),
	);

	const stills = [];
	rows.forEach(([start, end], i) => {
		const top = 4 + i * deep;
		const xOf = (time) => LEFT + ((WIDTH - LEFT - RIGHT) * (time - start)) / (end - start);
		const inside = (clip) => clip.from < end - 1e-6 && clip.to > start + 1e-6;
		let y = top + RULER;
		const bottom = top + deep - 12;
		for (const lane of lanes) {
			const high = highOf(lane);
			canvas.fill(LEFT, y, WIDTH - LEFT - RIGHT, high, LANE);
			canvas.write(lane.kind === "main" ? "main" : lane.track, 6, y + high / 2 - 7, { color: QUIET, wide: LEFT - 12 });
			const clips = lane.clips.filter(inside);
			if (lane.kind === "main") {
				let at = start;
				for (const clip of [...clips].sort((a, b) => a.from - b.from)) {
					if (clip.from > at + 0.02) canvas.stripes(xOf(at), y, xOf(clip.from) - xOf(at), high);
					at = Math.max(at, clip.to);
				}
				if (at < end - 0.02) canvas.stripes(xOf(at), y, xOf(end) - xOf(at), high);
			}
			for (const clip of clips) {
				const [left, right] = [xOf(Math.max(clip.from, start)), xOf(Math.min(clip.to, end))];
				const wide = Math.max(1, right - left - 1);
				const faint = clip.hidden || lane.hidden || (lane.kind === "audio" && lane.muted) ? 0.35 : 1;
				canvas.fill(left, y, wide, high, colorOf(clip.kind), faint);
				const level = !clip.silent && !lane.muted && clip.media !== undefined ? levels.get(soundOf(clip)) : null;
				if (level) {
					const room = lane.kind === "audio" ? high - 18 : 14;
					for (let x = Math.ceil(left); x < left + wide; x += 2) {
						const loud = level(inFile(clip, start + ((x - LEFT) * (end - start)) / (WIDTH - LEFT - RIGHT)));
						if (loud > 0) canvas.fill(x, y + high - 1 - loud * room, 1, loud * room, [140, 232, 176]);
					}
				}
				lane.labels ??= [];
				lane.labels.push({ clip, left: left + 4, top: y + 4, wide: wide - 6, color: faint < 1 ? QUIET : INK, plate: lane.kind === "main" });
			}
			if (lane.kind !== "audio") for (const still of stillsIn(clips, xOf, [start, end])) stills.push({ ...still, top: y, high });
			y += high + BETWEEN;
		}
		// The ruler, and the cuts through all lanes.
		const step = stepOf(end - start);
		for (let n = Math.ceil(start / step - 1e-6); n * step <= end + 1e-6; n += 1) {
			const x = xOf(n * step);
			canvas.fill(x, top + RULER - 6, 1, 6, QUIET);
			const text = short(n * step);
			canvas.write(text, Math.min(WIDTH - text.length * 12, Math.max(LEFT, x - text.length * 6)), top, { color: QUIET });
		}
		const main = lanes.find(({ kind }) => kind === "main")?.clips ?? [];
		for (const clip of main) if (clip.from > start + 1e-6 && clip.from < end && main.some((other) => Math.abs(other.to - clip.from) < 1e-4)) canvas.fill(xOf(clip.from) - 1, top + RULER - 4, 2, bottom - top - RULER + 6, CUT);
	});

	// The pictures come from the files, four at a time, as long as there is time.
	const wanted = stills.slice(0, MOST_STILLS);
	const work = async () => {
		for (let one = wanted.shift(); one; one = wanted.shift()) {
			const left = until - Date.now();
			const path = left > 200 ? await pathOf(one.clip.media) : null;
			if (!path) continue;
			const size = `scale=-2:${one.high - 2}:flags=bilinear,format=rgba`;
			const args = ["-v", "error", "-nostdin", ...ONLY_MEDIA, ...(one.clip.kind === "video" ? ["-ss", one.second.toFixed(3)] : []), "-i", path, "-map", "0:v:0", "-frames:v", "1", "-vf", size, "-c:v", "pam", "-f", "image2pipe", "-"];
			try {
				const pam = await ran(ffmpeg, args, { time: Math.min(5000, left) });
				if (!pam) return;
				canvas.put(pictureIn(pam), one.left + 1, one.top + 1, one.right - 2);
			} catch {
				// The clip stands there without one.
			}
		}
	};
	await Promise.all([work(), work(), work(), work()]);

	// Last, over the pictures: what each clip is.
	for (const { clip, left, top, wide, color, plate } of lanes.flatMap(({ labels = [] }) => labels)) {
		if (wide < 6) continue;
		const text = clip.says === undefined ? clip.id : clip.kind === "caption" ? clip.says : `${clip.id} "${clip.says}"`;
		const size = wide >= Math.min(plain(text).length, 5) * 12 ? 2 : 1;
		if (plate) canvas.fill(left - 2, top - 2, Math.min(wide, plain(text).length * 6 * size) + 4, 7 * size + 4, GROUND, 0.72);
		canvas.write(text, left, top, { size, wide, color });
	}

	const silent = heard.length && !unheard.size && !missing.size ? silentIn(all, levels, from, to) : [];
	return {
		image: { type: "image/png", data: Buffer.from(encodePng(canvas)).toString("base64") },
		lines: [
			...(!heard.length ? ["No clip has a sound."] : []),
			...(silent.length ? [`No sound: ${silent.slice(0, 12).map(([a, b]) => `${short(a)}-${short(b)}`).join(", ")}${silent.length > 12 ? ` and ${silent.length - 12} more` : ""}.`] : []),
			...(unmeasured.length ? [`These have sound, and how loud is not drawn: ${unmeasured.slice(0, 6).map(({ id }) => id).join(", ")}${unmeasured.length > 6 ? ` and ${unmeasured.length - 6} more` : ""}.`] : []),
			...(unheard.size ? [`How loud it is was not read yet: ${[...unheard].slice(0, 4).join(", ")}. Send view again in a moment.`] : []),
			...(missing.size ? [`These files are missing, so nothing of them is drawn: ${[...missing].slice(0, 4).join(", ")}. check says what to send.`] : []),
			...(all.length > lanes.length ? [`${all.length - lanes.length} tracks are not in the picture: there are too many.`] : []),
			...(to - from > ROWS * ROW_SECONDS * 3 ? ['This is a long part. For a closer look send a shorter one, as {"do":"view","from":0,"to":30}.'] : []),
			LEGEND,
		],
	};
}
