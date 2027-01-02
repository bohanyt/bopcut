// The fonts of the texts: those that come with the editor, a person's own of this project, and what the computer
// has. A font is fetched when a text or a list needs its letters, never before, and from the editor's own server alone.
//
//   const wait = fonts.wait(`16px "Anton"`, "HELLO");   // null: the letters are here, or can't come
//   fonts.own([{ id, family, weight, italic, url }]);    // the project's own files, again whenever there are others
//   fonts.here();                                        // ["My Pen", "Georgia"]: what is here besides the editor's
//   fonts.instead("Roboto");                             // "Arial" when Roboto is not here, else null
//   const release = fonts.keep(familiesIn(text));        // what is drawn in these stays as it is until release()

import { SHIPPED } from "./list.js";

/** What a text of a font that is not here is drawn in. */
export const PLAIN = "Arial";
/** A font that has not come after so many milliseconds counts as one that can't come. */
const LONGEST = 30_000;
/** Fonts that come with Windows, macOS, Android or Linux: those a computer has are offered on it. */
export const USUAL = ["Arial Black", "Avenir Next", "Bahnschrift", "Calibri", "Cambria", "Comic Sans MS", "Consolas", "Courier New", "DejaVu Sans", "Futura", "Georgia", "Helvetica Neue", "Impact", "Noto Sans", "Roboto", "Segoe UI", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana"];
/** Those of them that Google Fonts has too: a computer without them can have them fetched (server/fonts.js). */
export const FETCHED = ["Noto Sans", "Roboto"];
/** Letters whose widths differ in any two fonts. */
const PROBE = "mmMWQ@il1.,agRS";

/** Families of the editor that have one weight, here as anywhere: a bold one is made by the browser. */
const ONE_WEIGHT = ["Anton", "Bebas Neue", "Luckiest Guy"];

/** Whether a font comes with the editor in just this weight (a number, or [from, to]) and slant, or has no other. */
export const comesAs = ({ family, weight = 400, italic = false }) => {
	const all = SHIPPED.filter(([name]) => keyOf(name) === keyOf(family));
	return all.some(([name, has, style]) => ONE_WEIGHT.includes(name) || (has === weight && (style === "italic") === !!italic));
};

const keyOf = (family) => String(family).trim().toLowerCase();

/** The families that the texts of a project name, each once. `text` is the project as it is saved. */
export const familiesIn = (text) => [...new Set([...(text ?? "").matchAll(/"fontFamily":("(?:[^"\\]|\\.)*")/g)].map(([, family]) => JSON.parse(family)).filter((family) => family.trim()))];

export class Fonts {
	#set;
	/** The names of the families that come with the editor. */
	shipped = [...new Set(SHIPPED.map(([family]) => family))];
	#shipped = new Set(this.shipped.map(keyOf));
	/** The project's own: `{ family, face, is }` by the id of the file. */
	#own = new Map();
	/** The own ones as they were told last, and the families that stay as they are for now, a set for each who asked. */
	#told = [];
	#kept = new Set();
	/** What was asked for and is settled: these letters of this font are here, or can't come. */
	#settled = new Set();
	/** What is on its way, by the same words. */
	#coming = new Map();
	#listeners = new Set();
	/** How each face is made: one whose file did not come never asks for it again. */
	#made = new Map();
	#installed = new Map();
	#ink = null;

	constructor(set) {
		this.#set = set;
		if (!set) return;
		for (const [family, weight, style, file, unicodeRange] of SHIPPED) {
			this.#add(() => new FontFace(family, `url("${new URL(file, import.meta.url)}")`, { weight: String(weight), style, unicodeRange, display: "swap" }));
		}
	}

	#add(make) {
		const face = make();
		this.#made.set(face, make);
		this.#set.add(face);
		return face;
	}

	/** The server is heard again: what it could not send meanwhile is fetched when a text needs it. */
	again() {
		if (!this.#set) return;
		let isOther = false;
		for (const [face, make] of [...this.#made]) {
			if (face.status !== "error" || this.isKept(face.family.replace(/^["']|["']$/g, ""))) continue;
			this.#set.delete(face);
			this.#made.delete(face);
			const other = this.#add(make);
			for (const one of this.#own.values()) if (one.face === face) one.face = other;
			isOther = true;
		}
		if (isOther) this.#tellOthers();
	}

	#tellOthers() {
		this.#settled.clear();
		for (const told of [...this.#listeners]) told();
	}

	/** Calls `told()` when there are other own fonts: a text drawn before can look different now. Answers a function that ends it. */
	onOthers(told) {
		this.#listeners.add(told);
		return () => this.#listeners.delete(told);
	}

	/** Takes the project's own fonts. `family`, `weight` (400, or [100, 900] of a font that has all between) and `italic` are what the file says of itself. */
	own(list) {
		if (!this.#set) return;
		this.#told = list;
		const now = new Map(list.map((one) => [one.id, one]));
		let isOther = false;
		for (const [id, { family, face, is }] of this.#own) {
			if (this.isKept(family)) continue;
			if (now.has(id) && is === JSON.stringify(now.get(id))) continue;
			this.#set.delete(face);
			this.#made.delete(face);
			this.#own.delete(id);
			isOther = true;
		}
		for (const [id, one] of now) {
			if (this.#own.has(id) || this.isKept(one.family)) continue;
			// The name as it is, "20th Century" too: the browser puts the quotes itself, and any here would be part of it.
			const face = this.#add(() => new FontFace(one.family, `url(${JSON.stringify(one.url)})`, { weight: [one.weight ?? 400].flat().join(" "), style: one.italic ? "italic" : "normal", display: "swap" }));
			this.#own.set(id, { family: one.family, face, is: JSON.stringify(one) });
			isOther = true;
		}
		if (isOther) this.#tellOthers();
	}

	/**
	 * Keeps these families as they are, here or not, until the answer is called: a film that is being written would change
	 * in its middle when a font arrives. Others come and go meanwhile.
	 */
	keep(families) {
		const kept = new Set(families.map(keyOf));
		this.#kept.add(kept);
		return () => {
			if (this.#kept.delete(kept)) this.own(this.#told);
		};
	}

	/** Whether another font for this family has to wait. */
	isKept(family) {
		return [...this.#kept].some((kept) => kept.has(keyOf(family)));
	}

	/**
	 * A promise that ends when the letters of `text` in `font`, a font as CSS writes it, are here or can't come;
	 * null when that is so already. Before that nobody should draw them: the browser would take another font.
	 */
	wait(font, text) {
		if (!this.#set) return null;
		const key = `${font}|${text}`;
		if (this.#settled.has(key)) return null;
		let wait = this.#coming.get(key);
		if (wait) return wait;
		if (this.#settled.size > 20_000) this.#settled.clear();
		if (this.#set.check(font, text)) {
			this.#settled.add(key);
			return null;
		}
		let clock;
		const late = new Promise((done) => {
			clock = setTimeout(done, LONGEST);
		});
		wait = Promise.race([this.#set.load(font, text).catch(() => []), late]).then(() => {
			clearTimeout(clock);
			this.#coming.delete(key);
			this.#settled.add(key);
		});
		this.#coming.set(key, wait);
		return wait;
	}

	/** Whether the computer itself has this family: its letters are as wide as those of no plain font. */
	#isInstalled(family) {
		const key = keyOf(family);
		let has = this.#installed.get(key);
		if (has === undefined) {
			this.#ink ??= new OffscreenCanvas(1, 1).getContext("2d");
			const wide = (font) => {
				this.#ink.font = `40px ${font}`;
				return this.#ink.measureText(PROBE).width;
			};
			const name = JSON.stringify(family.replace(/["\\]/g, ""));
			has = ["monospace", "serif"].some((plain) => wide(`${name}, ${plain}`) !== wide(plain));
			this.#installed.set(key, has);
		}
		return has;
	}

	/** The families besides those of the editor that are here: the project's own, then usual ones and `more` that the computer has. */
	here(more = []) {
		const out = new Map([...this.#own.values()].map(({ family }) => [keyOf(family), family]));
		for (const family of [...USUAL, ...more].sort()) if (!out.has(keyOf(family)) && !this.#shipped.has(keyOf(family)) && this.#isInstalled(family)) out.set(keyOf(family), family);
		return [...out.values()];
	}

	/** Null when the letters of this family are drawn in it, else the font they are drawn in. */
	instead(family) {
		const key = keyOf(family);
		const isOurs = this.#shipped.has(key) || [...this.#own.values()].some((one) => keyOf(one.family) === key);
		const now = isOurs ? [...(this.#set ?? [])].filter((face) => keyOf(face.family.replace(/^["']|["']$/g, "")) === key).map(({ status }) => status) : [];
		// Only the files whose letters are needed are fetched: the others say nothing.
		const isBroken = now.includes("error") && !now.includes("loaded");
		if (isOurs ? !isBroken : this.#isInstalled(family)) return null;
		return this.#isInstalled(PLAIN) ? PLAIN : "the plain font of this computer";
	}
}

/** The fonts of this page, or of this worker. */
export const fonts = new Fonts(typeof document !== "undefined" ? document.fonts : typeof self !== "undefined" ? self.fonts : null);
