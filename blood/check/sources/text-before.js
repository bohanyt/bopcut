// Paints the texts of a frame: one picture for each text, made on a 2D canvas by the browser, so that every
// script is shaped as the browser shapes it. A text is painted when something it shows changes, at the size it
// has on the screen, and kept until then. README.md says what each setting does and where that comes from.
//
//   const texts = new Texts();
//   const source = texts.source(layer, frame, scale);   // a source of the drawer, with its size in frame pixels
//   const widths = texts.widths(["one line", "another"], style, frame.height);

import { fonts, PLAIN } from "../fonts/fonts.js";
import { gradientFor } from "../gpu/gradient.js";
import { Early } from "./early.js";
import { RIGHT_TO_LEFT, rowsOf } from "./rows-of.js";

/** A text of `fontSize` 1 is this share of the canvas height: docs/agent/captions.md. */
export const SIZE_STEPS = 90;
/** Where a text stands that doesn't run along the frame. */
const STANDS = [0];
/** Between the end of a line that runs along the frame, a dot, and where it begins again. */
const GAP = "   ";
/** A line that runs starts this share of the frame's width from the left edge, and what came before it is seen there too. */
const RUN_FROM = 0.3;
/** How far a text has run that does not run. Less than none is where one is that began earlier than its keys. */
const STILL = -1e6;
/** The largest side of a painted text, in pixels of its canvas. */
const MOST = 4096;
/** A text that makes itself smaller to fit gets no smaller than this share of its size. */
const LEAST = 0.05;
/** A word of a caption that is too wide for the frame, also while it is said and larger, gets this share of it. */
const LONGEST = 0.92;
/** A text is painted for the next of these sizes above the one it has on the screen: each is this much larger than the last. */
const LADDER = Math.SQRT2;
/**
 * A text that comes piece by piece: each letter, or word, takes the time of `of` of them, but never a smaller share of the
 * whole time than `least` or a larger one than `most`. They start evenly spread over the rest, and one alone takes all of
 * the time. Measured in the first editor.
 */
const TURNS = { of: 2, least: 0.2, most: 0.6 };
const PEN_TURNS = { of: 3, least: 0.3, most: 0.7 };
/** A piece that rises starts this share of the letters' height lower. */
const RISE = 0.35;
/** How large a piece that pops is at each eighth of its way, as measured in the first editor . */
const POP = [0.35, 0.685, 0.915, 1.03, 1.085, 1.11, 1.095, 1.02, 1];
const POP_PAST = Math.max(...POP);
/** A piece that comes into focus starts with a blur of this share of the letters' height. */
const BLUR = 0.2;
/** The caret: its width, as a share of the letters' height. */
const CARET = 0.07;
/** A line under or through the letters: its thickness, as a share of the letters' height. One under them lies that far below the lowest of them. */
const LINE = 0.07;
/** One through them ends so far above the base line: this share of what reaches up less this one of what reaches down. Measured from pictures of the first editor. */
const THROUGH = [0.355, 0.33];
/**
 * The pen of `write-on`: its width, and how long the outline of a letter is taken to be, as shares of the letters' height.
 * It draws evenly, and after the first part of a letter's way the letter fills in.
 */
const PEN = 0.035;
const PEN_LENGTH = 7.5;
const PEN_PART = 0.55;
/**
 * A ring that is wider than a curve of the letter is round has holes in Chrome, at some sizes and not at others: over the dot
 * of an i what lies behind the text shows. So it is drawn once more at these shares of its width, inside itself.
 */
const WITHIN = [0.85, 0.6, 0.3];
/** The room between a text and the edge of its box, and the line around the box, are given for a text of this `fontSize` and grow with the size. */
const BOX_SIZE = 15;
/** What `scramble` puts in the place of a letter of these scripts until its turn has come. */
const POOLS = [[/^[a-z]$/, "abcdefghijklmnopqrstuvwxyz"], [/^[A-Z]$/, "ABCDEFGHIJKLMNOPQRSTUVWXYZ"], [/^\d$/, "0123456789"]];

