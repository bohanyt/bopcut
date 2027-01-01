// The part "bands" of a panel: an equalizer as a graph. Across is the pitch, up is how much louder. Each band is a point
// that is dragged; one that only cuts goes to the sides. The line is what the filters of the sound do (sound/voice.js).
// While the film plays, what is heard of the clip or the track stands behind it (sound/ear.js).
import { watchTones } from "./sound/ear.js";
import { shapesOf } from "./sound/voice.js";

const SVG = "http://www.w3.org/2000/svg";
const [WIDE, HIGH] = [240, 120];
/** The ends of the graph, in hertz and decibels. */
const [LOW, TOP, MOST] = [20, 20000, 24];
const OCTAVES = Math.log2(TOP / LOW);
/** The line is worked out for a sound of this rate. */
const RATE = 48000;
/** A press this near a point takes it, in points of the screen. */
const NEAR = 24;
/** What is heard is drawn from the one to the other, in decibels. */
const [QUIET, LOUD] = [-96, -12];
/** Most sounds have less of each octave than of the one below it: so much is given back, in decibels an octave from 1 kHz. */
const LEVELS = 3;
/** One press of an arrow key: a sixth of an octave, half a decibel. */
const STEP = [1 / 6, 0.5];

const cut = (value, low, high) => Math.min(high, Math.max(low, value));
const xOf = (hz) => (Math.log2(hz / LOW) / OCTAVES) * WIDE;
const hzAt = (x) => LOW * 2 ** ((x / WIDE) * OCTAVES);
const yOf = (db) => ((MOST - db) / (2 * MOST)) * HIGH;
const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};
const said = (hz, db) => [hz < 1000 ? `${Math.round(hz)} Hz` : `${Number((hz / 1000).toFixed(1))} kHz`, db === undefined ? "" : `${db > 0 ? "+" : ""}${Number(db.toFixed(1))} dB`].filter(Boolean).join("  ");

/** How many decibels louder filters make a pitch. */
export function louder(shapes, hz) {
	const turn = (2 * Math.PI * hz) / RATE;
	const [c, s, c2, s2] = [Math.cos(turn), Math.sin(turn), Math.cos(2 * turn), Math.sin(2 * turn)];
	let all = 1;
	for (const [b0, b1, b2, a1, a2] of shapes) all *= ((b0 + b1 * c + b2 * c2) ** 2 + (b1 * s + b2 * s2) ** 2) / ((1 + a1 * c + a2 * c2) ** 2 + (a1 * s + a2 * s2) ** 2);
	return 10 * Math.log10(Math.max(all, 1e-12));
}

/** The strengths of an analyser, in decibels, as an area `wide` and `high`. Each place has the strongest tone around it. Empty when all is quiet. */
export function tonesPath(strengths, perStrength, wide = WIDE, high = HIGH) {
	const placeOf = (x) => hzAt((x / wide) * WIDE) / perStrength;
	let path = "";
	let top = 0;
	for (let x = 0; x <= wide; x += 2) {
		const from = Math.min(strengths.length - 1, Math.max(1, Math.floor(placeOf(x - 1))));
		const to = Math.min(strengths.length - 1, Math.max(from, Math.ceil(placeOf(x + 1))));
		let most = -Infinity;
		for (let i = from; i <= to; i++) most = Math.max(most, strengths[i]);
		const share = cut((most + LEVELS * Math.log2(hzAt((x / wide) * WIDE) / 1000) - QUIET) / (LOUD - QUIET), 0, 1);
		top = Math.max(top, share);
		path += `L${x} ${(high * (1 - share)).toFixed(1)}`;
	}
	return top ? `M0 ${high}${path}V${high}Z` : "";
}

