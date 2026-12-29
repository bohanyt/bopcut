// The place of a card for work that takes minutes, over the settings beside the preview. Made small it is a button at
// the edge that says how far it is and brings the card back.
import { onFrame } from "./bridge.js";
import { underPreview } from "./stand.js";

const rooms = [];

/** The corner where what goes on by itself stands, one thing above the other. */
export function corner() {
	const there = document.getElementById("asides");
	if (there) return there;
	const made = Object.assign(document.createElement("div"), { id: "asides" });
	document.body.append(made);
	return made;
}

/** When the person last pressed on the timeline or the picture, and the field of the clip that was selected then. */
let pressed = Number.NEGATIVE_INFINITY;
let selected = null;
window.addEventListener("pointerdown", ({ target }) => target.closest?.("#surface, #handles, #access") && (pressed = performance.now()), true);

/** Who selects another clip wants to see its settings: the card over them waits at the edge. `field` names the clip. */
export function selectedNow(field) {
	if (field === selected) return;
	selected = field;
	if (field && performance.now() - pressed < 1000) for (const room of rooms) if (!room.element.hidden) room.small();
}

// Escape puts the card away as its small button does, but not while a word is typed in it.
window.addEventListener(
	"keydown",
	(event) => {
		if (event.key !== "Escape" || event.target.matches?.("input, textarea, select") || event.target.closest?.("#waiting, #away, #small") || document.querySelector("dialog:modal, #menu:not([hidden]), #trimmer:not([hidden]), #halves:not([hidden]), #model-view:not([hidden])")) return;
		const open = rooms.find((room) => !room.element.hidden);
		if (!open) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		open.small();
	},
	true,
);

/** `name()` is what the button is called. Answers `{ element, open(), small(), close(), progress(share) }`. */
export function makeRoom(id, name) {
	const element = Object.assign(document.createElement("div"), { id, className: "aside", hidden: true });
	const line = document.createElement("i");
	const words = document.createElement("span");
	const back = Object.assign(document.createElement("button"), { type: "button", id: `${id}-small`, className: "aside-small", hidden: true });
	back.append(words, line);
	document.body.append(element);
	corner().append(back);
	const show = (large, small) => {
		element.hidden = !large;
		back.hidden = !small;
	};
	const stand = () => {
		if (element.hidden) return;
		const boxes = ["title", "settings"].map((id) => document.getElementById(id)?.getBoundingClientRect()).filter((box) => box?.width);
		const wide = Math.max(250, ...boxes.map(({ width }) => width));
		const top = boxes.length ? Math.min(...boxes.map((box) => box.top)) : 48;
		const bottom = boxes.length ? Math.max(...boxes.map((box) => box.bottom)) : innerHeight / 2;
		const left = Math.min(boxes[0]?.left ?? innerWidth, innerWidth - wide);
		const place = (underPreview() ?? [left, top, wide, Math.max(220, bottom - top)]).map((v) => `${v}px`);
		["left", "top", "width", "height"].forEach((side, i) => {
			if (element.style[side] !== place[i]) element.style[side] = place[i];
		});
	};
	onFrame(stand);
	back.addEventListener("click", () => room.open());
	const room = {
		element,
		open() {
			// There is room for one: another one goes on as a button.
			for (const other of rooms) if (other !== room && !other.element.hidden) other.small();
			show(true, false);
			stand();
		},
		small: () => show(false, true),
		close: () => show(false, false),
		progress(share) {
			line.style.width = `${Math.round((share ?? 0) * 100)}%`;
			words.textContent = share === null ? name() : `${Math.floor(share * 100)}% · ${name()}`;
		},
	};
	rooms.push(room);
	room.progress(null);
	return room;
}

/** Loads the looks of a card. */
export const styleFrom = (address) =>
	document.querySelector(`link[href="${address}"]`) ?? document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: address }));