/** Scripts whose letters change shape with their neighbours: a word of them is drawn in one piece. */
const JOINED = /[\u0590-\u08FF\u0900-\u0DFF\u0E00-\u0EFF\u0F00-\u0FFF\u1000-\u109F\u1780-\u17FF\u1A00-\u1AFF\u1B00-\u1B7F\uA980-\uA9DF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const STRONG = /\p{L}/u;

const segmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
/** The letters of a text as a person counts them: an emoji or a letter with its marks is one. */
export function lettersOf(text) {
	if (!segmenter) return Array.from(text);
	const out = [];
	for (const part of segmenter.segment(text)) out.push(part.segment);
	return out;
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** With kerning the browser also pulls a letter towards the space beside it, as the first editor does: "A day" in Arial. */
const kerningOf = (kerning) => (kerning === "none" ? "none" : "normal");
const easeOut = (t) => 1 - (1 - t) * (1 - t) * (1 - t);

export function makeCanvas(width, height) {
	if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

/**
 * The pen of a canvas that goes to the card. `isQuick`: the processor paints it. Without a graphics card that goes over
 * in a tenth of the time, but edges can be a few shades off: only for what moves.
 */
export const penOf = (canvas, isQuick) => canvas.getContext("2d", isQuick ? { willReadFrequently: true } : undefined);

/** What an entry is painted on: another canvas where the last one has the other pen. */
export function canvasFor(entry, isQuick, width, height) {
	if (!entry.canvas || entry.isQuick !== isQuick) [entry.canvas, entry.isQuick] = [makeCanvas(width, height), isQuick];
	return entry.canvas;
}

/** A number for a text, the same each time: for the signature of what a text shows. */
const hashes = new Map();
function hashOf(text) {
	let h = hashes.get(text);
	if (h === undefined) {
		h = 2166136261;
		for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
		h >>>= 0;
		if (hashes.size > 20000) hashes.clear();
		hashes.set(text, h);
	}
	return h;
}

const bits = new Float64Array(1);
const halves = new Uint32Array(bits.buffer);

/** Two running numbers that change when anything a text shows changes. */
export class Signature {
	a = 0;
	b = 0;
	begin() {
		this.a = 2166136261;
		this.b = 40503;
	}
	number(x) {
		bits[0] = x;
		this.a = Math.imul(this.a ^ halves[0], 16777619) >>> 0;
		this.b = (Math.imul(this.b, 31) + halves[1] + (this.a >>> 7)) >>> 0;
	}
	value(v) {
		if (typeof v === "number") this.number(v);
		else if (typeof v === "string") this.number(hashOf(v));
		else if (typeof v === "boolean") this.number(v ? 1 : 2);
		else if (v === null || v === undefined) this.number(-7);
		else this.number(hashOf(JSON.stringify(v)));
	}
}

/** The settings a text has, by the names of `picture/defaults.blood`, with what they are when nobody set them. */
const SETTINGS = [
	["content", ""],
	["fontFamily", "Arial"],
	["fontSize", 15],
	["color", "#ffffffff"],
	["textAlign", "center"],
	["fontWeight", "normal"],
	["fontStyle", "normal"],
	["textDecoration", "none"],
	["textCase", "none"],
	["letterSpacing", 0],
	["fontKerning", "normal"],
	["lineHeight", 1.2],
	["typewriterCaret", false],
	["background.enabled", false],
	["background.shape", "block"],
	["background.color", "#000000ff"],
	["background.cornerRadius", 0],
	["background.paddingX", 30],
	["background.paddingY", 42],
	["background.borderColor", "#ffffffff"],
	["background.borderWidth", 0],
	["background.offsetX", 0],
	["background.offsetY", 0],
	["fit.width", 0],
	["fit.lines", 0],
	["fit.grow", "both"],
	["ticker.at", STILL],
	["stroke.inner.color", "#000000ff"],
	["stroke.inner.width", 0],
	["stroke.inner.widthPx", 0],
	["stroke.outer.color", "#000000ff"],
	["stroke.outer.width", 0],
	["stroke.outer.widthPx", 0],
	["shadow.color", "#000000ff"],
	["shadow.offsetX", 0],
	["shadow.offsetY", 0],
	["shadow.blur", 0],
	["shadow.opacity", 0],
	["caption.maxWidth", 0],
	["caption.room", 1],
	["caption.noOrphan", true],
	["caption.wordSpacing", 0],
	["caption.highlightColor", "#ffff00ff"],
	["caption.highlightScale", 1],
	["caption.highlightStays", false],
	["caption.activeColor", "#ffff00ff"],
	["caption.activeEnabled", false],
	["caption.activeScale", 1],
	["caption.revealPop", 1],
];

/** A colour comes as "#rrggbbaa", which the browser reads as it is; a gradient comes as its CSS text. */
const isGradient = (text) => typeof text === "string" && text.includes("gradient(");

/** The font as CSS writes it, for letters `px` high. */
export function fontOf(style, px) {
	const asked = String(style.fontWeight ?? "normal");
	const weight = /^(bold|normal|bolder|lighter|[1-9]00)$/.test(asked) ? asked : "normal";
	const slant = style.fontStyle === "italic" || style.fontStyle === "oblique" ? style.fontStyle : "normal";
	const family = String(style.fontFamily || "Arial").replace(/["\\]/g, "");
	// The order CSS asks for: slant, weight, size, then the families. A font that is not here is drawn in the plain one.
	return [slant, weight, `${px}px`, JSON.stringify(family)].join(" ").concat(`, ${PLAIN}, sans-serif`);
}

/** A text with its letters in both cases: what `textCase` may ask for is here with it. */
const everyCase = (text) => {
	const all = String(text ?? "");
	return `${all}${all.toLocaleUpperCase()}${all.toLocaleLowerCase()}`;
};

const cased = (text, how) => (how === "upper" ? text.toLocaleUpperCase() : how === "lower" ? text.toLocaleLowerCase() : text);

export class Texts {
	/** How many texts were painted so far. A text that shows the same as before is not painted again. */
	painted = 0;
	/** What was painted for a clip for the first time, in words, since somebody emptied the list. */
	firsts = [];
	/** The text somebody types in on the picture: `{ clip, words }`. `words` is what it says where the project still has others, as nothing at all, or null. */
	typedIn = null;
	/** That text as it was asked for last: see `written`. */
	#seen = null;
	/** Whether it is painted with the quick pen: see `penOf`. */
	isQuick = false;
	/** Whether something ever was. */
	hasQuick = false;
	/** Goes up when the project has other fonts of its own: every text is painted again with them. */
	fontsSeen = 0;
	/** Goes up with each font of a mask that came, or could not come: its letters may look different now. */
	fontsCame = 0;
	#of = new WeakMap();
	#early = new Early();
	#standing = new WeakMap();
	#blocks = new WeakMap();
	#ink = makeCanvas(8, 8).getContext("2d");
	/** The canvas beside each pen. */
	#scratches = new Map();
	#widths = new Map();
	#font = "";
	#sign = new Signature();
	/** The families that were asked for. */
	#families = new Set();
	/** What is on its way, by the promise the fonts gave for it. */
	#waits = new Map();
	/** Those of them that a mask waits for. */
	#ofMasks = new Set();
	#changed;
	#ends;

	/** `changed()` is called when a font has arrived and there is a text to paint with it. */
	constructor({ changed } = {}) {
		this.#changed = changed ?? (() => {});
		this.#ends = fonts.onOthers(() => {
			this.fontsSeen++;
			this.fontsCame++;
			this.#widths.clear();
			this.#changed();
		});
	}

	/** Whether a font of a text that was asked for is still on its way. */
	get waiting() {
		return this.#waits.size > 0;
	}

	/** Resolves when no font is on its way: each is there or cannot come. */
	async settled() {
		while (this.#waits.size) await Promise.all([...this.#waits.values()]);
	}

	close() {
		this.#ends();
	}

	/** The fonts of texts that are not here, and what those texts are drawn in: `{ name, problem, instead }`. */
	get notes() {
		const out = [];
		for (const family of this.#families) {
			const other = fonts.instead(family);
			if (other) out.push({ name: family, problem: `The font "${family}" is not here: its texts are drawn in ${other}.`, instead: other });
		}
		return out;
	}

	/**
	 * Whether `text` can be drawn in the font of `style` now. If not its letters are on their way, and
	 * `changed()` is called when they are here: nothing is drawn in another font meanwhile. `isMask`: they are the shape of a mask.
	 */
	has(style, text, isMask = false) {
		this.#families.add(String(style.fontFamily || PLAIN));
		// The height of a line is that of "Hg", whatever letters it has.
		const coming = fonts.wait(fontOf(style, 16), `Hg ${text}`);
		if (!coming) return true;
		if (isMask) this.#ofMasks.add(coming);
		if (!this.#waits.has(coming)) {
			const done = () => {
				this.#waits.delete(coming);
				if (this.#ofMasks.delete(coming)) this.fontsCame++;
				this.#widths.clear();
				this.#changed();
			};
			this.#waits.set(coming, coming.then(done));
		}
		return false;
	}

	/** Waits until the fonts of these texts are here. `styles` are objects with `content`, `fontFamily`, `fontWeight` and `fontStyle`, such as `layer.settings.all()`. */
	async ready(styles) {
		await Promise.all(styles.map((style) => fonts.wait(fontOf(style, 16), `Hg ${everyCase(style.content)}`)));
	}

	/**
	 * How wide each text is in one line, in pixels of a frame `frameHeight` high: what the browser draws, not
	 * letters added up. `style` has `fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `letterSpacing`,
	 * `fontKerning` and `textCase`, as the settings of a text. `await ready([{ ...style, content }])` first: what is
	 * measured before its font is here is as wide as another font.
	 */
	widths(texts, style, frameHeight) {
		const px = ((style.fontSize ?? 15) * frameHeight) / SIZE_STEPS;
		this.#use(fontOf(style, px), style.letterSpacing ?? 0, style.fontKerning ?? "normal");
		return texts.map((text) => this.#width(cased(text, style.textCase)));
	}

	#use(font, spacing, kerning) {
		const ink = this.#ink;
		const key = `${font}|${spacing}|${kerning}`;
		if (key === this.#font) return;
		this.#font = key;
		ink.font = font;
		if ("letterSpacing" in ink) ink.letterSpacing = `${spacing}px`;
		if ("fontKerning" in ink) ink.fontKerning = kerningOf(kerning);
	}

	#width(text) {
		if (text === "") return 0;
		const key = `${this.#font}|${text}`;
		let w = this.#widths.get(key);
		if (w === undefined) {
			w = this.#ink.measureText(text).width;
			if (this.#widths.size > 8000) this.#widths.clear();
			this.#widths.set(key, w);
		}
		return w;
	}

	/**
	 * The picture of a text layer of the reader, as a source of the drawer: `{ image, slot, version, size }`.
	 * `block` is how large its letters stand in the frame, with their box: see `blockOf`. `frame` is the frame it stands in, `scale` how many pixels of the target one pixel of that frame is.
	 * The same object comes back while the text shows the same. While its font is on its way that is the picture the
	 * clip had before, or null when it had none.
	 */
	source(layer, frame, scale = 1) {
		if (!this.typedIn || layer.clip !== this.typedIn.clip) return this.#source(layer, layer, frame, scale);
		const { words } = this.typedIn;
		const source = this.#source(layer, words === null ? layer : saying(layer, words), frame, scale);
		const { x, y, turn, turnX, turnY, scaleX, scaleY } = layer.look;
		const entry = this.#of.get(layer);
		if (source && entry.made) this.#seen = { entry, isFlat: !turnX && !turnY, frame: [frame.width, frame.height], look: { x, y, turn, scaleX, scaleY } };
		return source;
	}

	/** A new frame is asked for. */
	begin() {
		this.#seen = null;
	}

	/**
	 * Where the letters of the text that somebody types in stood in the last frame: `{ says, rows, space, block, look, frame, version }`, or
	 * null when it was not in it. `rows` is null for one that runs along the frame or is turned in 3D. `rows` and `space` are those of rows-of.js and count, as `block`, from
	 * the place of the clip before its scale and its turn, which are in `look`. `version` is another one after each painting.
	 */
	get written() {
		const { entry, isFlat, frame, look } = this.#seen ?? {};
		if (!entry) return null;
		const { made, source } = entry;
		if (!isFlat || entry.style["ticker.at"] > STILL) return { says: made.says, rows: null };
		if (!made.rows) {
			this.#use(made.font, made.spacing, made.kerning);
			made.rows = rowsOf(made, (text) => this.#width(text), lettersOf);
			made.space = this.#width(" ");
		}
		return { says: made.says, rows: made.rows, space: made.space, block: source.block, look, frame, version: source.version };
	}

	/** `kept` is the layer whose picture it is, `layer` what it shows: the same one but while it is typed in. */
	#source(kept, layer, frame, scale) {
		let entry = this.#of.get(kept);
		if (!entry) this.#of.set(kept, (entry = newEntry()));
		const sharp = sharpOf(layer, scale);
		const { a, b } = this.#signOf(layer, frame, sharp);
		if (a === entry.a && b === entry.b && entry.canvas) return entry.source;
		const ready = this.#early.take(`${a} ${b}`, entry);
		if (ready) {
			this.#of.set(kept, ready);
			return ready.source;
		}
		const style = this.#styleOf(entry, layer);
		if (!this.#hasLetters(style, layer)) return entry.canvas && entry.clip === layer.clip ? entry.source : null;
		if (entry.clip !== layer.clip) this.firsts.push(`text ${layer.clip}`);
		entry.a = a;
		entry.b = b;
		entry.clip = layer.clip;
		this.#paint(entry, style, layer, frame, sharp);
		return entry.source;
	}

	/**
	 * The same for a text that shows soon: painted once, it waits until `source` is asked for it. Where it would have to be
	 * painted and `may` is false the answer is undefined.
	 */
	early(layer, frame, scale, may) {
		const sharp = sharpOf(layer, scale);
		const { a, b } = this.#signOf(layer, frame, sharp);
		const key = `${a} ${b}`;
		const found = this.#early.find(key);
		if (found) return found.source;
		if (!may) return undefined;
		const entry = newEntry();
		const style = this.#styleOf(entry, layer);
		if (!this.#hasLetters(style, layer)) return null;
		const into = this.#early.spare() ?? entry;
		Object.assign(into, { a, b, clip: layer.clip });
		this.#paint(into, style, layer, frame, sharp);
		this.#early.put(key, into);
		return into.source;
	}

	/** Lets go of what was painted early before `time`, by the clock of the page, and never shown. */
	letGoSoon(time) {
		this.#early.letGo(time);
	}

	#styleOf({ style }, layer) {
		for (const [name, rest] of SETTINGS) style[name] = layer.settings.get(name, rest);
		if (style["ticker.at"] > STILL) {
			style.content = `${String(style.content ?? "").trim().replace(/\s*\n\s*/g, `${GAP}•${GAP}`)}${GAP}•`;
			style.textAlign = "center";
			style["background.shape"] = "block";
		}
		return style;
	}

	/** Whether the font of all a text says is here; if not it is on its way. */
	#hasLetters(style, layer) {
		return this.has(style, everyCase([style.content, ...layer.words.map((word) => word.text)].join(" ")));
	}

	/** Two numbers that are others when the text shows something else. */
	#signOf(layer, frame, sharp) {
		const sign = this.#sign;
		sign.begin();
		const s = layer.settings;
		for (const [name, rest] of SETTINGS) sign.value(s.get(name, rest));
		sign.number(frame.width);
		sign.number(frame.height);
		sign.number(sharp);
		sign.number(this.fontsSeen);
		sign.number(this.isQuick ? 1 : 0);
		// Painted for who types in it, it knows where each word stands in all it says.
		sign.number(this.typedIn?.clip === layer.clip ? 1 : 0);
		sign.number(layer.typed);
		const now = layer.letters;
		if (now) {
			sign.value(now.kind);
			sign.value(now.motion);
			sign.number(now.share);
			sign.number(now.leaves ? 1 : 0);
			if (now.kind === "scramble") sign.number(now.step);
		}
		for (const word of layer.words) {
			sign.value(word.text);
			sign.number((word.isKey ? 1 : 0) + (word.isSpoken ? 2 : 0) + (word.isCut ? 4 : 0));
			sign.number(word.shown);
		}
		return sign;
	}

	/**
	 * Where the letters of a text stand, for one whose letters have a thickness (web/space): `{ size, spacing, letters,
	 * words, block }` in pixels of the frame from the place of the clip, y down, by the layout that a flat text is painted
	 * by. A letter is `{ text, font, kerning, x, y, width, word, narrow, grow, drop }`: `x` where its pen starts, `y` the
	 * middle of its line, `width` its room, `narrow` how much it is squeezed (1: not); a word is `{ x, y, grow, drop }`, its
	 * middle. `grow` and `drop` say how it comes in: how large, and how far under its place. Those that are not there yet
	 * have `grow` 0. A word of a script whose letters join is one letter. The same object comes back while the text shows
	 * the same. While its font is on its way that is the one the clip had before, or null when it had none.
	 */
	standing(layer, frame) {
		let entry = this.#standing.get(layer);
		if (!entry) this.#standing.set(layer, (entry = { a: -1, b: -1, style: {}, clip: null, answer: null }));
		const { a, b } = this.#signOf(layer, frame, 1);
		if (a === entry.a && b === entry.b && entry.answer) return entry.answer;
		const style = this.#styleOf(entry, layer);
		if (!this.#hasLetters(style, layer)) return entry.clip === layer.clip ? entry.answer : null;
		entry.a = a;
		entry.b = b;
		entry.clip = layer.clip;
		entry.answer = this.#stand(style, layer, frame);
		return entry.answer;
	}

	#stand(style, layer, frame) {
		const made = this.#layout(style, layer, frame);
		const { px, lines, shift } = made;
		const font = fontOf(style, px);
		const kerning = kerningOf(style.fontKerning);
		const pieces = new Map();
		for (const piece of this.#pieces(made, style, layer)) pieces.set(piece.nth === undefined ? piece.word : `${piece.word.index} ${piece.nth}`, piece);
		this.#use(font, made.spacing, style.fontKerning);
		const isTyped = made.typed < made.letters;
		const [letters, words] = [[], []];
		// A letter that comes in grows, in place of fading in.
		const coming = (piece) => ({ grow: piece ? piece.grow * piece.alpha * (piece.pen < 1 ? easeOut(piece.pen) : 1) : 0, drop: piece?.dy ?? 0 });
		for (const line of lines) {
			// More lines than one may stand above or below the place of the clip.
			const y = line.middle + shift;
			for (const word of line.words) {
				if (word.isCut || word.text === "") continue;
				const nth = words.length;
				const whole = pieces.get(word);
				const comesWhole = !isTyped && (layer.letters ? whole !== undefined : true);
				words.push({ x: word.x + word.width / 2, y, ...(comesWhole ? coming(whole) : { grow: 1, drop: 0 }) });
				const add = (text, x, width, how) => letters.push({ text, font, kerning, x, y, width, word: nth, narrow: 1, ...how });
				if (word.isJoined) {
					add(word.text, word.x, word.width, { grow: isTyped && made.typed < word.first + word.letters.length ? 0 : 1, drop: 0 });
					continue;
				}
				for (let i = 0; i < word.letters.length; i++) {
					const from = this.#width(word.letters.slice(0, i).join(""));
					const width = this.#width(word.letters.slice(0, i + 1).join("")) - from;
					const piece = pieces.get(`${word.index} ${i}`);
					const how = comesWhole ? { grow: 1, drop: 0 } : isTyped ? { grow: word.first + i < made.typed ? 1 : 0, drop: 0 } : coming(piece);
					// Another letter in its place stands where the flat text has it.
					add(piece?.text ?? word.letters[i], piece?.x ?? word.x + from, width, how);
				}
			}
		}
		const block = [0, 0, 0, 0];
		blockOf(made, 0, 0, block);
		return { size: px, spacing: made.spacing, letters, words, block };
	}

	/**
	 * A text kept inside a width, laid out as the editor before this one did, so that saved projects look the same: which
	 * words stand in each row, and the `share` of its size that it gets. A row that fits stays as it was typed. A longer one
	 * breaks between its words, and its last word does not stand alone when the one before fits beside it. With too many rows,
	 * or a word that is too wide, all of it gets smaller by fiftieths, down to half. Too long even then, it gets more rows, and
	 * only then smaller again, until they take no more than half of the frame: no word runs out of the picture.
	 */
	#inside(style, base, paragraphs, frame) {
		this.#use(fontOf(style, base), style.letterSpacing, style.fontKerning);
		const space = this.#width(" ");
		const wide = (words) => this.#width(words.map(({ text }) => text).join(" "));
		for (const word of paragraphs.flat()) word.width = this.#width(word.text);
		const most = style["fit.lines"] > 0 ? Math.max(Math.round(style["fit.lines"]), paragraphs.length) : Infinity;
		const inRoom = (room) => paragraphs.flatMap((words) => (wide(words) <= room ? [words] : wrapped(words.filter(({ text }) => text), Math.max(1, room), space, true)));
		// Measured in the full size: in a smaller one the width holds so much more, and the room in the box gets smaller too.
		const roomAt = (share) => style["fit.width"] / share - 2 * boxOf(style, 1).padX;
		for (let step = 0; step <= 25; step++) {
			const share = 1 - step / 50;
			const rows = inRoom(roomAt(share));
			if (rows.length <= most && rows.every((words) => wide(words) <= roomAt(share))) return { rows, share };
		}
		const holds = (share) => {
			const rows = inRoom(roomAt(share));
			return rows.every((words) => wide(words) <= roomAt(share)) && rows.length * style.lineHeight * base * share <= frame.height / 2;
		};
		const share = holds(0.5) ? 0.5 : (largest(LEAST, 0.5, holds) ?? LEAST);
		return { rows: inRoom(roomAt(share)), share };
	}

	/** Lines, words and their places, in pixels of the frame, from the middle of the block of text. */
	#layout(style, layer, frame) {
		const isCaption = layer.words.length > 0;
		const base = (style.fontSize * frame.height) / SIZE_STEPS;
		const keyScale = Math.max(1, style["caption.highlightScale"] || 1);
		// Paragraphs of words. A caption brings its words; a plain text is cut at its spaces.
		const paragraphs = [];
		const says = String(style.content ?? "");
		if (isCaption) {
			let next = 0;
			const rows = says.split("\n");
			// Where each of its words begins in all it says: only who types in it asks.
			const spots = this.typedIn?.clip === layer.clip ? [...says.matchAll(/\S+/g)] : [];
			for (let r = 0; r < rows.length; r++) {
				const count = r === rows.length - 1 ? layer.words.length - next : rows[r].split(/\s+/).filter(Boolean).length;
				const words = [];
				for (let i = 0; i < count && next < layer.words.length; i++, next++) {
					const w = layer.words[next];
					const { 0: raw = w.text ?? "", index: from = says.length } = spots[next] ?? [];
					words.push({ text: cased(w.text ?? "", style.textCase), raw, from, isKey: w.isKey, isSpoken: w.isSpoken, shown: w.shown, isCut: w.isCut, scale: w.isKey ? keyScale : 1 });
				}
				paragraphs.push(words);
			}
		} else {
			let from = 0;
			for (const row of says.split("\n"))
				paragraphs.push(
					row.split(" ").map((raw) => {
						const word = { text: cased(raw, style.textCase), raw, from, isKey: false, isSpoken: false, shown: 1, isCut: false, scale: 1 };
						from += raw.length + 1;
						return word;
					}),
				);
		}

		const fitWidth = !isCaption && style["fit.width"] > 0 ? style["fit.width"] : 0;
		const { rows, share: fitted } = fitWidth > 0 ? this.#inside(style, base, paragraphs, frame) : { rows: paragraphs, share: 1 };
		const limit = isCaption ? style["caption.maxWidth"] : 0;
		/** The lines at this share of the size. */
		const at = (share, limit) => {
			const px = base * share;
			const spacing = style.letterSpacing * share;
			this.#use(fontOf(style, px), spacing, style.fontKerning);
			const space = this.#width(" ") + (style["caption.wordSpacing"] || 0) * px;
			for (const word of rows.flat()) word.width = this.#width(word.text) * word.scale;
			return { share, px, spacing, space, lines: rows.flatMap((words) => wrapped(words, limit, space, style["caption.noOrphan"])).map((words) => ({ words })) };
		};
		let made = at(fitted, limit);
		if (isCaption) {
			// A caption keeps its size, but not one at which words of it lie outside of the frame. One that its clip makes smaller has more
			// room. A word that fills a line by itself counts as large as it gets while it is said, and when that is too wide it gets
			// some room beside it too.
			const room = Math.max(1, style["caption.room"]);
			const [wide, high] = [frame.width * room, frame.height * room];
			const most = style["caption.activeEnabled"] ? Math.max(1, style["caption.activeScale"] || 1) : 1;
			const isHigh = ({ lines, px }) => lines.reduce((sum, { words }) => sum + words.reduce((most, { scale }) => Math.max(most, scale), 1), 0) * style.lineHeight * px > high;
			const isWide = ({ lines, space }, longest) =>
				lines.some(({ words }) => words.reduce((sum, word, i) => sum + word.width * (words.length > 1 ? 1 : most) + (i ? space : 0), 0) > (words.length > 1 ? wide : longest));
			const isInside = (made) => !isHigh(made) && !isWide(made, wide * LONGEST);
			// Its lines break inside of the frame first: then it loses less of its size.
			if (isHigh(made) || isWide(made, wide)) {
				const inFrame = Math.min(limit, wide);
				made = at(largest(LEAST, 1, (share) => isInside(at(share, inFrame))) ?? LEAST, inFrame);
			}
		}
		const { share, px, spacing } = made;
		const metrics = this.#ink.measureText("Hg");
		const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent ?? px * 0.8;
		const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent ?? px * 0.2;
		// A line stands with what the browser calls the middle of its letters in the middle of its room: so far below that is its base line.
		this.#ink.textBaseline = "middle";
		const drop = ascent - (this.#ink.measureText("Hg").fontBoundingBoxAscent ?? ascent - px * 0.28);
		this.#ink.textBaseline = "alphabetic";

		// Places. A line's words keep the places the browser gives them in the whole line, where that can be asked. Those of a
		// caption stand each by itself, with a space between them.
		let width = 0;
		let height = 0;
		let index = 0;
		for (const line of made.lines) {
			const texts = line.words.map((w) => w.text);
			const whole = texts.join(" ");
			line.isRight = RIGHT_TO_LEFT.test(whole) && firstStrongIsRight(whole);
			line.isMixed = RIGHT_TO_LEFT.test(whole) && (line.isRight ? /[A-Za-z0-9]/.test(whole) : true);
			const isEven = !isCaption && line.words.every((w) => w.scale === 1) && !(style["caption.wordSpacing"] > 0);
			let x = 0;
			let prefix = "";
			line.grow = 1;
			for (let i = 0; i < line.words.length; i++) {
				const word = line.words[i];
				word.index = index++;
				word.line = line;
				line.grow = Math.max(line.grow, word.scale);
				if (isEven && !line.isMixed) {
					// Where the browser sets it in the whole line: the space before it may pull it closer.
					word.at = this.#width(prefix + word.text) - this.#width(word.text);
					prefix += `${word.text} `;
				} else {
					word.at = x;
					x += word.width + (i < line.words.length - 1 ? made.space : 0);
				}
			}
			line.width = isEven && !line.isMixed ? this.#width(whole) : x;
			// Marks, emoji and letters of another font can reach further up and down than this font says.
			const reach = this.#ink.measureText(whole);
			line.up = Math.max(ascent, reach.actualBoundingBoxAscent || 0) * line.grow;
			line.down = Math.max(descent, reach.actualBoundingBoxDescent || 0) * line.grow;
			if (line.isMixed) reorder(line, made.space);
			// As far as its letters really reach, for the lines under and through them.
			line.ink = [(reach.actualBoundingBoxAscent || 0) * line.grow, (reach.actualBoundingBoxDescent || 0) * line.grow];
			line.pitch = style.lineHeight * px * line.grow;
			line.top = height;
			line.middle = height + line.pitch / 2;
			height += line.pitch;
			width = Math.max(width, line.width);
		}
		// The place of the clip is the left edge of a text aligned to the left, the right edge of one to the right, and else its middle.
		const from = { left: 0, right: 1 }[style.textAlign] ?? 0.5;
		for (const line of made.lines) {
			line.left = -line.width * from;
			line.top -= height / 2;
			line.middle -= height / 2;
			line.base = line.middle + drop * line.grow;
			for (const word of line.words) {
				// Words of two sizes in one line stand middle on middle, and not on one base line.
				word.base = line.middle + drop * word.scale;
				// From the left edge of the block; a line from right to left counts from its right end.
				word.x = line.isRight && !line.isMixed ? line.left + line.width - word.at - word.width : line.left + word.at;
			}
		}
		// More lines than one grow up, down or both ways from where one line would stand.
		const box = boxOf(style, share);
		const grow = style["fit.grow"];
		// The other edge, that of the box too, stays where one line in the full size has it.
		const taller = height / 2 + box.padY - ((style.lineHeight * base) / 2 + boxOf(style, 1).padY);
		const shift = fitWidth > 0 && grow === "up" ? -taller : fitWidth > 0 && grow === "down" ? taller : 0;
		const inked = { says, font: fontOf(style, px), kerning: style.fontKerning, caseOf: (text) => cased(text, style.textCase), bump: style["caption.activeScale"] || 1 };
		return { ...inked, lines: made.lines, px, spacing, space: made.space, ascent, descent, box, left: -width * from, width, height, shift, isCaption, count: index };
	}

	/** `block` of the source of a text, without painting it: the same one while the text shows the same, null while its font is on its way. */
	block(layer, frame) {
		let entry = this.#blocks.get(layer);
		if (!entry) this.#blocks.set(layer, (entry = { a: -1, b: -1, style: {}, block: null }));
		const { a, b } = this.#signOf(layer, frame, 1);
		if (a === entry.a && b === entry.b && entry.block) return entry.block;
		const style = this.#styleOf(entry, layer);
		if (!this.#hasLetters(style, layer)) return null;
		const made = this.#layout(style, layer, frame);
		if (style["ticker.at"] > STILL) running(made, frame.width, style["ticker.at"], this.#width(GAP));
		Object.assign(entry, { a, b, block: [0, 0, 0, 0] });
		blockOf(made, made.box.padX, made.box.padY, entry.block);
		return entry.block;
	}

	#paint(entry, style, layer, frame, sharp) {
		const made = this.#layout(style, layer, frame);
		const { px, lines } = made;
		const runs = style["ticker.at"] > STILL ? running(made, frame.width, style["ticker.at"], this.#width(GAP)) : STANDS;
		const ringOf = (name) => (style[`stroke.${name}.widthPx`] > 0 ? style[`stroke.${name}.widthPx`] : (style[`stroke.${name}.width`] || 0) * px);
		const outer = ringOf("outer");
		const inner = ringOf("inner");
		const ring = Math.max(outer, inner);
		const hasBox = !!style["background.enabled"];
		const shape = style["background.shape"];
		const { padX, padY } = made.box;
		const shadowOn = style["shadow.opacity"] > 0;
		blockOf(made, padX, padY, entry.source.block);
		const now = layer.letters;
		// How far anything can reach out of the block: the picture is as much larger, the same on both sides, so
		// that its middle stays the place of the clip.
		const widest = lines.reduce((m, l) => l.words.reduce((n, w) => Math.max(n, w.width), m), 0);
		const swell = Math.max(style["caption.activeScale"] || 1, style["caption.revealPop"] || 1, now ? POP_PAST : 1) - 1;
		const tall = (made.ascent + made.descent) * lines.reduce((m, l) => Math.max(m, l.grow), 1);
		let reachX = ring + (swell * widest) / 2 + (now ? px * BLUR * 2 : 0) + px * CARET * 2;
		let reachY = ring + (swell * tall) / 2 + (now ? px * (RISE + BLUR * 2) : 0);
		if (hasBox) {
			const larger = shape === "word" ? (1 + swell) * lines.reduce((m, l) => Math.max(m, l.grow), 1) : 1;
			reachX = Math.max(reachX, padX * larger + Math.abs(style["background.offsetX"]) + (shape === "word" ? (swell * widest) / 2 : 0));
			reachY = Math.max(reachY, padY * larger + Math.abs(style["background.offsetY"]) + (shape === "word" ? (swell * tall) / 2 : 0));
		}
		if (shadowOn) {
			reachX += Math.abs(style["shadow.offsetX"]) + style["shadow.blur"] * 3;
			reachY += Math.abs(style["shadow.offsetY"]) + style["shadow.blur"] * 3;
		}
		const halfW = Math.max(-made.left, made.left + made.width) + reachX + 2;
		// A line under the letters lies below the lowest of them.
		const under = String(style.textDecoration).includes("underline") ? 2 * px * LINE : 0;
		const inkUp = lines.reduce((m, l) => Math.max(m, l.up - l.base, l.base + Math.max(l.down, under && l.ink[1] + under * l.grow)), made.height / 2);
		const halfH = inkUp + Math.abs(made.shift) + reachY + 2;
		let q = sharp;
		if (2 * halfW * q > MOST || 2 * halfH * q > MOST) q = Math.min(MOST / (2 * halfW), MOST / (2 * halfH));
		// Even, so that the place of the clip lies between two pixels and an edge at it is sharp.
		const w = 2 * Math.max(1, Math.min(MOST / 2, Math.ceil(halfW * q)));
		const h = 2 * Math.max(1, Math.min(MOST / 2, Math.ceil(halfH * q)));
		const { isQuick } = this;
		this.hasQuick ||= isQuick;
		const canvas = canvasFor(entry, isQuick, w, h);
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		if (!this.#scratches.has(isQuick)) this.#scratches.set(isQuick, makeCanvas(w, h));
		const scratch = this.#scratches.get(isQuick);
		if (scratch.width < w || scratch.height < h) {
			scratch.width = Math.max(scratch.width, w);
			scratch.height = Math.max(scratch.height, h);
		}
		const [main, ink] = [canvas, scratch].map((one) => penOf(one, isQuick));
		main.setTransform(1, 0, 0, 1, 0, 0);
		main.clearRect(0, 0, w, h);
		ink.setTransform(1, 0, 0, 1, 0, 0);
		ink.clearRect(0, 0, scratch.width, scratch.height);
		// Frame pixels from the place of the clip; the block may stand above or below it, or beside it.
		const place = (c) => c.setTransform(q, 0, 0, q, w / 2, h / 2 + made.shift * q);
		place(main);
		place(ink);
		ink.font = fontOf(style, px);
		if ("letterSpacing" in ink) ink.letterSpacing = `${made.spacing}px`;
		if ("fontKerning" in ink) ink.fontKerning = kerningOf(style.fontKerning);
		ink.textBaseline = "alphabetic";
		ink.lineJoin = "round";
		ink.lineCap = "round";

		const pieces = this.#pieces(made, style, layer);
		if (hasBox) this.#boxes(main, made, style, pieces, padX, padY);

		const block = { left: made.left, top: -made.height / 2, width: made.width, height: made.height };
		const paintOf = (css) => {
			if (!isGradient(css)) return css;
			// A long text at a large size is wider than a canvas can be: its colors are drawn smaller and stretched.
			const picture = gradientFor(css, Math.max(1, block.width), Math.max(1, block.height), MOST);
			if (!picture) return "#ffffff";
			const pattern = ink.createPattern(picture.canvas, "no-repeat");
			pattern.setTransform(new DOMMatrix([picture.across, 0, 0, picture.down, block.left, block.top]));
			return pattern;
		};
		const fill = paintOf(style.color);
		const keyFill = paintOf(style["caption.highlightColor"]);
		const nowFill = paintOf(style["caption.activeColor"]);
		const keyStays = style["caption.highlightStays"] === true;
		const isWhole = layer.typed >= 1 && !now && pieces.every((p) => p.alpha >= 1);

		// Outer ring, inner ring, then the letters, each over the whole text: no word's ring lies on its neighbour's letters.
		for (const pass of ["outer", "inner", "fill"]) {
			const wide = pass === "outer" ? outer : pass === "inner" ? inner : 0;
			if (pass !== "fill" && !(wide > 0)) continue;
			for (const along of runs) for (const p of pieces) {
				if (!(p.alpha > 0) || p.text === "" || !(p.pen > 0)) continue;
				ink.save();
				ink.globalAlpha = p.alpha;
				if (p.blur > 0 && "filter" in ink) ink.filter = `blur(${p.blur * q}px)`;
				ink.translate(p.cx + p.aside + along, p.cy + p.dy);
				ink.scale(p.grow, p.grow);
				ink.translate(-p.cx, -p.cy);
				ink.direction = p.isRight ? "rtl" : "ltr";
				ink.textAlign = p.isRight ? "right" : "left";
				if (p.size !== 1) ink.font = fontOf(style, px * p.size);
				const colour = p.word.isKey && (keyStays || !p.word.isSpoken) ? keyFill : p.word.isSpoken ? nowFill : fill;
				if (pass === "fill") {
					if (p.pen < 1) {
						// The pen draws the outline; the letters fill in after it.
						ink.strokeStyle = colour;
						ink.lineWidth = px * PEN;
						const drawn = p.pen * px * PEN_LENGTH * p.size;
						ink.setLineDash([drawn, px * PEN_LENGTH * p.size * 2]);
						ink.globalAlpha = p.alpha * (1 - filled(p.pen));
						if (p.maxWidth) ink.strokeText(p.text, p.x, p.base, p.maxWidth);
						else ink.strokeText(p.text, p.x, p.base);
						ink.setLineDash([]);
						ink.globalAlpha = p.alpha * filled(p.pen);
					}
					ink.fillStyle = colour;
					if (p.maxWidth) ink.fillText(p.text, p.x, p.base, p.maxWidth);
					else ink.fillText(p.text, p.x, p.base);
				} else if (p.pen > PEN_PART) {
					ink.globalAlpha = p.alpha * filled(p.pen);
					const whole = 2 * wide * (p.size === 1 ? 1 : p.size);
					const stroke = (share) => {
						ink.lineWidth = whole * share;
						if (p.maxWidth) ink.strokeText(p.text, p.x, p.base, p.maxWidth);
						else ink.strokeText(p.text, p.x, p.base);
					};
					ink.strokeStyle = style[`stroke.${pass}.color`];
					stroke(1);
					// A canvas names a colour that is not see-through as #rrggbb. Letters on their way in would show the rings through each other.
					const isSolid = ink.strokeStyle.startsWith("#");
					if (ink.globalAlpha >= 1 && (isSolid || pass === "outer"))
						for (const share of WITHIN) {
							// Nearer to its edge than a point it would make the edge itself darker, and a thin line in a small picture wider.
							if (((1 - share) * whole * p.grow * q) / 2 < 1) continue;
							if (!isSolid) {
								// What is there is taken away first, so that the ring stays as see-through as it is.
								ink.globalCompositeOperation = "destination-out";
								ink.strokeStyle = "#000";
								stroke(share);
								ink.globalCompositeOperation = "source-over";
								ink.strokeStyle = style[`stroke.${pass}.color`];
							}
							stroke(share);
						}
				}
				ink.restore();
			}
			// Lines under and through the letters, only while the text is whole; the caret, while it is typed.
			const decoration = String(style.textDecoration || "none");
			const bars = [];
			if (isWhole && decoration !== "none")
				for (const along of runs) for (const line of lines) {
					if (!line.words.length) continue;
					const thick = px * LINE * line.grow;
					if (decoration.includes("underline")) bars.push([line.left + along, line.base + line.ink[1] + thick, line.width, thick]);
					if (decoration.includes("line-through")) bars.push([line.left + along, line.base - line.ink[0] * THROUGH[0] + line.ink[1] * THROUGH[1] - thick, line.width, thick]);
				}
			const caret = this.#caret(made, style, layer, pieces);
			if (caret) bars.push(caret);
			for (const [x, y, wd, ht, alpha = 1] of bars) {
				ink.globalAlpha = alpha;
				if (pass === "fill") {
					ink.fillStyle = fill;
					ink.fillRect(x, y, wd, ht);
				} else {
					ink.strokeStyle = style[`stroke.${pass}.color`];
					ink.lineWidth = 2 * wide;
					ink.strokeRect(x, y, wd, ht);
				}
				ink.globalAlpha = 1;
			}
		}

		// One shadow of all of it, then all of it.
		main.setTransform(1, 0, 0, 1, 0, 0);
		if (shadowOn) {
			const far = w + 64;
			main.save();
			main.shadowColor = style["shadow.color"];
			main.globalAlpha = clamp01(style["shadow.opacity"]);
			main.shadowBlur = 2 * style["shadow.blur"] * q;
			main.shadowOffsetX = style["shadow.offsetX"] * q + far;
			main.shadowOffsetY = style["shadow.offsetY"] * q;
			main.drawImage(scratch, 0, 0, w, h, -far, 0, w, h);
			main.restore();
		}
		main.drawImage(scratch, 0, 0, w, h, 0, 0, w, h);

		this.painted++;
		const source = entry.source;
		source.image = canvas;
		source.version++;
		source.size[0] = w / q;
		source.size[1] = h / q;
		entry.made = made;
	}

	/**
	 * What is drawn, piece by piece: a word, part of a word that is typed so far, or one letter on its way in.
	 * Each has its text, its place, how see-through it is and how it is moved, grown or blurred.
	 */
	#pieces(made, style, layer) {
		const { lines, px } = made;
		const pieces = [];
		const now = layer.typed < 1 ? null : layer.letters;
		const popFrom = style["caption.revealPop"] || 1;
		const bump = style["caption.activeScale"] || 1;
		// Letters in reading order, for what is typed and for what comes letter by letter. A space is typed too, but
		// not the break of a line (measured). Cut words are not counted.
		let total = 0;
		for (const line of lines)
			for (const [i, word] of line.words.entries()) {
				word.letters = word.isCut ? [] : lettersOf(word.text);
				word.isJoined = JOINED.test(word.text);
				word.first = total;
				total += word.letters.length + (i === line.words.length - 1 || word.isCut ? 0 : 1);
			}
		made.letters = total;
		made.leaves = !!now?.leaves;
		const typed = layer.typed < 1 ? Math.floor(clamp01(layer.typed) * total + 1e-6) : total;
		made.typed = typed;
		// How many pieces come one by one, and which piece a letter belongs to.
		let units = 0;
		if (now) {
			const byWord = now.kind === "words";
			for (const line of lines) {
				// A line with letters from right to left comes as one piece.
				const lineUnit = line.isRight || line.isMixed ? units++ : -1;
				for (const word of line.words) {
					if (word.isCut) continue;
					if (lineUnit >= 0) word.unit = lineUnit;
					else if (byWord || word.isJoined) word.unit = units++;
					else {
						word.unit = units;
						units += word.letters.length;
					}
				}
			}
		}
		const turns = now?.kind === "write-on" ? PEN_TURNS : TURNS;
		const span = units > 1 ? Math.min(turns.most, Math.max(turns.least, turns.of / units)) : 1;
		// The share says how much of the text is there: when it leaves it goes from 1 to 0, and the first letter goes first.
		const gone = now?.leaves ? 1 - now.share : now?.share;
		const howFar = (unit) => clamp01((gone - (units > 1 ? (unit / (units - 1)) * (1 - span) : 0)) / span);
		for (const line of lines) {
			const { middle } = line;
			for (const word of line.words) {
				if (word.isCut || word.text === "") continue;
				const shown = easeOut(clamp01(word.shown));
				const reveal = popFrom + (1 - popFrom) * shown;
				const grown = (word.isSpoken ? bump : 1) * reveal;
				const whole = {
					word,
					text: word.text,
					x: line.isRight && !line.isMixed ? word.x + word.width : word.x,
					isRight: line.isRight && !line.isMixed ? true : RIGHT_TO_LEFT.test(word.text) && line.isMixed,
					base: word.base,
					size: word.scale,
					cx: word.x + word.width / 2,
					cy: middle,
					// How far a letter goes along when its whole word grows.
					aside: 0,
					dy: 0,
					grow: grown,
					alpha: shown,
					blur: 0,
					pen: 1,
					// How much of it is there, for the edge of its line's box, whatever it does on its way.
					there: shown,
					maxWidth: 0,
					left: word.x,
					width: word.width,
					// What its box goes by: of a word that comes letter by letter it is as large as the whole word at once,
					// and as far there as the letter that is furthest. It does not pop.
					box: { left: word.x, width: word.width, grow: grown, pop: reveal, alpha: shown, space: 0 },
				};
				if (whole.isRight && line.isMixed) whole.x = word.x + word.width;
				// What is typed so far.
				if (typed < total) {
					const have = typed - word.first;
					if (have <= 0) continue;
					if (have < word.letters.length) {
						if (line.isMixed) continue;
						whole.text = word.letters.slice(0, have).join("");
						this.#use(fontOf(style, px), made.spacing, style.fontKerning);
						whole.width = this.#width(whole.text) * word.scale;
						if (whole.isRight) whole.left = word.x + word.width - whole.width;
						whole.box.left = whole.left;
						whole.box.width = whole.width;
					} else if (line.isMixed && typed < line.words.reduce((m, w) => Math.max(m, w.first + w.letters.length), 0)) continue;
					// The space behind it is typed too.
					if (have > word.letters.length && word !== line.words.at(-1) && !whole.isRight) whole.box.space = made.space;
					pieces.push(whole);
					continue;
				}
				if (!now) {
					pieces.push(whole);
					continue;
				}
				// Piece by piece.
				const single = now.kind === "words" || word.isJoined || line.isRight || line.isMixed;
				const count = single ? 1 : word.letters.length;
				this.#use(fontOf(style, px), made.spacing, style.fontKerning);
				for (let i = 0; i < count; i++) {
					const far = howFar(word.unit + (single ? 0 : i));
					const here = now.leaves ? 1 - far : far;
					const piece = single ? whole : { ...whole, nth: i };
					if (!single) {
						const before = this.#width(word.letters.slice(0, i).join("")) * word.scale;
						const upTo = this.#width(word.letters.slice(0, i + 1).join("")) * word.scale;
						piece.text = word.letters[i];
						piece.x = word.x + before;
						piece.left = piece.x;
						piece.width = upTo - before;
						piece.cx = piece.x + piece.width / 2;
						piece.aside = (piece.cx - whole.cx) * (grown - 1);
					}
					const eased = easeOut(here);
					piece.there = shown * (single ? eased : 1 - (1 - here) ** 2);
					if (now.kind !== "scramble" && now.kind !== "write-on") whole.box.alpha = Math.max(i ? whole.box.alpha : 0, shown * eased);
					if (now.kind === "scramble") {
						// Another letter stands in its place until its turn has come; the turns are evenly spread.
						piece.alpha *= now.leaves ? eased : 1;
						const isTurned = now.leaves ? gone <= (word.unit + i) / units + 1e-6 : gone >= (word.unit + i + 1) / units - 1e-6;
						if (!isTurned && !single) {
							const pool = POOLS.find(([is]) => is.test(piece.text))?.[1] ?? line.words.flatMap((w) => w.letters).filter((l) => STRONG.test(l));
							if (pool.length) {
								// In the middle of the room of the letter it stands for, at its own width.
								piece.text = pool[(Math.imul(now.step * 2654435761 + (word.first + i) * 40503, 2246822519) >>> 8) % pool.length];
								piece.x = piece.cx - (this.#width(piece.text) * word.scale) / 2;
							}
						}
					} else if (now.kind === "write-on") {
						piece.pen = here;
					} else {
						// One that pops is all there long before it stands.
						piece.alpha *= now.motion === "pop" ? easeOut(Math.min(1, here * 2.5)) : eased;
						if (now.motion === "pop") piece.grow *= popped(here);
						else if (now.motion === "blur") piece.blur = px * BLUR * (1 - eased);
						else piece.dy = px * RISE * (1 - eased);
					}
					pieces.push(piece);
				}
			}
		}
		return pieces;
	}

	/** The caret of a text that is being typed: `[x, y, width, height, opacity]`, or nothing. */
	#caret(made, style, layer, pieces) {
		if (!style.typewriterCaret || !(layer.typed < 1)) return null;
		const { px } = made;
		const last = pieces[pieces.length - 1];
		let line = made.lines[0];
		let x = line ? (line.isRight ? line.left + line.width : line.left) : 0;
		if (last) {
			line = last.word.line;
			x = last.isRight ? last.left - px * CARET * 1.5 : last.left + last.width + px * CARET * 0.5;
		}
		if (!line || (last && !(last.alpha > 0))) return null;
		const top = line.base - made.ascent * 0.92 * line.grow;
		const tall = (made.ascent * 0.92 + made.descent * 0.6) * line.grow;
		if (!last) return [x, top, px * CARET, tall, 1];
		// It grows with a word that is being said.
		const { cx, cy, grow } = last;
		return [cx + (x - cx) * grow, cy + (top - cy) * grow, px * CARET * grow, tall * grow, last.alpha];
	}

	/** The boxes behind a text: one around all of it, one for each line, or one for each word. Where they overlap the colour is laid on once. */
	#boxes(main, made, style, pieces, padX, padY) {
		const shape = style["background.shape"];
		const dx = style["background.offsetX"];
		const dy = style["background.offsetY"];
		const rects = [];
		if (shape === "line" || shape === "word") {
			const byLine = new Map();
			/** The first word of each line that shows, null while it is still coming: until then the box holds all that shows. Where the edge was before a word that comes letter by letter, and how far that is. */
			const firsts = new Map();
			let [before, came] = [0, 0];
			for (const p of pieces) {
				if (!(p.alpha > 0)) continue;
				const line = p.word.line;
				const { left, width, grow: g, alpha, space } = p.box;
				if (shape === "word") {
					if (byLine.has(p.word)) continue;
					// As high as the word alone would have its line, beside a larger one too.
					const own = (line.pitch / line.grow) * p.word.scale * g;
					const middle = p.word.x + p.word.width / 2;
					byLine.set(p.word, [middle - (middle - left) * g, p.cy - own / 2, middle + (left + width - middle) * g, own, alpha, g * p.word.scale]);
				} else {
					// As high as the room of its line, so the boxes of two lines touch.
					const have = byLine.get(line);
					const right = p.left + p.width + space;
					if (!have) {
						// The first word pops with its box; the others only make it wider.
						const more = (p.width * (p.box.pop - 1)) / 2;
						byLine.set(line, [p.left - more, line.top, right + more, line.pitch, alpha]);
						firsts.set(line, p.there < 1 ? null : p.word);
						continue;
					}
					have[0] = Math.min(have[0], p.left);
					have[4] = Math.max(have[4], alpha);
					if (!firsts.get(line) || firsts.get(line) === p.word || made.leaves) have[2] = Math.max(have[2], right);
					else if (p.nth === undefined) have[2] += Math.max(0, right - have[2]) * p.there;
					else {
						// Letter by letter the edge goes on as far as the mean of the word's letters, each slowing down as it comes.
						if (p.nth === 0) [before, came] = [have[2], 0];
						came += p.there / p.word.letters.length;
						have[2] = before + (left + width - before) * came;
					}
				}
			}
			// The room around a word grows with it.
			for (const [left, top, right, tall, alpha, by = 1] of byLine.values()) rects.push([left - padX * by + dx, top - padY * by + dy, right - left + 2 * padX * by, tall + 2 * padY * by, alpha]);
		} else rects.push([made.left - padX + dx, -made.height / 2 - padY + dy, made.width + 2 * padX, made.height + 2 * padY, 1]);

		const { border } = made.box;
		const draw = (list, alpha) => {
			if (!list.length) return;
			main.save();
			main.globalAlpha = alpha;
			main.beginPath();
			for (const [x, y, w, h] of list) rounded(main, x, y, w, h, (style["background.cornerRadius"] / 100) * (Math.min(w, h) / 2));
			main.fillStyle = style["background.color"];
			main.fill("nonzero");
			if (border > 0) {
				// The line lies inside the edge of each box.
				main.beginPath();
				for (const [x, y, w, h] of list) {
					const inset = Math.min(border / 2, w / 2, h / 2);
					rounded(main, x + inset, y + inset, w - 2 * inset, h - 2 * inset, Math.max(0, (style["background.cornerRadius"] / 100) * (Math.min(w, h) / 2) - inset));
				}
				main.strokeStyle = style["background.borderColor"];
				main.lineWidth = Math.min(border, ...list.map(([, , w, h]) => Math.min(w, h)));
				main.stroke();
			}
			main.restore();
		};
		// Boxes that are all there are laid on as one shape; one that fades in with its word goes on by itself.
		draw(
			rects.filter((r) => r[4] >= 1),
			1,
		);
		for (const r of rects) if (r[4] < 1) draw([r], r[4]);
	}
}

/** A layer with other words, which are no caption's. */
function saying(layer, words) {
	const { settings } = layer;
	return { __proto__: layer, words: [], settings: { get: (name, rest) => (name === "content" ? words : settings.get(name, rest)) } };
}

function newEntry() {
	const entry = { a: -1, b: -1, style: {}, canvas: null, clip: null, source: { image: null, slot: null, version: 0, size: [1, 1], block: [0, 0, 0, 0] } };
	entry.source.slot = entry;
	return entry;
}

/** The next size of the ladder at or above the one on the screen: a text that grows is not painted for each frame. */
function sharpOf({ look }, scale) {
	const shown = scale * Math.max(Math.abs(look?.scaleX ?? 1), Math.abs(look?.scaleY ?? 1), 0.05);
	return LADDER ** Math.ceil(Math.log(shown) / Math.log(LADDER) - 1e-9);
}

/** How far the letters are filled in while `write-on` draws them. */
const filled = (pen) => easeOut(clamp01((pen - PEN_PART) / (1 - PEN_PART)));

/** How large a piece that pops is. */
function popped(here) {
	const at = clamp01(here) * (POP.length - 1);
	const i = Math.min(POP.length - 2, Math.floor(at));
	return POP[i] + (POP[i + 1] - POP[i]) * (at - i);
}

/** The largest share of the size, between these two, at which a text fits, found by halving the room eight times. Null when it fits at none. */
function largest(low, high, fits) {
	let best = null;
	for (let round = 0; round < 8; round++) {
		const middle = (low + high) / 2;
		if (fits(middle)) low = best = middle;
		else high = middle;
	}
	return best;
}

/** Words, each with its `width`, in rows of at most `limit` pixels, or in one when that is 0. With `isPaired` the last row has no single word when the one before it fits beside it. */
function wrapped(words, limit, space, isPaired) {
	const rows = [[]];
	let width = 0;
	for (const word of words) {
		const row = rows[rows.length - 1];
		const wider = row.length ? width + space + word.width : word.width;
		if (limit > 0 && row.length && wider > limit) rows.push([word]);
		else row.push(word);
		width = rows[rows.length - 1] === row ? wider : word.width;
	}
	const [before, last] = rows.slice(-2);
	if (isPaired && last?.length === 1 && before.length > 1) {
		const moved = before[before.length - 1];
		if (moved.width + space + last[0].width <= limit) last.unshift(before.pop());
	}
	return rows;
}

/** The room between a text and the edges of its box, and the line around it, in pixels of the frame. `fitted`: how much smaller the text is than its size says. */
function boxOf(style, fitted) {
	if (!style["background.enabled"]) return { padX: 0, padY: 0, border: 0 };
	const by = (style.fontSize * fitted) / BOX_SIZE;
	return { padX: style["background.paddingX"] * by, padY: style["background.paddingY"] * by, border: style["background.borderWidth"] * by };
}

function rounded(ink, x, y, w, h, r) {
	if (!(w > 0 && h > 0)) return;
	if (ink.roundRect) ink.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
	else ink.rect(x, y, w, h);
}

function firstStrongIsRight(text) {
	for (const letter of text) {
		if (RIGHT_TO_LEFT.test(letter)) return true;
		if (STRONG.test(letter)) return false;
	}
	return false;
}

/**
 * A line with both directions: words are set in the order they are read on the screen. In a line from right
 * to left the whole line is turned round, and each run of words from left to right is turned back.
 */
function reorder(line, space) {
	const words = line.words;
	const isRight = words.map((w) => RIGHT_TO_LEFT.test(w.text));
	// A word without letters of its own, such as a number or a dash, goes with the word before it.
	const seen = [];
	if (line.isRight) {
		let order = [...words.keys()].reverse();
		// Runs that read from left to right are turned back.
		const out = [];
		let run = [];
		for (const i of order) {
			if (!isRight[i]) run.unshift(i);
			else {
				out.push(...run, i);
				run = [];
			}
		}
		out.push(...run);
		order = out;
		seen.push(...order);
	} else {
		// In a line from left to right each run of words from right to left is turned round.
		let run = [];
		for (let i = 0; i < words.length; i++) {
			if (isRight[i]) run.unshift(i);
			else {
				seen.push(...run, i);
				run = [];
			}
		}
		seen.push(...run);
	}
	let x = 0;
	for (let k = 0; k < seen.length; k++) {
		const word = words[seen[k]];
		word.at = x;
		x += word.width + (k < seen.length - 1 ? space : 0);
	}
	line.width = x;
}

/**
 * A line that has run `at` pixels along a frame of `width`: how far from its place it stands each time it is in the
 * picture. From here on `made` is as wide as the frame, as a box behind it is.
 */
function running(made, width, at, gap) {
	const every = Math.max(made.width + gap, made.px);
	const first = (RUN_FROM - 0.5) * width - at;
	const out = [];
	for (let x = first - Math.ceil((first + width / 2) / every) * every; x < width / 2; x += every) out.push(x - made.left);
	made.left = -width / 2;
	made.width = width;
	return out;
}

/**
 * How large a text stands, in pixels of the frame, into `out`: the lines of its letters, or its box when it has one.
 * Rings and shadows reach further and do not count, nor how much of the text has come so far.
 */
function blockOf(made, padX, padY, out) {
	out[0] = made.width + 2 * padX;
	out[1] = made.height + 2 * padY;
	out[2] = made.left + made.width / 2;
	out[3] = made.shift;
}
