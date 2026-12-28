// Drawing without a graphics card (Canvas 2D). The boxes and lines and the texts are drawn by the
// toolkit's functions (ui/render.js). Only the places where a frame differs from the one before
// are drawn again (changes.js).
import { canvasShapes, labels } from "../ui/render.js";
import { Changes, touches } from "./changes.js";
import { onlyShapes, PICTURE } from "./frame.js";
import { levels } from "./levels.js";
import { pictures } from "./pictures.js";

export function openCanvas(canvases) {
	const layers = canvases.map((canvas) => {
		const ink = canvas.getContext("2d");
		return { ink, drawShapes: canvasShapes(ink), changes: new Changes() };
	});
	// What changed is drawn on a canvas beside, as big as the one on the screen, and only its
	// places are copied over. Drawn on the screen inside a cut, the round corners and borders
	// near its edge came out lighter or darker than in a frame drawn whole.
	const beside = document.createElement("canvas").getContext("2d");
	const besideShapes = canvasShapes(beside);
	/** The levels of the first canvas when it was last drawn whole. */
	let wholeLevels = 0;

	/** Draws items on a cleared canvas, and answers how many levels they were. */
	function paint(ink, drawShapes, frame, items, width, height, scale) {
		const all = levels(items);
		for (const { shapes, ours } of all) {
			if (shapes.length)
				drawShapes(onlyShapes(frame, shapes), width, height, scale);
			drawOurs(ink, ours, scale);
		}
		return all.length;
	}

	function clear(ink, [width, height]) {
		// Setting a size clears a canvas too.
		if (ink.canvas.width !== width || ink.canvas.height !== height) {
			ink.canvas.width = width;
			ink.canvas.height = height;
		}
		ink.setTransform(1, 0, 0, 1, 0, 0);
		ink.clearRect(0, 0, width, height);
	}

	return {
		kind: "Canvas 2D",
		/** `draw` takes the items of each canvas, and sorts them into levels itself. */
		takesItems: true,
		start() {},
		/**
		 * `lists` has the items for each canvas; null leaves that canvas as it is. Answers how
		 * many pictures had no pixels, the levels of the first canvas, the places of it that
		 * were drawn again (null for all of it) and how much of it that is, from 0 to 1. With
		 * `whole`, what stayed is not looked for.
		 */
		draw(frame, lists, width, height, scale, whole = false) {
			const made = { missing: 0, levels: 0, share: 1, places: null };
			lists.forEach((items, i) => {
				const { ink, drawShapes, changes } = layers[i];
				if (!items) return changes.forget();
				const size = [ink.canvas.width, ink.canvas.height];
				if (whole) changes.forget();
				const places = whole
					? null
					: changes.places(frame, items, scale, size, pictures.changes);
				if (!places) {
					clear(ink, size);
					const count = paint(ink, drawShapes, frame, items, width, height, scale);
					if (!i) wholeLevels = count;
				} else if (places.length) {
					const again = items.filter((item) => touches(item.box, places, scale));
					clear(beside, size);
					paint(beside, besideShapes, frame, again, width, height, scale);
					ink.setTransform(1, 0, 0, 1, 0, 0);
					for (const [left, top, right, bottom] of places) {
						const box = [left, top, right - left, bottom - top];
						ink.clearRect(...box);
						ink.drawImage(beside.canvas, ...box, ...box);
					}
				}
				for (const item of items)
					if (item.kind === PICTURE && !pictures.get(item.id)) made.missing++;
				if (i) return;
				made.levels = wholeLevels;
				made.places = places;
				if (places)
					made.share =
						places.reduce((sum, [l, t, r, b]) => sum + (r - l) * (b - t), 0) /
						(size[0] * size[1]);
			});
			return made;
		},
		/** The next frame is drawn whole. */
		forget() {
			for (const { changes } of layers) changes.forget();
		},
		stop() {},
	};
}

/** Draws pictures and texts in their order. */
function drawOurs(ink, items, scale) {
	for (let i = 0; i < items.length; ) {
		const { kind } = items[i];
		const group = [];
		while (items[i]?.kind === kind) group.push(items[i++]);
		if (kind === PICTURE) {
			drawPictures(
				ink,
				group.filter((item) => pictures.get(item.id)),
				scale,
			);
		} else {
			const runs = group.map((item) => item.run);
			labels(ink, runs, 0, 0, scale, "all", false);
		}
	}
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
		if (source.canvas) {
			// It has the size of its place, on whole pixels.
			ink.drawImage(source.canvas, Math.round(rect[0] * scale) / scale, Math.round(rect[1] * scale) / scale, w / scale, h / scale);
			continue;
		}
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
