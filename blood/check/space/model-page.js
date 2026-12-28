// The page of the 3D checks: asks for the picture of a model as the player would, and opens whole films with one.

import { openFilm, Show } from "../../web/sources/show.js";
import { Models } from "../../web/space/models.js";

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

const address = (_, name) => `/scratch/media/${name}`;
let changes = 0;
let models = new Models({ address, changed: () => changes++ });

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
	let source = models.source(layer, frame, scale);
	if (!source) {
		await models.settled();
		source = models.source(layer, frame, scale);
	}
	if (!source) return { none: true, notes: models.notes.filter((n) => n.name === what.name).map((n) => n.problem) };
	const { image } = source;
	const { width, height } = image;
	const ink = copyOf(image);
	const picture = ink.getImageData(0, 0, width, height);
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
	return { width, height, size: [...source.size], version: source.version, drawn: models.drawn, print: printOf(picture), colors, box: box.map((x, i) => x / (i % 2 ? height : width)), share: count / (width * height), png: png ? await base64(ink.canvas) : null };
};
report.names = async (name) => {
	models.warm(name);
	await models.settled();
	return models.names(name);
};
/** Another set of models that knows nothing of the pictures before. */
report.fresh = () => {
	models.close();
	models = new Models({ address, changed: () => changes++ });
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
	for (let i = 0; i < frames; i++) models.source(layerOf({ ...what, seconds: i / 30 }), { width: 640, height: 360 }, 1);
	return (performance.now() - began) / frames;
};

// Whole films.

const canvas = document.getElementById("film");
let show = null;
let film = null;
report.open = async ({ text, files }) => {
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	film = openFilm(instance.exports, text, { files });
	show = await Show.open({ canvas, film, address });
};
report.stills = async (times, more = {}) => {
	const out = [];
	for (const seconds of times) {
		const image = await show.still({ seconds, ...more });
		const ink = copyOf(image);
		image.close();
		out.push({ seconds, print: printOf(ink.getImageData(0, 0, ink.canvas.width, ink.canvas.height)), png: await base64(ink.canvas) });
	}
	return { pictures: out, notes: show.notes };
};
report.ready = true;
