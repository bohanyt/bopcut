// What a setting does by itself (`moves` of a number or a colour, blood/animation/moves.blood): a wave beside its
// keyframe opens the movements to choose, a picture of how it goes over the clip, and what is set of it.
import { sign } from "./signs.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** The picture in units. */
const WIDE = 240;
const HIGH = 56;
const EDGE = 5;

/** The movements with a small drawing each, in a box of 40 by 24. */
const KINDS = [
	["none", "None", "Tidak ada", "M4 12H36"],
	["sway", "Sway", "Ayun", "M4 12C8 2 12 2 16 12S24 22 28 12S34 4 36 7"],
	["loop", "Loop", "Ulang", "M4 19 14 5V19L24 5V19L34 5V19"],
	["wiggle", "Wiggle", "Goyang", "M4 13 8 7 11 16 15 9 18 14 22 4 26 18 29 10 32 15 36 8"],
	["spring", "Spring", "Pegas", "M4 20C8 20 9 3 13 3S18 13 21 13S25 8 28 8S32 10 36 10"],
	["follow", "Follow", "Ikuti", "M4 15C10 3 16 3 22 15M18 15C24 3 30 3 36 15"],
];
/** A colour has no way between two others to swing around. */
const OF_COLOURS = new Set(["none", "loop"]);

/** The settings whose movements are open, by feature and key: a person's, as what is folded. */
const open = new Set();

const draw = (tag, given) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};
const make = (tag, given = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), given);
	made.append(...inside);
	return made;
};

/** The line through heights from 0 to 100, evenly from left to right. */
export function lineThrough(heights) {
	const last = Math.max(1, heights.length - 1);
	return `M${heights.map((height, i) => `${((i / last) * WIDE).toFixed(1)} ${(HIGH - EDGE - (height / 100) * (HIGH - 2 * EDGE)).toFixed(1)}`).join("L")}`;
}

/**
 * Adds the wave to the row of a part, and what it opens as `below`. `makeOf` makes a part, for those that are in it.
 * Answers the part with these, whose `set` tells them too.
 */
export function withMoves(first, made, makeOf, { press }, feature) {
	if (!first.moves || !made.element) return made;
	const { key } = first;
	const name = `${feature} ${key}`;
	const button = make("button", { type: "button", className: "wave" }, sign("wave-line"));
	const chips = make("div", { className: "ways", role: "group" });
	const line = draw("path", {});
	const picture = draw("svg", { viewBox: `0 0 ${WIDE} ${HIGH}`, class: "goes", preserveAspectRatio: "none", "aria-hidden": "true" });
	picture.append(line);
	const inside = (first.moves.inside ?? []).map((part) => makeOf(part));
	const below = make("div", { className: "moves", role: "region" }, chips, picture, ...inside.map(({ element }) => element).filter(Boolean));
	let isOff = false;
	const buttons = KINDS.filter(([kind]) => !first.moves.color || OF_COLOURS.has(kind)).map(([kind, en, id, d]) => {
		const svg = draw("svg", { viewBox: "0 0 40 24", "aria-hidden": "true" });
		svg.append(draw("path", { d }));
		const one = make("button", { type: "button" }, svg, make("span", { textContent: say(en, id) }));
		one.addEventListener("click", () => isOff || one.ariaPressed === "true" || press(`moves ${key} ${kind} ${first.moves.slider}`));
		chips.append(one);
		return [kind, one];
	});
	const show = () => {
		below.hidden = !open.has(name);
		button.ariaExpanded = String(!below.hidden);
	};
	button.addEventListener("click", () => {
		if (!open.delete(name)) open.add(name);
		show();
		if (!below.hidden) below.scrollIntoView({ block: "nearest" });
	});
	below.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || event.target.localName === "input") return;
		event.preventDefault();
		event.stopPropagation();
		open.delete(name);
		show();
		button.focus();
	});
	made.element.append(button);
	show();
	return {
		...made,
		below,
		typing: () => !!made.typing?.() || inside.some(({ typing }) => typing?.()),
		set(part) {
			made.set?.(part);
			const { now, curve, inside: parts = [] } = part.moves;
			const what = KINDS.find(([kind]) => kind === now);
			const does = say("moves by itself", "bergerak sendiri");
			const title = what && now !== "none" ? `${part.label} ${does}: ${say(what[1], what[2])}` : `${part.label} ${does}`;
			if (button.ariaLabel !== title) button.ariaLabel = button.title = below.ariaLabel = title;
			button.classList.toggle("on", now !== "none");
			for (const [kind, one] of buttons) one.ariaPressed = String(kind === now);
			picture.style.display = curve ? "" : "none";
			if (curve) line.setAttribute("d", lineThrough(curve.split(" ").map(Number)));
			parts.forEach((one, i) => inside[i]?.set?.(one));
		},
	};
}
