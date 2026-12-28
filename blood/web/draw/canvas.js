// Drawing without a graphics card (Canvas 2D). The boxes and lines and the texts are drawn by the
// toolkit's functions (host/render.js).
import { canvasShapes, labels } from "../host/render.js";
import { onlyShapes, PICTURE } from "./frame.js";
import { pictures } from "./pictures.js";

export function openCanvas(canvases) {
	const layers = canvases.map((canvas) => {
		const ink = canvas.getContext("2d");
		return { ink, drawShapes: canvasShapes(ink) };
	});
	return {
		kind: "Canvas 2D",
		start() {},
		draw(frame, all, width, height, scale) {
			let missing = 0;
			all.forEach((levels, i) => {
				if (!levels) return;
				const { ink, drawShapes } = layers[i];
				ink.setTransform(1, 0, 0, 1, 0, 0);
				ink.clearRect(0, 0, ink.canvas.width, ink.canvas.height);
				for (const { shapes, ours } of levels) {
					if (shapes.length)
						drawShapes(onlyShapes(frame, shapes), width, height, scale);
					missing += drawOurs(ink, ours, scale);
				}
			});
			return missing;
		},
		stop() {},
	};
}

/** Draws pictures and texts in their order, and answers how many pictures had no pixels. */
function drawOurs(ink, items, scale) {
	let missing = 0;
	for (let i = 0; i < items.length; ) {
		const { kind } = items[i];
		const group = [];
		while (items[i]?.kind === kind) group.push(items[i++]);
		if (kind === PICTURE) {
			const known = group.filter((item) => pictures.get(item.id));
			missing += group.length - known.length;
			drawPictures(ink, known, scale);
		} else {
			const runs = group.map((item) => item.run);
			labels(ink, runs, 0, 0, scale, "all", false);
		}
	}
	return missing;
}

function drawPictures(ink, items, scale) {
	if (!items.length) return;
	ink.setTransform(scale, 0, 0, scale, 0, 0);
	let current = null;
	for (const { id, rect, uv, alpha, clip } of items) {
		// Neighbours mostly share one clip, and setting one is what costs time.
		const wanted = `${clip.rect}/${clip.radii}`;
		if (wanted !== current) {
			if (current !== null) ink.restore();
			ink.save();
			current = wanted;
			cut(ink, clip);
		}
		const source = pictures.get(id);
		const [u0, v0, u1, v1] = uv;
		const { width: w, height: h } = source;
		ink.globalAlpha = alpha;
		ink.drawImage(
			source,
			u0 * w,
			v0 * h,
			(u1 - u0) * w,
			(v1 - v0) * h,
			...rect,
		);
	}
	ink.restore();
}

function cut(ink, { rect, radii }) {
	if (rect.every((v) => v === 0)) return;
	ink.beginPath();
	if (radii) ink.roundRect(...rect, radii);
	else ink.rect(...rect);
	ink.clip();
}
