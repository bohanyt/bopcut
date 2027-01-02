// The page of the text checks: paints a case with the painter and says what the picture is like.

import { fontOf, SIZE_STEPS, Texts } from "../../web/sources/text.js";

const report = { ready: false };
window.check = report;

const settingsOf = (values) => ({ get: (name, otherwise) => (name in values ? values[name] : otherwise) });
const layerOf = (c) => ({ settings: settingsOf(c.settings), look: { scaleX: c.look, scaleY: c.look }, typed: c.typed, letters: c.letters, words: c.words });

async function png(canvas) {
	const blob = await canvas.convertToBlob({ type: "image/png" });
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

/** Where a picture has anything, and whether its outermost pixels are empty: nothing was cut off. */
function boundsOf(canvas) {
	const { width, height } = canvas;
	const data = canvas.getContext("2d").getImageData(0, 0, width, height).data;
	let [x0, y0, x1, y1] = [width, height, -1, -1];
	let edge = 0;
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const a = data[(y * width + x) * 4 + 3];
			if (a <= 8) continue;
			if (x < x0) x0 = x;
			if (x > x1) x1 = x;
			if (y < y0) y0 = y;
			if (y > y1) y1 = y;
			if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge++;
		}
	return { x0, y0, x1, y1, edge, data };
}

function psnr(a, b) {
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
	return sum === 0 ? 99 : Math.min(99, 10 * Math.log10((255 * 255 * a.length) / sum));
}

/** The same line as the browser draws it by itself, in a picture of the same size. */
function byTheBrowser(c, canvas, size) {
	const q = canvas.width / size[0];
	const px = (c.settings.fontSize * c.frame.height) / SIZE_STEPS;
	const own = new OffscreenCanvas(canvas.width, canvas.height);
	const ink = own.getContext("2d");
	ink.setTransform(q, 0, 0, q, canvas.width / 2, canvas.height / 2);
	const style = { fontFamily: "Arial", fontWeight: "normal", fontStyle: "normal", ...c.settings };
	ink.font = fontOf(style, px);
	ink.fontKerning = "normal";
	const text = c.settings.content;
	const width = ink.measureText(text).width;
	ink.textBaseline = "middle";
	const isRight = /[\u0590-\u08FF]/.test(text);
	ink.direction = isRight ? "rtl" : "ltr";
	ink.textAlign = isRight ? "right" : "left";
	ink.fillStyle = "#ffffff";
	ink.fillText(text, isRight ? width / 2 : -width / 2, 0);
	return { data: ink.getImageData(0, 0, own.width, own.height).data, width };
}

const texts = new Texts();

/** Milliseconds for each step of a caption whose word grows, with all rings and with one. */
report.cost = async (c) => {
	await texts.ready([c.settings]);
	const { strokeText } = OffscreenCanvasRenderingContext2D.prototype;
	const run = (isOne) => {
		let [last, wide, count] = ["", 0, 0];
		OffscreenCanvasRenderingContext2D.prototype.strokeText = function (text, x, ...rest) {
			const key = `${text} ${x} ${this.strokeStyle}`;
			const isInner = key === last && this.lineWidth < wide;
			if (!isInner) [last, wide] = [key, this.lineWidth];
			if (isOne && isInner) return;
			count++;
			strokeText.call(this, text, x, ...rest);
		};
		const painter = new Texts();
		const began = performance.now();
		for (let i = 0; i < 40; i++) {
			const words = c.words.map((word, k) => ({ ...word, isSpoken: k === 1 }));
			const { image } = painter.source(layerOf({ ...c, words, settings: { ...c.settings, "caption.activeScale": 1 + i / 200 } }), c.frame, 1);
			image.getContext("2d").getImageData(0, 0, 1, 1);
		}
		const took = (performance.now() - began) / 40;
		OffscreenCanvasRenderingContext2D.prototype.strokeText = strokeText;
		return [took, count / 40, painter.painted];
	};
	run(false);
	return { one: run(true), all: run(false), oneAgain: run(true), allAgain: run(false) };
};

