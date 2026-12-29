// The page of the 3D checks: asks for the picture of a model as the player would, and opens whole films with one.

import { openFilm, Show } from "../../web/sources/show.js";
import { Videos } from "../../web/sources/video.js";
import { outlinesOf, shapeName } from "../../web/space/letters/shapes.js";
import { areaOf } from "../../web/space/letters/trace.js";
import { space3d } from "../../web/space/source.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

// The graphics contexts that are made, so that a check can take one away.
const contexts = [];
const { getContext } = OffscreenCanvas.prototype;
OffscreenCanvas.prototype.getContext = function (kind, ...more) {
	const context = getContext.call(this, kind, ...more);
	if (String(kind).startsWith("webgl") && context && !contexts.includes(context)) contexts.push(context);
	return context;
};

const address = (_, name) => `/scratch/${name.startsWith("out/") ? name : `media/${name}`}`;
const adapter = (await navigator.gpu.requestAdapter()) ?? (await navigator.gpu.requestAdapter({ forceFallbackAdapter: true }));
const device = await adapter.requestDevice();
device.addEventListener("uncapturederror", (e) => console.log(`the card says: ${e.error.message}`));
let changes = 0;
const newModels = () => {
	const made = space3d({ address, changed: () => changes++ });
	made.use(device);
	return made;
};
let models = newModels();

/** The points of a texture as an image: RGBA, not multiplied by the opacity. */
async function pointsOf(texture) {
	const { width, height } = texture;
	const row = Math.ceil((width * 4) / 256) * 256;
	const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	const encoder = device.createCommandEncoder();
	encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
	device.queue.submit([encoder.finish()]);
	await buffer.mapAsync(GPUMapMode.READ);
	const from = new Uint8Array(buffer.getMappedRange());
	const image = new ImageData(width, height);
	for (let y = 0; y < height; y++) image.data.set(from.subarray(y * row, y * row + width * 4), y * width * 4);
	buffer.destroy();
	const { data } = image;
	for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i + 3] < 255) for (let k = 0; k < 3; k++) data[i + k] = Math.round((data[i + k] * 255) / data[i + 3]);
	return image;
}

const layers = new Map();
/** A layer as the reader hands it over. */
function layerOf({ clip = "a", name, seconds = 0, settings = {}, look = 1 }) {
	if (!layers.has(clip)) layers.set(clip, { source: "image", settings: { has: (key) => key in layers.get(clip).values || key === "modelPlacement", all: () => layers.get(clip).values } });
	return Object.assign(layers.get(clip), { name, seconds, values: settings, look: { scaleX: look, scaleY: look } });
}

async function base64(canvas) {
	const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(text);
}
const canvasOf = (picture) => {
	const canvas = new OffscreenCanvas(picture.width, picture.height);
	canvas.getContext("2d").putImageData(picture, 0, 0);
	return canvas;
};
const copyOf = (image) => {
	const ink = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true });
	ink.drawImage(image, 0, 0);
	return ink;
};
/** A number that is another one when a single part of a pixel is. */
function printOf({ data }) {
	let h = 0x811c9dc5;
	for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
	return h >>> 0;
}

/**
 * The picture of a model: its size, its print, the colours at `at` (shares of its width and height), and of what is
 * not see-through the box and the share. `boxOf`: the box of the points near this colour in place of that.
 */
