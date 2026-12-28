// Drawing without a graphics card (Canvas 2D). The toolkit draws the boxes and lines, and its own
// function draws the texts.
import { labels, renderer as toolkitRenderer } from "../toolkit/render.js";
import { onlyShapes, PICTURE } from "./frame.js";
import { pictures } from "./pictures.js";

export async function openCanvas(canvases) {
	const layers = await Promise.all(canvases.map(openLayer));
	return {
		kind: "Canvas 2D",
		start() {},
		draw(frame, all, width, height, scale) {
			let missing = 0;
			all.forEach((levels, i) => {
				if (!levels) return;
				const { ink, drawShapes } = layers[i];
				ink.setTransform(1, 0, 0, 1, 0, 0);
				CanvasRenderingContext2D.prototype.clearRect.call(
					ink,
					0,
					0,
					ink.canvas.width,
					ink.canvas.height,
				);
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

/** The toolkit clears its canvas before it draws. Here several levels go on one canvas. */
async function openLayer(canvas) {
	const ink = canvas.getContext("2d");
	ink.clearRect = () => {};
	const standIn = {
		cloneNode: () => ({ getContext: () => ink }),
		replaceWith() {},
	};
	const [, drawShapes] = await withoutGpu(() =>
		toolkitRenderer(standIn, () => {}),
	);
	return { ink, drawShapes };
}

/** The toolkit looks for WebGPU before its first `await`, so it is hidden only for that moment. */
function withoutGpu(start) {
	if (!navigator.gpu) return start();
	Object.defineProperty(navigator, "gpu", {
		value: undefined,
		configurable: true,
	});
	try {
		return start();
	} finally {
		delete navigator.gpu;
	}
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
