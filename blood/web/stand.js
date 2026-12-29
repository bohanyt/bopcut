// Where a card stands that is laid over the preview: that of a file (trimmer.js), of a 3D model (model-view.js) and of a face (halves.js).

/** The box around these elements of the page, `[left, top, width, height]`, or null while none is there. */
export function boxAround(ids) {
	const boxes = ids.map((id) => document.getElementById(id)?.getBoundingClientRect()).filter((box) => box?.width && box.height);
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