report.model = async ({ at = [], boxOf = null, png = false, frame = { width: 640, height: 360 }, scale = 1, ...what }) => {
	const layer = layerOf(what);
	models.begin();
	let source = models.layer(layer, frame, scale);
	if (!source) {
		await models.settled();
		source = models.layer(layer, frame, scale);
	}
	if (!source) return { none: true, notes: models.notes.filter((n) => n.name === what.name).map((n) => n.problem) };
	const { width, height } = source.texture;
	const picture = await pointsOf(source.texture);
	const { data } = picture;
	const box = [width, height, -1, -1];
	let count = 0;
	for (let i = 0; i < width * height; i++) {
		if (boxOf ? data[i * 4 + 3] < 128 || boxOf.some((c, k) => Math.abs(data[i * 4 + k] - c) > 40) : data[i * 4 + 3] < 128) continue;
		const [x, y] = [i % width, Math.floor(i / width)];
		count++;
		[box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)];
	}
	const colors = at.map(([u, v]) => [...data.subarray((Math.floor(v * height) * width + Math.floor(u * width)) * 4).subarray(0, 4)]);
	return { width, height, size: [...source.size], drawn: models.drawn.models, print: printOf(picture), colors, box: box.map((x, i) => x / (i % 2 ? height : width)), share: count / (width * height), png: png ? await base64(canvasOf(picture)) : null };
};
report.names = async (name) => {
	models.warm(layerOf({ clip: "warm", name }));
	await models.settled();
	return models.names(name);
};
/** Another set of models that knows nothing of the pictures before. */
report.fresh = () => {
	models.close();
	models = newModels();
};
report.forget = (name) => models.forget(name);
/** Takes the graphics card away from the models. */
report.lose = async () => {
	const before = changes;
	const gl = contexts.findLast((one) => !one.isContextLost());
	gl.getExtension("WEBGL_lose_context").loseContext();
	for (let i = 0; i < 100 && changes === before; i++) await new Promise((done) => setTimeout(done, 20));
	return changes - before;
};
/** How long the picture of a moving model takes, once it is drawn. */
report.speed = ({ frames, ...what }) => {
	const began = performance.now();
	for (let i = 0; i < frames; i++) {
		models.begin();
		models.layer(layerOf({ ...what, seconds: i / 30 }), { width: 640, height: 360 }, 1);
	}
	return (performance.now() - began) / frames;
};

// Whole films.

let wasm = null;
async function opened({ text, files }) {
	if (!wasm) {
		const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
		instance.exports._initialize?.();
		wasm = instance.exports;
	}
	return openFilm(wasm, text, { files });
}

const canvas = document.getElementById("film");
let show = null;
let film = null;
/** Who drew the 3D of the last still: each has its own. */
let drawer = null;
report.open = async (project) => {
	show?.close();
	film?.close();
	film = await opened(project);
	show = await Show.open({ canvas, film, address, device, space: (given) => (drawer = space3d(given)) });
};
/** How many pictures of models alone the last still took. */
report.drawn = () => drawer.drawn.models;
/** Pictures by name, to be measured and compared. */
const pictures = new Map();

