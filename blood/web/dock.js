// Pulling the cards of the editor to another place (shell/dock.blood). Each card has a grip at the middle of its top edge,
// there while the pointer is over the card. Let go on the middle of another card the two trade places; at its edge the card
// goes beside it. With the arrow keys it trades places with the card on that side. Where things land is the interface's rule.
import { send } from "./bridge.js";

const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "above", ArrowDown: "below" };
/** A press that moves less than this, in points, is a click. */
const SLACK = 6;
/** This near to an edge of a card, as a share of it, the other one goes beside it: as in shell/dock.blood. */
const NEAR = 0.25;

let cards = [];
let layer = null;
let lit = null;
const grips = new Map();
/** While a card is pulled: `{ place, x, y, isDrag, target }`. */
let press = null;

/** The card of a place as `{ x, y, w, h }`, or nothing in a style without cards. */
export const cardOf = (place) => cards.find((one) => one.place === place);

const move = (key) => send({ kind: "press", part: "card", key });
const make = (tag, properties) => Object.assign(document.createElement(tag), properties);

function sideAt({ x, y, w, h }, px, py) {
	const [across, down] = [(px - x) / w, (py - y) / h];
	const [side, near] = [["left", across], ["right", 1 - across], ["above", down], ["below", 1 - down]].sort((a, b) => a[1] - b[1])[0];
	return near < NEAR ? side : "middle";
}

/** The part of a card that is lit, as `[x, y, w, h]`. */
function landing({ x, y, w, h }, side) {
	if (side === "left") return [x, y, w / 2, h];
	if (side === "right") return [x + w / 2, y, w / 2, h];
	if (side === "above") return [x, y, w, h / 2];
	if (side === "below") return [x, y + h / 2, w, h / 2];
	return [x, y, w, h];
}

const lay = (element, [x, y, w, h]) => Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });

function targetAt(x, y) {
	const box = cards.find((one) => x >= one.x && x < one.x + one.w && y >= one.y && y < one.y + one.h);
	return box && box.place !== press.place ? { onto: box.place, side: sideAt(box, x, y), box } : null;
}

function end() {
	const was = press;
	press = null;
	lit.hidden = true;
	document.body.classList.remove("pulls-card");
	if (was) grips.get(was.place)?.classList.remove("held");
	return was;
}

function gripOf(place) {
	const grip = make("button", { type: "button", className: "card-grip" });
	grip.append(make("span", {}));
	grip.addEventListener("pointerdown", (event) => {
		if (event.button !== 0) return;
		press = { place, x: event.clientX, y: event.clientY, isDrag: false, target: null };
		grip.setPointerCapture(event.pointerId);
	});
	grip.addEventListener("pointermove", ({ clientX: x, clientY: y }) => {
		if (press?.place !== place) return;
		if (!press.isDrag && Math.hypot(x - press.x, y - press.y) < SLACK) return;
		press.isDrag = true;
		grip.classList.add("held");
		document.body.classList.add("pulls-card");
		press.target = targetAt(x, y);
		lit.hidden = !press.target;
		if (press.target) lay(lit, landing(press.target.box, press.target.side));
	});
	grip.addEventListener("pointerup", () => {
		const was = end();
		if (was?.target) move(`${was.place} ${was.target.onto} ${was.target.side}`);
	});
	for (const name of ["pointercancel", "lostpointercapture"]) grip.addEventListener(name, end);
	grip.addEventListener("keydown", (event) => {
		// After a click the arrows stay the editor's: they step frames.
		if (!(event.key in ARROWS) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !grip.matches(":focus-visible")) return;
		event.preventDefault();
		event.stopPropagation();
		if (!event.repeat) move(`${place} ${ARROWS[event.key]}`);
	});
	return grip;
}

/** `list` are the cards as the interface laid them out: `{ place, name, x, y, w, h }`. None in a style without cards. */
export function showCards(list) {
	cards = list;
	if (!layer) {
		if (!list.length) return;
		layer = make("div", { id: "cards" });
		lit = make("div", { id: "card-lands", hidden: true, ariaHidden: "true" });
		document.body.append(layer, lit);
		addEventListener(
			"keydown",
			(event) => {
				if (event.key !== "Escape" || !press?.isDrag) return;
				event.preventDefault();
				event.stopImmediatePropagation();
				end();
			},
			true,
		);
		// The grip of a card is there while the pointer is over the card: other elements lie over it.
		addEventListener("pointermove", ({ clientX: x, clientY: y }) => {
			if (press) return;
			for (const one of cards) grips.get(one.place)?.classList.toggle("near", x >= one.x && x < one.x + one.w && y >= one.y - 4 && y < one.y + one.h);
		});
	}
	for (const { place, name, x, y, w } of list) {
		if (!grips.has(place)) {
			grips.set(place, gripOf(place));
			layer.append(grips.get(place));
		}
		const grip = grips.get(place);
		if (grip.ariaLabel !== name) grip.ariaLabel = grip.title = name;
		Object.assign(grip.style, { left: `${x + w / 2 - 24}px`, top: `${y}px` });
	}
	// A card that was shut takes its grip along.
	for (const [place, grip] of grips) grip.hidden = !list.some((one) => one.place === place);
	layer.hidden = !list.length;
}