export function bandsPart(_, { hold, settle }) {
	const graph = draw("svg", { viewBox: `0 0 ${WIDE} ${HIGH}`, class: "graph wide" });
	const tones = draw("path", { class: "tones" });
	graph.append(tones);
	for (const [hz, name] of [[100, "100"], [1000, "1k"], [10000, "10k"]]) {
		graph.append(draw("path", { class: "grid", d: `M${xOf(hz)} 0V${HIGH}` }));
		graph.append(Object.assign(draw("text", { class: "end", x: xOf(hz) + 3, y: HIGH - 4 }), { textContent: name }));
	}
	for (const db of [12, 0, -12]) graph.append(draw("path", { class: db ? "grid" : "grid level", d: `M0 ${yOf(db)}H${WIDE}` }));
	const line = draw("path", { class: "line" });
	const dots = draw("g");
	const says = draw("text", { class: "says", "text-anchor": "middle" });
	graph.append(line, dots, says);
	const element = Object.assign(document.createElement("div"), { className: "curve bands" });
	element.append(graph);

	let part = null;
	let strengths = new Float32Array(0);
	let isDrawn = false;
	watchTones({
		element,
		of: () => (part?.clip ? ["clip", part.clip] : ["track", part?.track]),
		draw(node) {
			// A folded one waits until it is seen.
			const shows = !!node && graph.checkVisibility();
			if (!shows && !isDrawn) return;
			isDrawn = shows;
			if (!shows) return tones.setAttribute("d", "");
			if (strengths.length !== node.frequencyBinCount) strengths = new Float32Array(node.frequencyBinCount);
			node.getFloatFrequencyData(strengths);
			tones.setAttribute("d", tonesPath(strengths, node.context.sampleRate / node.fftSize));
		},
	});
	let values = {};
	/** The band that is dragged: its place in the list, where the pointer took it, and where it was. */
	let drag = null;

	const hzOf = ({ name }) => values[`${name}Hz`];
	const dbOf = ({ name, cuts }) => (cuts ? undefined : values[`${name}Db`]);
	const spot = (band) => [xOf(hzOf(band)), yOf(dbOf(band) ?? 0)];

	function show() {
		const shapes = shapesOf(values, RATE);
		let path = "";
		for (let x = 0; x <= WIDE; x += 2) path += `${x ? "L" : "M"}${x} ${yOf(cut(louder(shapes, hzAt(x)), -MOST, MOST)).toFixed(1)}`;
		line.setAttribute("d", path);
		while (dots.childElementCount > part.bands.length) dots.lastChild.remove();
		while (dots.childElementCount < part.bands.length) dots.append(draw("circle", { r: 5, tabindex: 0, role: "slider" }));
		part.bands.forEach((band, i) => {
			const [x, y] = spot(band);
			const dot = dots.children[i];
			dot.dataset.band = band.name;
			dot.setAttribute("cx", x);
			dot.setAttribute("cy", y);
			dot.setAttribute("aria-label", band.label);
			dot.setAttribute("aria-valuenow", dbOf(band) ?? Math.round(hzOf(band)));
			dot.setAttribute("aria-valuetext", said(hzOf(band), dbOf(band)));
		});
		sayOf(drag ? drag.i : [...dots.children].indexOf(document.activeElement));
	}
	/** Writes over a point which one it is and where, or nothing for -1. */
	function sayOf(i) {
		const band = part.bands[i];
		says.textContent = band ? `${band.label}  ${said(hzOf(band), dbOf(band))}` : "";
		if (!band) return;
		const [x, y] = spot(band);
		const half = says.getComputedTextLength() / 2 + 2;
		says.setAttribute("x", cut(x, half, Math.max(half, WIDE - half)));
		says.setAttribute("y", y < 24 ? y + 20 : y - 10);
	}
	function put(band, hz, db) {
		values[`${band.name}Hz`] = Math.round(cut(hz, LOW, TOP));
		if (!band.cuts) values[`${band.name}Db`] = Number(cut(db, -MOST, MOST).toFixed(1));
	}
	const written = (band) => [hzOf(band), dbOf(band)].filter((one) => one !== undefined).join(" ");
	const isOff = () => element.ariaDisabled === "true";
	/** The point nearest to the pointer, or -1 when none is near. */
	function near(event) {
		const { left, top, width, height } = graph.getBoundingClientRect();
		const far = part.bands.map((band) => {
			const [x, y] = spot(band);
			return Math.hypot(left + (x / WIDE) * width - event.clientX, top + (y / HIGH) * height - event.clientY);
		});
		const i = far.indexOf(Math.min(...far));
		return far[i] < NEAR ? i : -1;
	}

	graph.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || isOff()) return;
		event.preventDefault();
		const i = near(event);
		if (i < 0) return;
		const band = part.bands[i];
		drag = { i, x: event.clientX, y: event.clientY, hz: hzOf(band), db: dbOf(band), changed: false };
		graph.setPointerCapture(event.pointerId);
		dots.children[i].focus({ preventScroll: true });
		sayOf(i);
	});
	graph.addEventListener("pointermove", (event) => {
		if (!drag) return sayOf(near(event));
		const { width, height } = graph.getBoundingClientRect();
		const band = part.bands[drag.i];
		put(band, hzAt(xOf(drag.hz) + ((event.clientX - drag.x) / width) * WIDE), drag.db - ((event.clientY - drag.y) / height) * 2 * MOST);
		drag.changed = true;
		show();
		hold(band.key, written(band));
	});
	for (const kind of ["pointerup", "pointercancel"])
		graph.addEventListener(kind, () => {
			const was = drag;
			drag = null;
			if (was?.changed) settle(part.bands[was.i].key, written(part.bands[was.i]));
		});
	graph.addEventListener("pointerleave", () => drag || sayOf(-1));
	// Flat again.
	graph.addEventListener("dblclick", (event) => {
		const band = part.bands[near(event)];
		if (!band || band.cuts || isOff() || !dbOf(band)) return;
		put(band, hzOf(band), 0);
		show();
		settle(band.key, written(band));
	});
	graph.addEventListener("keydown", (event) => {
		const i = [...dots.children].indexOf(event.target);
		if (i < 0 || isOff() || event.ctrlKey || event.metaKey || event.altKey) return;
		const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
		if (!step) return;
		event.preventDefault();
		event.stopPropagation();
		const band = part.bands[i];
		if (band.cuts && step[1]) return;
		put(band, hzOf(band) * 2 ** (step[0] * STEP[0]), dbOf(band) + step[1] * STEP[1]);
		show();
		settle(band.key, written(band));
	});
	graph.addEventListener("focusout", () => drag || sayOf(-1));

	return {
		element,
		set(next) {
			graph.setAttribute("aria-label", next.label);
			element.ariaDisabled = next.on === false ? "true" : null;
			// What is dragged is ahead of what the project says.
			if (drag) return;
			part = next;
			values = { ...next.values };
			show();
		},
	};
}
