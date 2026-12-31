// Where a card stands that is laid over the preview: that of a file (trimmer.js), of a 3D model (model-view.js) and of a face (halves.js).

import { held } from "./hands.js";

/** How much of a place of the interface is cut off above, right, below and left: a picture seen closer than its card is large. */
export function cutsOf({ rect: [x, y, w, h], clip: [cx, cy, cw, ch] }) {
	if (!(cw > 0 && ch > 0)) return [0, 0, 0, 0];
	return [cy - y, x + w - cx - cw, y + h - cy - ch, cx - x].map((cut) => Math.max(0, cut));
}

/** The cards over the preview that are open. */
const over = new Set();
/**
 * Opens or closes a card that is laid over the preview, and tells the page (`body.over-preview` in chrome.css). A rule
 * that looks for an open card itself, `body:has(…)`, makes the browser work out the look of the whole page again
 * whenever anything in it comes or goes.
 */
export function openOver(card, isOpen) {
	card.hidden = !isOpen;
	if (isOpen) over.add(card);
	else over.delete(card);
	document.body.classList.toggle("over-preview", over.size > 0);
}

let cuts = [0, 0, 0, 0];
export const cutPreview = (now) => {
	cuts = now;
};
/** So far the handles of what lies over the preview reach over its edge. */
const REACH = 40;
/** The same cut for what lies over the whole preview: outside its card the presses are those of the other cards. */
export const cutLikePreview = () => (cuts.some(Boolean) ? `inset(${cuts.map((cut) => `${cut || -REACH}px`).join(" ")})` : "");
/** What is seen of an element of the page. */
function seen(id) {
	const box = document.getElementById(id)?.getBoundingClientRect();
	if (id !== "preview" || !box) return box;
	const [above, right, below, left] = cuts;
	return new DOMRect(box.x + left, box.y + above, Math.max(0, box.width - left - right), Math.max(0, box.height - above - below));
}

/** The box around these elements of the page, `[left, top, width, height]`, or null while none is there. */
export function boxAround(ids) {
	const boxes = ids.map(seen).filter((box) => box?.width && box.height);
	if (!boxes.length) return null;
	const [left, top] = [Math.min(...boxes.map((box) => box.left)), Math.min(...boxes.map((box) => box.top))];
	return [left, top, Math.max(...boxes.map((box) => box.right)) - left, Math.max(...boxes.map((box) => box.bottom)) - top];
}

let last = null;
/** One card at a time stands over the preview: who opens one says how it is shut, and the one before goes. */
export function takeOver(shut) {
	if (last && last !== shut) last();
	last = shut;
}

/**
 * On a phone, where a card lies that stands beside the preview elsewhere: under the preview, over the timeline and what
 * a sheet shows. Null with room for more than that.
 */
export function underPreview() {
	if (!held().phone) return null;
	const [player, surface] = [boxAround(["player"]), boxAround(["surface"])];
	if (!player || !surface) return null;
	const [left, top] = held().sideways ? [player[0] + player[2], boxAround(["head"])?.[3] ?? 0] : [surface[0], player[1] + player[3]];
	const end = surface[1] + surface[3];
	// Above a keyboard there is little room: then it lies over the preview.
	const from = Math.max(surface[1], Math.min(top, end - 260));
	return [left, from, surface[0] + surface[2] - left, end - from];
}

export function putAt(element, box) {
	if (!box) return;
	["left", "top", "width", "height"].forEach((side, i) => {
		const next = `${box[i]}px`;
		if (element.style[side] !== next) element.style[side] = next;
	});
}

/** Over the preview with its name and its buttons. Answers where. */
export function standOver(element) {
	const [left, top, width, height] = boxAround(["stage", "preview", "player"]) ?? [0, 0, innerWidth, innerHeight / 2];
	// The picture alone can be narrower than what has to stand under it.
	const wide = Math.min(Math.max(width, 380), innerWidth);
	const box = [Math.min(Math.max(left - (wide - width) / 2, 0), innerWidth - wide), top, wide, height];
	putAt(element, box);
	return box;
}