/** Paints a case and answers its picture and what can be said of it. */
report.paint = async (c) => {
	const layer = layerOf(c);
	await texts.ready([c.settings]);
	const before = texts.painted;
	const source = texts.source(layer, c.frame, c.scale);
	for (let i = 0; i < 60; i++) texts.source(layer, c.frame, c.scale);
	const canvas = source.image;
	const bounds = boundsOf(canvas);
	const out = { png: await png(canvas), width: canvas.width, height: canvas.height, size: [...source.size], painted: texts.painted - before, box: [bounds.x0, bounds.y0, bounds.x1, bounds.y1], edge: bounds.edge };
	if (c.plain) {
		const own = byTheBrowser(c, canvas, source.size);
		out.plain = psnr(bounds.data, own.data);
		// The width the painter answers for the line, against the ink of the line.
		const style = { fontFamily: "Arial", ...c.settings };
		out.said = texts.widths([c.settings.content], style, c.frame.height)[0];
		out.inked = ((bounds.x1 - bounds.x0 + 1) * source.size[0]) / canvas.width;
		out.browser = own.width;
	}
	// A second painter paints the same bytes: an export and a preview do not differ.
	const other = new Texts().source(layerOf(c), c.frame, c.scale).image;
	const again = other.getContext("2d").getImageData(0, 0, other.width, other.height).data;
	out.same = other.width === canvas.width && other.height === canvas.height && again.every((v, i) => v === bounds.data[i]);
	return out;
};

/**
 * Of an outlined text at each of these scales: the points inside the outline through which one sees what lies behind, the
 * most opacity of the outline itself, the points of finer lines inside it, and how much of it there is, as on a picture of the
 * whole size.
 */
report.holes = async (c, scales) => {
	await texts.ready([c.settings]);
	return scales.map((scale) => {
		const { image } = new Texts().source(layerOf(c), c.frame, scale);
		const { width, height } = image;
		const { data } = image.getContext("2d").getImageData(0, 0, width, height);
		const opacity = (at) => data[at * 4 + 3];
		// What can be reached from the edge of the picture lies outside.
		const outside = new Uint8Array(width * height);
		const next = [0];
		outside[0] = 1;
		while (next.length) {
			const at = next.pop();
			const x = at % width;
			for (const to of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width])
				if (to >= 0 && to < outside.length && !outside[to] && opacity(to) < 64) {
					outside[to] = 1;
					next.push(to);
				}
		}
		let holes = 0;
		let most = 0;
		let ink = 0;
		let lines = 0;
		for (let at = 0; at < outside.length; at++) {
			ink += opacity(at);
			// Less there than two points to the left and to the right, which are alike: a line inside the outline.
			const beside = opacity(at - 2);
			if (at % width > 1 && at % width < width - 2 && beside > 64 && Math.abs(beside - opacity(at + 2)) < 2 && beside - opacity(at) > 8) lines++;
			if (!outside[at] && opacity(at) < 64) holes++;
			// The outline is black, the letters are not.
			if (data[at * 4] < 8 && data[at * 4 + 1] < 8 && data[at * 4 + 2] < 8) most = Math.max(most, opacity(at));
		}
		return { holes, most, lines, ink: ink / 255 / scale ** 2 };
	});
};

/**
 * The same text painted for half the size on the screen, against the one painted for the whole size and made
 * half as large by the browser. Both have the middle of the text in their own middle, so they are laid middle
 * on middle. Also answers how far the sizes they say for the frame are apart.
 */