/** The exact picture of a second, kept as `name`: its print and the colours at `at`, shares of its width and height. */
report.still = async ({ name, seconds, at = [], png = false, ...size }) => {
	const notes = [];
	const image = await show.still({ seconds, notes, ...size });
	const ink = copyOf(image);
	image.close();
	const picture = ink.getImageData(0, 0, ink.canvas.width, ink.canvas.height);
	pictures.set(name, picture);
	const { width, height, data } = picture;
	const colors = at.map(([u, v]) => [...data.subarray((Math.floor(v * height) * width + Math.floor(u * width)) * 4).subarray(0, 3)]);
	return { print: printOf(picture), colors, width, height, notes, png: png ? await base64(ink.canvas) : null };
};
/** Another project in the same page, and its picture. */
report.scene = async ({ text, files, ...what }) => {
	await report.open({ text, files });
	return report.still({ seconds: 0, ...what });
};
/** Where the points of a colour are in a picture: their box, their middle and their share of it. */
report.where = ({ name, color, by = 40 }) => {
	const { width, height, data } = pictures.get(name);
	return whereIn(data, width, height, color, by);
};
function whereIn(data, width, height, color, by) {
	const box = [width, height, -1, -1];
	const sum = [0, 0];
	let count = 0;
	for (let i = 0; i < width * height; i++) {
		if (color.some((c, k) => Math.abs(data[i * 4 + k] - c) > by)) continue;
		const [x, y] = [i % width, Math.floor(i / width)];
		count++;
		sum[0] += x + 0.5;
		sum[1] += y + 0.5;
		[box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)];
	}
	return { box, middle: sum.map((each) => each / count), share: count / (width * height) };
}
/** Before black: the box of what is seen, and the middle and the sum of all light. */
report.lit = ({ name }) => {
	const { width, height, data } = pictures.get(name);
	const box = [width, height, -1, -1];
	const middle = [0, 0];
	let sum = 0;
	for (let i = 0; i < width * height; i++) {
		const light = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2];
		const [x, y] = [i % width, Math.floor(i / width)];
		sum += light;
		middle[0] += light * (x + 0.5);
		middle[1] += light * (y + 0.5);
		if (light > 12) [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)];
	}
	return { box, middle: middle.map((each) => each / sum), sum };
};
/** Of letters as this browser draws them: how many outlines each has, and which part of what they hold its front covers. */
report.fronts = async ({ letters, font }) => {
	// Not at the top: three.js is only there once something needs it.
	const { letterGeometry } = await import("../../web/space/letters/solid.js");
	return letters.map((text) => {
		const { outlines, em } = outlinesOf(shapeName({ text, font, kerning: "auto", spacing: 0 }));
		const solid = letterGeometry(outlines, { depth: em, edge: 0, round: true });
		const [place, index, { start, count }] = [solid.getAttribute("position"), solid.getIndex(), solid.groups[0]];
		let covered = 0;
		for (let i = start; i < start + count; i += 3) {
			const [a, b, c] = [0, 1, 2].map((k) => index.getX(i + k));
			if (place.getZ(a) > 0) covered += ((place.getX(b) - place.getX(a)) * (place.getY(c) - place.getY(a)) - (place.getX(c) - place.getX(a)) * (place.getY(b) - place.getY(a))) / 2;
		}
		return { text, outlines: outlines.length, part: covered / outlines.reduce((sum, outline) => sum + areaOf(outline), 0) };
	});
};
/** How far two pictures are apart: the mean and the most, of 255, and the share of points that differ by more than 8. With `png`, that as a picture, `times` over. */
report.apart = async ({ a, b, png = false, times = 4 }) => {
	const [one, two] = [pictures.get(a), pictures.get(b)];
	if (one.width !== two.width || one.height !== two.height) return { problem: `${one.width}x${one.height} and ${two.width}x${two.height}` };
	const out = new ImageData(one.width, one.height);
	let [sum, most, many] = [0, 0, 0];
	for (let i = 0; i < one.data.length; i += 4) {
		let far = 0;
		for (let k = 0; k < 3; k++) {
			const d = Math.abs(one.data[i + k] - two.data[i + k]);
			sum += d;
			far = Math.max(far, d);
			out.data[i + k] = Math.min(255, d * times);
		}
		out.data[i + 3] = 255;
		most = Math.max(most, far);
		if (far > 8) many++;
	}
	const points = one.width * one.height;
	return { mean: sum / points / 3, most, share: many / points, png: png ? await base64(canvasOf(out)) : null };
};
/** How many points differ at all between two pictures, in the columns from one share of the width to another. */
report.half = ({ a, b, from, to }) => {
	const [one, two] = [pictures.get(a), pictures.get(b)];
	let count = 0;
	for (let y = 0; y < one.height; y++) for (let x = Math.ceil(from * one.width); x < Math.floor(to * one.width); x++) if ([0, 1, 2].some((k) => one.data[(y * one.width + x) * 4 + k] !== two.data[(y * one.width + x) * 4 + k])) count++;
	return count;
};
/** The share of points that are darker in `a` than in `b` by more than so much. */
report.darker = ({ a, b, by }) => {
	const [one, two] = [pictures.get(a).data, pictures.get(b).data];
	let count = 0;
	for (let i = 0; i < one.length; i += 4) if (two[i] + two[i + 1] + two[i + 2] - one[i] - one[i + 1] - one[i + 2] > by * 3) count++;
	return count / (one.length / 4);
};
/** Along a row: the largest step from a point to the next, and the brightest one. */
report.steps = ({ name, y, from, to }) => {
	const { width, height, data } = pictures.get(name);
	const row = Math.floor(y * height) * width;
	let [most, brightest] = [0, 0];
	for (let x = Math.floor(from * width); x < Math.floor(to * width); x++) {
		const at = (row + x) * 4;
		for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(data[at + k] - data[at + 4 + k]));
		brightest = Math.max(brightest, data[at]);
	}
	return { most, brightest };
};
/** A picture of a file, kept as `name`. */
report.load = async ({ name, file }) => {
	const image = await createImageBitmap(await (await fetch(address("", file))).blob());
	const ink = copyOf(image);
	pictures.set(name, ink.getImageData(0, 0, image.width, image.height));
	return [image.width, image.height];
};

