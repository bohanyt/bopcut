// The toolkit draws boxes and lines, we draw pictures and text. So a layer is drawn in turns: first
// the toolkit's shapes of level 0, then our items of level 0 above them, then the shapes of level 1,
// and so on. A turn costs a full pass, so everything goes as low as what it covers allows.
import { BOX, LINE } from "./frame.js";

const touch = (a, b) =>
	a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Items in drawing order -> `[{ shapes, ours }]`, one per level, lowest first. */
export function levels(items) {
	const out = [{ shapes: [], ours: [] }];
	// Shapes of level 0 can't lift anything, so they are never compared.
	const lifted = [];
	const ours = [];
	for (const item of items) {
		const isShape = item.kind === BOX || item.kind === LINE;
		let level = 0;
		for (const below of lifted)
			if (below.level > level && touch(below.item.box, item.box))
				level = below.level;
		for (const below of ours) {
			const least = below.level + (isShape ? 1 : 0);
			if (least > level && touch(below.item.box, item.box)) level = least;
		}
		if (level === out.length) out.push({ shapes: [], ours: [] });
		if (isShape) {
			if (level) lifted.push({ item, level });
			out[level].shapes.push(item);
		} else {
			ours.push({ item, level });
			out[level].ours.push(item);
		}
	}
	return out;
}