report.half = (c) => {
	const whole = new Texts().source(layerOf(c), c.frame, 1);
	const small = new Texts().source(layerOf(c), c.frame, 0.5);
	const [w, h] = [small.image.width, small.image.height];
	const laid = (picture, k) => {
		const ink = new OffscreenCanvas(w, h).getContext("2d");
		ink.imageSmoothingQuality = "high";
		const [pw, ph] = [picture.width * k, picture.height * k];
		ink.drawImage(picture, (w - pw) / 2, (h - ph) / 2, pw, ph);
		// Colours times their opacity: a pixel that is hardly there counts hardly.
		const data = ink.getImageData(0, 0, w, h).data;
		let [ink_, x, y] = [0, 0, 0];
		for (let i = 0; i < data.length; i += 4) {
			const a = data[i + 3] / 255;
			data[i] *= a;
			data[i + 1] *= a;
			data[i + 2] *= a;
			ink_ += a;
			x += a * ((i / 4) % w);
			y += a * Math.floor(i / 4 / w);
		}
		return { data, ink: ink_, x: x / (ink_ || 1), y: y / (ink_ || 1) };
	};
	const k = small.image.width / small.size[0] / (whole.image.width / whole.size[0]);
	const [a, b] = [laid(whole.image, k), laid(small.image, 1)];
	return {
		psnr: psnr(a.data, b.data),
		// How much is painted in all, and where its weight lies: the same text, whatever the edges of its letters do.
		ink: b.ink / (a.ink || 1),
		moved: Math.hypot(a.x - b.x, a.y - b.y),
		apart: Math.max(Math.abs(whole.size[0] - small.size[0]), Math.abs(whole.size[1] - small.size[1])),
	};
};

/**
 * A line that runs along the frame, after it has run so far each time: how wide its picture is in the frame, and the
 * widest strip of the frame without a letter.
 */
report.runs = (c, ways) =>
	ways.map((at) => {
		const { image, size } = new Texts().source(layerOf({ ...c, settings: { ...c.settings, "ticker.at": at } }), c.frame, 1);
		const { data } = boundsOf(image);
		const seen = new Array(image.width).fill(false);
		for (let i = 3; i < data.length; i += 4) if (data[i] > 40) seen[((i - 3) / 4) % image.width] = true;
		let [empty, most] = [0, 0];
		for (const one of seen) most = Math.max(most, (empty = one ? 0 : empty + 1));
		return { width: size[0], empty: (most * size[0]) / image.width };
	});

/** What is painted while things change: a word that comes in, a text that grows. */
report.changes = (c) => {
	const mine = new Texts();
	const layer = layerOf(c);
	mine.source(layer, c.frame, 1);
	const first = mine.painted;
	for (let i = 0; i < 30; i++) mine.source(layer, c.frame, 1);
	const still = mine.painted - first;
	// It grows from 1 to 2 times its size over 60 frames.
	for (let i = 0; i <= 60; i++) {
		layer.look.scaleX = layer.look.scaleY = 1 + i / 60;
		mine.source(layer, c.frame, 1);
	}
	const grown = mine.painted - first - still;
	// A word comes in over 8 frames, then stays 30.
	let coming = 0;
	if (layer.words.length) {
		const start = mine.painted;
		for (let i = 0; i <= 8; i++) {
			layer.words[0] = { ...layer.words[0], shown: i / 8 };
			mine.source(layer, c.frame, 1);
		}
		for (let i = 0; i < 30; i++) mine.source(layer, c.frame, 1);
		coming = mine.painted - start;
	}
	// How strong a word by itself is when half of its time is over. Without its outline, which would lie under it.
	const alone = mine.source({ ...layer, settings: settingsOf({ ...c.settings, "stroke.outer.width": 0 }), words: [{ ...c.words[0], shown: 0.5 }] }, c.frame, 1);
	let strength = 0;
	if (alone) {
		const { data } = boundsOf(alone.image);
		for (let i = 3; i < data.length; i += 4) strength = Math.max(strength, data[i]);
	}
	return { still, grown, coming, strength };
};

report.fonts = () => ["Arial", "Noto Sans Arabic", "Noto Sans Devanagari", "Noto Color Emoji"].map((f) => `${f}: ${document.fonts.check(`20px "${f}"`)}`).join(", ");
report.ready = true;
