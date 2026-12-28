// The page of the picture checks: asks for pictures and graphics as the player would, and says what came.

import { flattened, Graphics } from "../../web/sources/graphics.js";
import { Pictures } from "../../web/sources/pictures.js";

const report = { ready: false, changes: 0 };
window.check = report;

const address = (kind, name) => `/scratch/media/${name}`;
const pictures = new Pictures({ address, changed: () => report.changes++ });
const graphics = new Graphics({ changed: () => report.changes++ });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

function read(image) {
	const width = image.displayWidth ?? image.naturalWidth ?? image.width;
	const height = image.displayHeight ?? image.naturalHeight ?? image.height;
	const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	ink.drawImage(image, 0, 0);
	return { width, height, data: ink.getImageData(0, 0, width, height).data };
}

async function png(image, width, height) {
	const canvas = new OffscreenCanvas(width, height);
	canvas.getContext("2d").drawImage(image, 0, 0);
	const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

/** A picture by its name: its size, and its colours at `points`, shares of its width and height. */
report.picture = async ({ kind = "media", name, seconds = null, exact = false, points = [] }) => {
	let source = null;
	for (let round = 0; round < 3 && !source; round++) {
		source = pictures.source(kind, name, seconds, exact);
		if (!source) await pictures.settled();
	}
	source ??= pictures.source(kind, name, seconds, exact);
	const notes = pictures.notes.filter((n) => n.name === name).map((n) => n.problem);
	if (!source) return { none: true, notes };
	const { width, height, data } = read(source.image);
	const colors = points.map(([u, v]) => {
		const at = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * 4;
		return [...data.subarray(at, at + 4)];
	});
	return { width, height, version: source.version, colors, notes };
};

/** A graphic: its picture, how often it was painted for 61 frames that show the same, and what is where. */
report.graphic = async (c) => {
	const values = c.settings;
	const layer = { name: c.kind, width: c.width, height: c.height, look: { scaleX: c.look ?? 1, scaleY: c.look ?? 1 }, settings: { get: (name, otherwise) => (name in values ? values[name] : otherwise) } };
	const frame = { width: 1920, height: 1080 };
	let source = graphics.source(layer, frame, c.scale ?? 1);
	if (!source) return { none: true, notes: graphics.notes.map((n) => n.problem) };
	if (c.waits) {
		const first = source.version;
		for (let i = 0; i < 100 && source.version === first; i++) {
			await pause(30);
			source = graphics.source(layer, frame, c.scale ?? 1);
		}
	}
	const before = graphics.painted;
	for (let i = 0; i < 60; i++) graphics.source(layer, frame, c.scale ?? 1);
	const { width, height, data } = read(source.image);
	const q = width / source.size[0];
	const [w, h] = [c.width ?? source.size[0], c.height ?? source.size[1]];
	const reach = [(source.size[0] - w) / 2, (source.size[1] - h) / 2];
	let [area, edge] = [0, 0];
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const a = data[(y * width + x) * 4 + 3];
			area += a / 255;
			if (a > 8 && (x === 0 || y === 0 || x === width - 1 || y === height - 1)) edge++;
		}
	const colors = (c.at ?? []).map(([x, y]) => {
		const [px, py] = [Math.floor((x + reach[0]) * q), Math.floor((y + reach[1]) * (height / source.size[1]))];
		if (px < 0 || py < 0 || px >= width || py >= height) return [0, 0, 0, 0];
		const at = (py * width + px) * 4;
		return [...data.subarray(at, at + 4)];
	});
	return { png: await png(source.image, width, height), width, height, size: [...source.size], pixels: q, again: graphics.painted - before, area: area / (q * (height / source.size[1])), edge, colors };
};

report.unknown = () => {
	const values = {};
	const layer = { name: "sparkles", width: 100, height: 100, look: { scaleX: 1, scaleY: 1 }, settings: { get: (name, otherwise) => (name in values ? values[name] : otherwise) } };
	const first = graphics.source(layer, { width: 1920, height: 1080 }, 1);
	graphics.source(layer, { width: 1920, height: 1080 }, 1);
	return { none: first === null, notes: graphics.notes.filter((n) => n.name === "sparkles").map((n) => n.problem) };
};

report.path = (d) => flattened(d);
report.ready = true;
