// The loudness meter beside the preview: two bars, and the loudness of the last three seconds, of all that played and the
// highest peak. `MeterView` has what it shows; `Meter` puts it on the page and listens to a mix.

import { afresh, drop, loudnessMeter, ready } from "./sound.js";

/** Decibels from the foot of a bar to its top. */
const HIGH = 48;
/** So many messages, ten a second, a number stays: faster nobody can read it. */
const STAYS = 5;
const NONE = "–";

const height = (level) => (level > 0 ? Math.max(0, Math.min(1, 1 + (20 * Math.log10(level)) / HIGH)) : 0);
const written = (decibels) => (decibels === null || decibels === undefined ? NONE : `${decibels > 0.049 ? "+" : ""}${(Math.round(decibels * 10) / 10 || 0).toFixed(1)}`);

export class MeterView {
	#plays = false;
	#since = 0;
	/** The highest peak when somebody pressed the warning away. */
	#pressed = false;

	constructor() {
		this.#clear();
	}

	#clear() {
		/** `sides` from 0 to 1. `over` is true once it went above what a file can hold, until it is pressed. */
		this.shown = { short: NONE, whole: NONE, peak: NONE, sides: [0, 0], over: false };
		this.#since = 0;
		this.#pressed = false;
	}

	/** It plays from now on: what was heard before is forgotten. */
	play() {
		this.#clear();
		this.#plays = true;
	}

	/** It stopped. How loud it was as a whole stays, to be read. */
	stop() {
		this.#plays = false;
		this.shown = { ...this.shown, short: NONE, sides: [0, 0] };
	}

	press() {
		this.#pressed = true;
		this.shown = { ...this.shown, over: false };
	}

	/** What `loudnessMeter` says. */
	hear({ short, whole, peak, sides }) {
		if (!this.#plays) return;
		const now = { ...this.shown, sides: sides.map(height) };
		// Only a peak that is new counts after a press.
		if (peak > 0 && !this.#pressed) now.over = true;
		if (this.#pressed && Math.max(...sides) > 1) [now.over, this.#pressed] = [true, false];
		if (this.#since++ % STAYS === 0) Object.assign(now, { short: written(short), whole: written(whole), peak: written(peak) });
		this.shown = now;
	}
}

const WORDS = {
	en: { name: "Loudness", short: "3 s", whole: "Whole", peak: "Peak", over: "Too loud: it breaks. Press to forget it." },
	id: { name: "Kerasnya suara", short: "3 dtk", whole: "Semua", peak: "Puncak", over: "Terlalu keras: suaranya pecah. Tekan untuk melupakannya." },
};

/** The meter as an element of the page. It listens only while it is there. */
export class Meter {
	#node = null;
	#view = new MeterView();
	#parts = {};

	constructor(parent, { language = "en" } = {}) {
		const words = WORDS[language] ?? WORDS.en;
		const make = (tag, className, inside) => {
			const one = Object.assign(document.createElement(tag), { className });
			inside.append(one);
			return one;
		};
		this.element = make("button", "meter", parent);
		this.element.type = "button";
		this.element.setAttribute("aria-label", words.name);
		this.element.addEventListener("click", () => {
			this.#view.press();
			this.#draw();
		});
		const bars = make("span", "meter-bars", this.element);
		this.#parts.sides = [make("i", "meter-side", bars), make("i", "meter-side", bars)];
		for (const key of ["short", "whole", "peak"]) {
			const row = make("span", "meter-row", this.element);
			make("small", "", row).textContent = words[key];
			this.#parts[key] = make("b", "", row);
		}
		this.words = words;
		this.#draw();
	}

	/** Listens to `mix`, a node of `context` that has everything as it is heard. */
	async listen(context, mix) {
		this.deaf();
		await ready(context);
		this.#node = loudnessMeter(context, (now) => {
			this.#view.hear(now);
			this.#draw();
		});
		mix.connect(this.#node);
	}

	deaf() {
		if (this.#node) drop(this.#node);
		this.#node = null;
	}

	play() {
		if (this.#node) afresh(this.#node);
		this.#view.play();
		this.#draw();
	}

	stop() {
		this.#view.stop();
		this.#draw();
	}

	get shown() {
		return this.#view.shown;
	}

	#draw() {
		const { sides, over } = this.shown;
		const { sides: bars, ...rows } = this.#parts;
		for (const [key, row] of Object.entries(rows)) if (row.textContent !== this.shown[key]) row.textContent = this.shown[key];
		sides.forEach((share, i) => bars[i].style.setProperty("--level", share.toFixed(3)));
		this.element.classList.toggle("over", over);
		this.element.title = over ? this.words.over : "";
	}
}
