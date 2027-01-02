// The drawings on buttons that show no words: drawn here, sixteen points wide, in the colour of the text.
import { ICONS } from "./icons.js";

const NS = "http://www.w3.org/2000/svg";

const MAGNET = "M3 3h3v4.6a2 2 0 0 0 4 0V3h3v4.6a5 5 0 0 1-10 0zM3 5.4h3M10 5.4h3";
/** Two clips that go to each other. */
const GAP = "M1.5 4.5h3v7h-3zM11.5 4.5h3v7h-3zM6 6.4 7.5 8 6 9.6M10 6.4 8.5 8 10 9.6";
/** Off: a line through it. */
const SLASH = "M2 14 14 2";

/** Lines of each sign; `fill` is drawn full, `dash` is what a tool takes away. */
const SIGNS = {
	menu: { line: "M2.5 4.5h11M2.5 8h11M2.5 11.5h11" },
	gear: {
		line: "M2.5 5h4.6M10.9 5h2.6M2.5 11h1.6M7.9 11h5.6M9 3.1a1.9 1.9 0 1 0 0 3.8a1.9 1.9 0 1 0 0-3.8M6 9.1a1.9 1.9 0 1 0 0 3.8a1.9 1.9 0 1 0 0-3.8",
	},
	play: { fill: "M5 3.2v9.6l8-4.8z" },
	pause: { fill: "M4.5 3.5h2.5v9h-2.5zM9 3.5h2.5v9H9z" },
	keyframe: { line: "M8 2.6 13.4 8 8 13.4 2.6 8z" },
	"wave-line": { line: "M1.8 8C3.3 3.4 5 3.4 6.4 8s3.1 4.6 4.6 0 2.7-3.7 3.4-2" },
	halves: { line: "M4 2.5h8A1.5 1.5 0 0 1 13.5 4v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5zM2.5 8h11" },
	split: { line: "M8 1.5v13M5.5 5H2.5v6h3M10.5 5h3v6h-3" },
	"delete-left": { line: "M8 1.5v13M10.5 5h3v6h-3", dash: "M5.5 5H2.5v6h3" },
	"delete-right": { line: "M8 1.5v13M5.5 5H2.5v6h3", dash: "M10.5 5h3v6h-3" },
	select: { line: "M4.5 2.5v10l2.6-2.6 1.7 3.6 1.6-.8-1.7-3.5h3.6z" },
	roll: { line: "M8 2v12M5.6 5.4 3 8l2.6 2.6M10.4 5.4 13 8l-2.6 2.6" },
	slip: { line: "M2.5 3v10M13.5 3v10M6.6 5.9 4.6 8l2 2.1M9.4 5.9l2 2.1-2 2.1M4.8 8h6.4" },
	slide: { line: "M5 4.5h6v7H5zM2.8 6.4 1.2 8l1.6 1.6M13.2 6.4 14.8 8l-1.6 1.6" },
	delete: {
		line: "M3 4.5h10M6.5 4.5V3h3v1.5M4.4 4.5l.6 8.5h6l.6-8.5M6.9 7v3.5M9.1 7v3.5",
	},
	snap: { line: MAGNET },
	"snap-off": { line: MAGNET + SLASH },
	"close-gaps": { line: GAP },
	"close-gaps-off": { line: GAP + SLASH },
	note: { line: "M4.5 2.5h7v8.2L8 13.5l-3.5-2.8z" },
	range: { line: "M3 3v10M13 3v10M3 8h10" },
	undo: { line: "M5.5 3.2 2.5 6.2l3 3M2.5 6.2H9.2a3.4 3.4 0 0 1 0 6.8H6" },
	redo: { line: "M10.5 3.2l3 3-3 3M13.5 6.2H6.8a3.4 3.4 0 0 0 0 6.8H10" },
	"zoom-in": {
		line: "M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9M10.3 10.3 13.8 13.8M5 7h4M7 5v4",
	},
	"zoom-out": {
		line: "M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9M10.3 10.3 13.8 13.8M5 7h4",
	},
	view: { line: "M2.5 3.5h11v7.5h-11zM5.5 13.5h5" },
	add: { line: "M8 3.5v9M3.5 8h9" },
	pick: { line: "M8 1.8v3.4M8 10.8v3.4M1.8 8h3.4M10.8 8h3.4M8 7.9v0.2" },
	"draw-box": { line: "M2.5 3.8h11v8.4h-11z" },
	"draw-circle": { line: "M8 2.8a5.2 5.2 0 1 0 0 10.4a5.2 5.2 0 1 0 0-10.4" },
	"draw-arrow": { line: "M3 13 12.8 3.2M7 3.2h5.8V9" },
	"draw-blur": { line: "M2.5 3.5h11v9h-11zM5 6.2h.01M8 6.2h.01M11 6.2h.01M5 9.8h.01M8 9.8h.01M11 9.8h.01" },
	"draw-underline": { line: "M4.5 2.5v4a3.5 3.5 0 0 0 7 0v-4M2.8 13.2h10.4" },
	key: { line: "M8 3.6 12.4 8 8 12.4 3.6 8z" },
	search: { line: "M7 2.8a4.2 4.2 0 1 0 0 8.4a4.2 4.2 0 1 0 0-8.4M10.2 10.2 13.4 13.4" },
	sound: { line: "M2.5 7v2M5.2 4.5v7M8 2.5v11M10.8 5v6M13.5 7v2" },
	image: { line: "M2.5 3.5h11v9h-11zM2.8 11l3.2-3.4 2.4 2.4 1.8-1.7 3 2.9M10.4 5.6v.6" },
	film: { line: "M2.5 4h11v8h-11zM5.2 4v8M10.8 4v8" },
	folder: { line: "M2.5 12.5v-9h3.8l1.4 1.7h5.8v7.3z" },
	back: { line: "M7 4.2 3.2 8 7 11.8M3.4 8h9.4" },
	model: { line: "M8 2 13.2 5v6L8 14 2.8 11V5zM2.8 5 8 8l5.2-3M8 8v6" },
	effect: { line: "M8 2.4 9.5 6.5 13.6 8 9.5 9.5 8 13.6 6.5 9.5 2.4 8 6.5 6.5z" },
	next: { line: "M6.2 4l4 4-4 4" },
	rename: { line: "M3 13l.7-3 6.8-6.8 2.3 2.3L6 12.3zM9 4.7 11.3 7" },
	save: { line: "M8 2.5v7.3M5 7l3 3 3-3M3 13h10" },
	close: { line: "M4 4l8 8M12 4l-8 8" },
	check: { line: "M3.5 8.5 6.5 11.5 12.5 4.5" },
	reset: { line: "M3.2 8.4a4.9 4.9 0 1 0 1.3-3.7M3 2.6v2.6h2.6" },
	media: { line: "M2 4.8h9.5v8.4H2zM4.6 2.6h9.4v8.2M5.6 7.2v3.6l3-1.8z" },
	text: { line: "M3 5V3h10v2M8 3v10M6.2 13h3.6" },
	sounds: { line: "M6 11.6V3.4l6.5-1.2v8.2M4.4 10a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4M10.9 8.8a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4" },
	shapes: { line: "M5.2 2.4a2.9 2.9 0 1 0 0 5.8a2.9 2.9 0 1 0 0-5.8M8.4 8.4h5.2v5.2H8.4zM5 10.2l2 3.4H3z" },
	captions: { line: "M2 3.5h12v9H2zM4.4 7.8h3.2M9.4 7.8h2.2M4.4 10.2h1.8M8 10.2h3.6" },
	record: { line: "M8 2a2 2 0 0 0-2 2v3.6a2 2 0 0 0 4 0V4a2 2 0 0 0-2-2M3.8 7.4a4.2 4.2 0 0 0 8.4 0M8 11.6V14M6 14h4" },
	paste: { line: "M5.6 3.4H3.4v10.2h9.2V3.4h-2.2M5.6 2.4h4.8v2.2H5.6zM5.8 8h4.4M5.8 10.6h3" },
	copy: { line: "M5.6 5.6h7.8v7.8H5.6zM3.6 10.4h-1V2.6h7.8v1" },
	duplicate: { line: "M5.6 5.6h7.8v7.8H5.6zM3.6 10.4h-1V2.6h7.8v1M9.5 7.6v3.8M7.6 9.5h3.8" },
	gather: { line: "M2.5 2.5h7v7h-7zM6.5 12v1.5h7v-7H12M4.4 6l1.3 1.3L8 4.8" },
	more: { fill: "M3.5 6.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4M8 6.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4M12.5 6.8a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4" },
	animation: { line: "M10.2 4.8a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0-6.4M1.8 5.4h3.6M1.2 8h3.4M1.8 10.6h3.6" },
	place: { line: "M8 1.8v12.4M1.8 8h12.4M6.2 3.6 8 1.8l1.8 1.8M6.2 12.4 8 14.2l1.8-1.8M3.6 6.2 1.8 8l1.8 1.8M12.4 6.2 14.2 8l-1.8 1.8" },
	adjust: { line: "M4 2.5v5.6M4 11.6v1.9M8 2.5v1.9M8 7.9v5.6M12 2.5v5.6M12 11.6v1.9M2.4 9.8h3.2M6.4 6.2h3.2M10.4 9.8h3.2" },
	speed: { line: "M2.6 11.8a6 6 0 1 1 10.8 0M8 9.2l2.9-3.4M7.4 9.6h1.2" },
	transitions: { line: "M2 3.5h12v9H2zM2 12.5l12-9" },
	scenes: { line: "M2.4 6.4h11.2v7H2.4zM4 4.4h8M5.6 2.4h4.8" },
	off: { line: "M8 2.6a5.4 5.4 0 1 0 0 10.8a5.4 5.4 0 1 0 0-10.8M4.3 11.7 11.7 4.3" },
};

