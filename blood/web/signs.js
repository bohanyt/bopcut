// The drawings on buttons that show no words: drawn here, sixteen points wide, in the colour of the text.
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
	off: { line: "M8 2.6a5.4 5.4 0 1 0 0 10.8a5.4 5.4 0 1 0 0-10.8M4.3 11.7 11.7 4.3" },
};

export const hasSign = (name) => name in SIGNS;

/** The drawing with this name, or null when there is none. */
export function sign(name) {
	const drawn = SIGNS[name];
	if (!drawn) return null;
	const svg = document.createElementNS(NS, "svg");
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