/** What the preview shows once nothing changes any more, kept as `name`; and how often it drew. */
report.live = async ({ name, text, files, seconds }) => {
	const own = document.createElement("canvas");
	const made = await opened({ text, files });
	[own.width, own.height] = [made.width, made.height];
	const { configure } = GPUCanvasContext.prototype;
	GPUCanvasContext.prototype.configure = function (settings) {
		return configure.call(this, { ...settings, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
	};
	let [last, count, when] = [null, 0, performance.now()];
	const context = own.getContext("webgpu");
	const preview = await Show.open({ canvas: own, film: made, address, device, space: space3d, told: ({ kind }) => {
		if (kind !== "picture") return;
		last = pointsOf(context.getCurrentTexture());
		when = performance.now();
		count++;
	} });
	GPUCanvasContext.prototype.configure = configure;
	preview.at(seconds);
	const began = performance.now();
	while (performance.now() - when < 900 && performance.now() - began < 30000) await new Promise((done) => setTimeout(done, 50));
	const picture = await last;
	const isBgra = navigator.gpu.getPreferredCanvasFormat() === "bgra8unorm";
	if (isBgra) for (let i = 0; i < picture.data.length; i += 4) [picture.data[i], picture.data[i + 2]] = [picture.data[i + 2], picture.data[i]];
	pictures.set(name, picture);
	const { notes } = preview;
	preview.close();
	made.close();
	return { count, notes, print: printOf(picture) };
};

/** Writes the film as an MP4 to `out/<name>` and answers what the export says of it. */
report.export = async ({ name, ...what }) => {
	const { bytes, ...made } = await show.export({ sound: false, ...what });
	await fetch(`/scratch/out/${name}`, { method: "PUT", body: bytes });
	return made;
};
/** Where a colour is in every frame of a file, down to a share of its height, and with `keep` these frames as pictures `<name> <nth>`. */
report.frames = async ({ file, name, count, fps, color, by = 60, down = 1, keep = [] }) => {
	const videos = new Videos({ address, exact: true });
	const middles = [];
	for (let nth = 0; nth < count; nth++) {
		let source = null;
		for (let round = 0; round < 4 && !source; round++) {
			videos.begin();
			source = videos.frame("a", file, Math.round((nth * 120000) / fps));
			if (!source) await videos.settled(8000);
		}
		if (!source) {
			middles.push(null);
			continue;
		}
		const { image } = source;
		const [width, height] = [image.displayWidth ?? image.width, image.displayHeight ?? image.height];
		const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
		ink.drawImage(image, 0, 0, width, height);
		const picture = ink.getImageData(0, 0, width, height);
		if (keep.includes(nth)) pictures.set(`${name} ${nth}`, picture);
		middles.push(whereIn(picture.data, width, Math.floor(height * down), color, by).middle);
	}
	const info = await videos.describe(file);
	const notes = videos.notes.map((n) => n.problem);
	videos.close();
	return { middles, info, notes };
};
/** Two pictures and `times` their difference next to each other, as one picture. */
report.beside = async ({ names: [a, b], times = 4 }) => {
	const [one, two] = [pictures.get(a), pictures.get(b)];
	const ink = new OffscreenCanvas(one.width * 3, one.height).getContext("2d");
	const far = new ImageData(one.width, one.height);
	for (let i = 0; i < far.data.length; i++) far.data[i] = i % 4 === 3 ? 255 : Math.abs(one.data[i] - two.data[i]) * times;
	for (const [i, picture] of [one, two, far].entries()) ink.putImageData(picture, i * one.width, 0);
	return base64(ink.canvas);
};
report.png = ({ name }) => base64(canvasOf(pictures.get(name)));
report.ready = true;
