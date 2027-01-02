// Stickers that need no file: an emoji, painted with the font this computer has for them, and the plain shapes. A
// sticker is named "kind:name". Nothing is fetched and no set of pictures comes with the editor, so an emoji looks as
// it does everywhere else on that computer. README.md says which names are read.

import { Early } from "./early.js";
import { canvasFor, makeCanvas, penOf } from "./text.js";
import { silhouette } from "./graphics.js";

const MOST = 4096;
const LADDER = Math.SQRT2;
/** A sticker that says no size is this many pixels wide and high. */
const USUAL = 200;
const FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif';
/** Letters are measured at this size. */
const TRIAL = 100;
/** One picture of a font: a sign with all that is joined to it, a flag of two letters, or a key. */
const SIGN = /^(?:\p{RI}\p{RI}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*)*)$/u;
/** What the plain shapes are called, and which outline each has. */
const PLAIN = { circle: "ellipse", ellipse: "ellipse", oval: "ellipse", square: "rectangle", rectangle: "rectangle", triangle: "triangle", diamond: "diamond", rhombus: "diamond", pentagon: "pentagon", hexagon: "hexagon", star: "star" };

/** The emoji a sticker's name says, or "": as the sign itself, by its numbers ("1f431", "u1f468-200d-1f4bb"), or a flag ("flags:id"). */
export function signOf(name) {
	const [kind, ...rest] = String(name ?? "").split(":");
	const word = (rest.length ? rest.at(-1) : kind).trim();
	if (SIGN.test(word)) return word;
	if (/^(?:flags?|country)$/.test(kind) && /^[a-z]{2}$/i.test(word)) return String.fromCodePoint(...[...word.toUpperCase()].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
	if (!/^(?:u\+?)?[0-9a-f]{2,6}(?:[-_ ](?:u\+?)?[0-9a-f]{2,6})*$/i.test(word)) return "";
	const numbers = word.split(/[-_ ]/).map((one) => Number.parseInt(one.replace(/^u\+?/i, ""), 16));
	if (numbers.some((n) => n > 0x10ffff || (n >= 0xd800 && n < 0xe000))) return "";
	const sign = String.fromCodePoint(...numbers);
	return SIGN.test(sign) ? sign : "";
}

/** The outline a sticker of the plain shapes has, or "". */
const shapeOf = (name) => (/^shapes?:/.test(name) ? (PLAIN[name.slice(name.indexOf(":") + 1)] ?? "") : "");

function newEntry() {
	const entry = { key: "", clip: null, canvas: null, source: { image: null, slot: null, version: 0, size: [1, 1] } };
	entry.source.slot = entry;
	return entry;
}

export class Emoji {
	/** What the font of this computer has no picture of: `{ name, problem }`. */
	notes = [];
	/** How many were painted so far. */
	painted = 0;
	/** Whether it is painted with the quick pen: see `penOf` in text.js. */
	isQuick = false;
	/** Whether something was, since a picture that stands still was drawn. */
	hasQuick = false;
	/** What was painted for a clip for the first time, in words, since somebody emptied the list. */
	firsts = [];
	#of = new WeakMap();
	#early = new Early();
	#known = new Map();
	#ink = null;

	/** Whether a sticker of this name is painted here, and needs no file. */
	draws(name) {
		return signOf(name) !== "" || shapeOf(name) !== "";
	}

	/** The picture of a sticker layer, as a source of the drawer: `{ image, slot, version, size }`, or nothing when the font has none. */
	source(layer, scale = 1) {
		return this.#source(layer, scale, false, true);
	}

	/** The same for one that shows soon: see `early` in text.js. */
	early(layer, scale, may) {
		return this.#source(layer, scale, true, may);
	}

	/** Lets go of what was painted early before `time`, by the clock of the page, and never shown. */
	letGoSoon(time) {
		this.#early.letGo(time);
	}

	#source(layer, scale, isEarly, may) {
		const name = layer.name;
		const shape = shapeOf(name);
		const sign = shape ? "" : signOf(name);
		const box = shape ? null : this.#measured(name, sign);
		if (!shape && !box) return null;
		const look = layer.look;
		const shown = scale * Math.max(Math.abs(look?.scaleX ?? 1), Math.abs(look?.scaleY ?? 1), 0.05);
		const sharp = LADDER ** Math.ceil(Math.log(shown) / Math.log(LADDER) - 1e-9);
		const [w, h] = [layer.width ?? USUAL, layer.height ?? USUAL];
		const key = `${name}|${w}|${h}|${sharp}|${this.isQuick}`;
		let entry = this.#of.get(layer);
		if (isEarly) {
			const found = this.#early.find(key);
			if (found) return found.source;
			if (!may) return undefined;
			entry = this.#early.spare() ?? newEntry();
			this.#early.put(key, entry);
		} else {
			if (!entry) this.#of.set(layer, (entry = newEntry()));
			if (entry.key === key) return entry.source;
			const ready = this.#early.take(key, entry);
			if (ready) {
				this.#of.set(layer, ready);
				return ready.source;
			}
			if (entry.clip !== layer.clip) this.firsts.push(`sticker ${layer.clip}`);
		}
		entry.clip = layer.clip;
		entry.key = key;
		const q = Math.min(sharp, MOST / w, MOST / h);
		const [cw, ch] = [Math.max(1, Math.ceil(w * q)), Math.max(1, Math.ceil(h * q))];
		this.hasQuick ||= this.isQuick;
		const canvas = canvasFor(entry, this.isQuick, cw, ch);
		canvas.width = cw;
		canvas.height = ch;
		const ink = penOf(canvas, this.isQuick);
		ink.setTransform(cw / w, 0, 0, ch / h, 0, 0);
		if (shape) {
			ink.fillStyle = "#ffffff";
			ink.beginPath();
			silhouette(shape, w, h).forEach(([x, y], i) => (i ? ink.lineTo(x, y) : ink.moveTo(x, y)));
			ink.closePath();
			ink.fill();
		} else {
			// Whole and in its shape, in the middle of the box: measured by its ink, since each font leaves other room around it.
			const k = Math.min(w / box.width, h / box.height);
			ink.font = `${TRIAL * k}px ${FONT}`;
			ink.textBaseline = "alphabetic";
			ink.fillStyle = "#ffffff";
			ink.fillText(box.text, (w - box.width * k) / 2 + box.left * k, (h - box.height * k) / 2 + box.top * k);
		}
		entry.source.image = canvas;
		entry.source.version++;
		entry.source.size[0] = w;
		entry.source.size[1] = h;
		this.painted++;
		return entry.source;
	}

	/** Where the ink of a sign lies at the trial size, or null when the font has no picture of it. */
	#measured(name, sign) {
		if (this.#known.has(sign)) return this.#known.get(sign);
		this.#ink ??= makeCanvas(TRIAL * 4, TRIAL * 2).getContext("2d", { willReadFrequently: true });
		// Signs that are also letters of old, such as a heart, are asked for as pictures.
		const text = /[\uFE0F\u20E3\p{RI}\u200D]/u.test(sign) ? sign : `${sign}\uFE0F`;
		const drawn = this.#look(text);
		const none = this.#look("\u{10FFFE}");
		const isSame = drawn && none && drawn.width === none.width && drawn.height === none.height && drawn.sum === none.sum;
		// Without a picture of a flag, a font writes its two letters.
		const isLetters = /^\p{RI}/u.test(sign) && drawn && !drawn.isColored;
		const box = !drawn || isSame ? null : { text, ...drawn };
		if (!box || isLetters) this.notes.push({ name, problem: isLetters ? "The font of this computer has no picture of this flag: its two letters show instead. A picture of the flag among the files does better." : `The font of this computer has no picture of ${sign}, so its place stays empty. Use another one, or a picture among the files.` });
		this.#known.set(sign, box);
		return box;
	}

	#look(text) {
		const ink = this.#ink;
		const { width, height } = ink.canvas;
		ink.clearRect(0, 0, width, height);
		ink.font = `${TRIAL}px ${FONT}`;
		ink.textBaseline = "alphabetic";
		ink.fillStyle = "#ffffff";
		const [x0, y0] = [TRIAL / 2, TRIAL * 1.3];
		ink.fillText(text, x0, y0);
		const { data } = ink.getImageData(0, 0, width, height);
		let [left, top, right, bottom, sum, isColored] = [width, height, -1, -1, 0, false];
		for (let y = 0; y < height; y++)
			for (let x = 0; x < width; x++) {
				const at = (y * width + x) * 4;
				if (data[at + 3] < 8) continue;
				left = Math.min(left, x);
				right = Math.max(right, x);
				top = Math.min(top, y);
				bottom = Math.max(bottom, y);
				sum = (Math.imul(sum, 31) + data[at] + data[at + 1] * 3 + data[at + 2] * 7 + data[at + 3] * 11 + x) | 0;
				if (Math.max(data[at], data[at + 1], data[at + 2]) - Math.min(data[at], data[at + 1], data[at + 2]) > 24) isColored = true;
			}
		if (right < 0) return null;
		return { left: x0 - left, top: y0 - top, width: right - left + 1, height: bottom - top + 1, sum, isColored };
	}
}
