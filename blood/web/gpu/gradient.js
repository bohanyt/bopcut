// A background that is a CSS gradient, drawn with the page's own 2D canvas by the rules of "CSS Images
// Module Level 3": the line of a linear gradient, the farthest-corner ellipse of a radial one, the places of
// colour stops. Several gradients after each other lie on top of each other, the first one highest.

/** The parts of `text` between commas that are not inside brackets. */
function parts(text) {
	const out = [];
	let depth = 0;
	let from = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === "(") depth++;
		else if (c === ")") depth--;
		else if (c === "," && depth === 0) {
			out.push(text.slice(from, i).trim());
			from = i + 1;
		}
	}
	out.push(text.slice(from).trim());
	return out;
}

/** The colour stops of a gradient with a place from 0 to 1 each. `length` is that of the line in pixels. */
function stops(words, length) {
	const list = words.map((word) => {
		const at = word.match(/\s(-?[\d.]+)(%|px)\s*$/);
		if (!at) return { color: word, at: null };
		return { color: word.slice(0, at.index).trim(), at: at[2] === "%" ? Number(at[1]) / 100 : Number(at[1]) / length };
	});
	if (!list.length) return list;
	if (list[0].at === null) list[0].at = 0;
	if (list[list.length - 1].at === null) list[list.length - 1].at = 1;
	let before = 0;
	for (let i = 1; i < list.length; i++) {
		if (list[i].at === null) continue;
		list[i].at = Math.max(list[i].at, list[before].at);
		for (let k = before + 1; k < i; k++) list[k].at = list[before].at + ((list[i].at - list[before].at) * (k - before)) / (i - before);
		before = i;
	}
	return list;
}

const SIDES = { top: 0, right: 90, bottom: 180, left: 270 };

function linear(c, inner, w, h) {
	const words = parts(inner);
	let angle = Math.PI;
	const first = words[0];
	const degrees = first.match(/^(-?[\d.]+)(deg|turn|rad)$/);
	if (degrees) {
		angle = degrees[2] === "deg" ? (Number(degrees[1]) * Math.PI) / 180 : degrees[2] === "turn" ? Number(degrees[1]) * 2 * Math.PI : Number(degrees[1]);
		words.shift();
	} else if (first.startsWith("to ")) {
		const to = first.slice(3).split(/\s+/);
		if (to.length === 1) angle = ((SIDES[to[0]] ?? 180) * Math.PI) / 180;
		else {
			// To a corner: the line is the one that puts both other corners on the middle colour.
			const x = to.includes("left") ? -1 : 1;
			const y = to.includes("top") ? -1 : 1;
			angle = Math.atan2(x * h, -y * w);
		}
		words.shift();
	}
	const dx = Math.sin(angle);
	const dy = -Math.cos(angle);
	const length = Math.abs(w * dx) + Math.abs(h * dy);
	const g = c.createLinearGradient(w / 2 - (dx * length) / 2, h / 2 - (dy * length) / 2, w / 2 + (dx * length) / 2, h / 2 + (dy * length) / 2);
	for (const stop of stops(words, length)) g.addColorStop(Math.min(1, Math.max(0, stop.at)), stop.color);
	c.fillStyle = g;
	c.fillRect(0, 0, w, h);
}

function radial(c, inner, w, h) {
	const words = parts(inner);
	let cx = w / 2;
	let cy = h / 2;
	let round = false;
	if (/^(circle|ellipse|closest|farthest|at\s)/.test(words[0])) {
		const head = words.shift();
		round = head.includes("circle");
		const at = head.match(/at\s+(-?[\d.]+)(%|px)?(?:\s+(-?[\d.]+)(%|px)?)?/);
		if (at) {
			cx = at[2] === "px" ? Number(at[1]) : (Number(at[1]) / 100) * w;
			cy = at[3] === undefined ? h / 2 : at[4] === "px" ? Number(at[3]) : (Number(at[3]) / 100) * h;
		}
	}
	const farX = Math.max(cx, w - cx);
	const farY = Math.max(cy, h - cy);
	// The ellipse through the farthest corner that is as wide for its height as the box around the middle.
	const rx = round ? Math.hypot(farX, farY) : farX * Math.SQRT2;
	const ry = round ? rx : farY * Math.SQRT2;
	c.save();
	c.translate(cx, cy);
	c.scale(rx, ry);
	const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
	for (const stop of stops(words, rx)) g.addColorStop(Math.min(1, Math.max(0, stop.at)), stop.color);
	c.fillStyle = g;
	c.fillRect(-cx / rx, -cy / ry, w / rx, h / ry);
	c.restore();
}

/** A canvas of that size with the gradients of `css`, or nothing when it has none this reads. */
export function gradientCanvas(css, width, height) {
	const layers = [];
	for (const part of parts(css)) {
		const found = part.match(/^(repeating-)?(linear|radial)-gradient\((.*)\)$/s);
		if (found) layers.push(found);
	}
	if (!layers.length) return null;
	const canvas = new OffscreenCanvas(width, height);
	const c = canvas.getContext("2d");
	for (const [, , kind, inner] of layers.reverse()) (kind === "linear" ? linear : radial)(c, inner, width, height);
	return canvas;
}

/**
 * The same for a box of `width` by `height` that can be larger than a canvas may be, whose sides are `most` at most:
 * `{ canvas, across, down }`, how much wider and higher the box is than the canvas. Nothing without a gradient.
 */
export function gradientFor(css, width, height, most) {
	const k = Math.min(1, most / width, most / height);
	const side = (length) => Math.min(most, Math.max(1, Math.ceil(length * k)));
	// Places in pixels get smaller too, written out: "5e-6px" is no number of CSS here.
	const canvas = gradientCanvas(k < 1 ? css.replace(/(-?[\d.]+)px/g, (_, x) => `${(x * k).toFixed(4)}px`) : css, side(width), side(height));
	return canvas && { canvas, across: width / canvas.width, down: height / canvas.height };
}