/** Drawn here too, but twenty-four points wide as those of icons.js. */
const LARGE = {
	"close-gaps": ["M12 4v16", "M7.5 8.5 4 12l3.5 3.5", "M4 12h5.5", "M16.5 8.5 20 12l-3.5 3.5", "M20 12h-5.5"],
	"close-gaps-off": ["M12 4v16", "M7.5 8.5 4 12l3.5 3.5", "M4 12h5.5", "M16.5 8.5 20 12l-3.5 3.5", "M20 12h-5.5"],
	"snap-off": ICONS.snap,
	paste: ["M9 4.5H7A1.5 1.5 0 0 0 5.5 6v13A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 17 4.5h-2", "M9 3h6v3.5H9z"],
	roll: ["M12 4v16", "M8 8.5 4.5 12 8 15.5", "M16 8.5l3.5 3.5L16 15.5"],
	slip: ["M4 5v14", "M20 5v14", "M10 9l-3 3 3 3", "M14 9l3 3-3 3", "M7 12h10"],
	slide: ["M8 7h8v10H8z", "M4.5 9.5 2 12l2.5 2.5", "M19.5 9.5 22 12l-2.5 2.5"],
};

export const hasSign = (name) => name in ICONS || name in LARGE || name in SIGNS;

/** The drawing with this name, or null when there is none. */
export function sign(name) {
	if (name === "logo") return Object.assign(document.createElement("img"), { className: "logo", src: new URL("icon.webp", import.meta.url).href, alt: "" });
	const lines = ICONS[name] ?? LARGE[name];
	const drawn = SIGNS[name];
	if (!lines && !drawn) return null;
	const svg = document.createElementNS(NS, "svg");
	if (lines) {
		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("aria-hidden", "true");
		svg.classList.add("sign", "wide");
		for (const line of lines) {
			const [tag, given] = typeof line === "string" ? ["path", { d: line }] : line;
			const part = document.createElementNS(NS, tag);
			for (const [key, value] of Object.entries(given)) part.setAttribute(key, value);
			svg.append(part);
		}
		return svg;
	}
	svg.setAttribute("viewBox", "0 0 16 16");
	svg.setAttribute("aria-hidden", "true");
	svg.classList.add("sign");
	for (const [kind, d] of Object.entries(drawn)) {
		const path = document.createElementNS(NS, "path");
		path.setAttribute("d", d);
		path.classList.add(kind);
		svg.append(path);
	}
	return svg;
}
