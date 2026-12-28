// Texts of the interface as text of the page. The browser shapes them (Arabic, Hindi, emoji), puts
// "…" where one is longer than its box, and draws them as sharp as its own. The interface marks which
// texts (`write` in editor/text.blood) and still says where each one goes; the canvas leaves them out.
//
// They are hidden from screen readers: the control a text belongs to has it as its name already.
import { onFrame } from "./bridge.js";
import { cssFont } from "./draw/text.js";

const ALIGN = ["left", "center", "right"];
const STYLE = `
	#texts, #overlay-texts { position: absolute; inset: 0; overflow: hidden; pointer-events: none; user-select: none; }
	#texts span, #overlay-texts span { position: absolute; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
`;

/** Puts the two layers in the surface: one above the window's canvas, one above the menus' canvas. */
export function showPageTexts(surface) {
	const style = document.createElement("style");
	style.textContent = STYLE;
	document.head.append(style);
	const base = layer("texts");
	const over = layer("overlay-texts");
	surface.querySelector("#access").before(base.box);
	surface.querySelector("#access-overlay").before(over.box);
	onFrame(({ runs }) => {
		const mine = runs.filter((run) => run.page && run.text.trim());
		base.show(mine.filter((run) => !run.overlay));
		over.show(mine.filter((run) => run.overlay));
	});
}

function layer(id) {
	const box = document.createElement("div");
	box.id = id;
	box.setAttribute("aria-hidden", "true");
	const spans = [];
	const shown = [];
	return {
		box,
		/** Changes only the texts that are not as they were. */
		show(runs) {
			runs.forEach((run, i) => {
				const wanted = describe(run);
				if (shown[i] === wanted) return;
				shown[i] = wanted;
				if (!spans[i]) {
					spans[i] = document.createElement("span");
					spans[i].dir = "auto";
					box.append(spans[i]);
				}
				place(spans[i], run);
			});
			while (spans.length > runs.length) {
				spans.pop().remove();
				shown.pop();
			}
		},
	};
}

const describe = ({ text, face, size, align, ink, x, y, w, h, bounds }) =>
	[face, size, align, ink, x, y, w, h, bounds.join(), text].join("|");

function place(span, { text, face, size, align, ink, x, y, w, h, bounds }) {
	if (span.textContent !== text) span.textContent = text;
	// First, as it sets the line height too.
	span.style.font = cssFont(face, size);
	Object.assign(span.style, {
		left: `${x}px`,
		top: `${y}px`,
		width: `${w}px`,
		height: `${h}px`,
		lineHeight: `${h}px`,
		color: ink,
		textAlign: ALIGN[align] ?? "left",
		clipPath: cut([x, y, w, h], bounds),
	});
}

/** What the interface cuts a text to, as seen from the text's own box. Zeros cut nothing. */
function cut([x, y, w, h], [cx, cy, cw, ch]) {
	if (!(cw > 0 && ch > 0)) return "none";
	const cuts = [cy - y, x + w - cx - cw, y + h - cy - ch, cx - x];
	if (cuts.every((value) => value <= 0)) return "none";
	return `inset(${cuts.map((value) => `${Math.max(0, value)}px`).join(" ")})`;
}
