// The page of the picture checks: asks for pictures and graphics as the player would, and says what came.

import { flattened, Graphics } from "../../web/sources/graphics.js";
import { Emoji } from "../../web/sources/emoji.js";
import { Pictures } from "../../web/sources/pictures.js";

const report = { ready: false, changes: 0 };
window.check = report;

/** The longest side of all canvases that were made. */
let longest = 0;
const Plain = window.OffscreenCanvas;
window.OffscreenCanvas = class extends Plain {
	constructor(width, height) {
		super(width, height);
		longest = Math.max(longest, width, height);
	}
};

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
	longest = 0;
	const values = c.settings;
	const layer = { name: c.kind, width: c.width, height: c.height, look: { scaleX: c.look?.[0] ?? c.look ?? 1, scaleY: c.look?.[1] ?? c.look ?? 1 }, settings: { get: (name, otherwise) => (name in values ? values[name] : otherwise) } };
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
	return { longest, png: await png(source.image, width, height), width, height, size: [...source.size], pixels: q, again: graphics.painted - before, area: area / (q * (height / source.size[1])), edge, colors };
};

/** A sticker without a file, in a box: its picture, the box of its ink as shares, how many colours it has, how often it was painted. */
report.emoji = async ({ name, width = 200, height = 200, look = 1, again = 20 }) => {
	const emoji = new Emoji();
	const layer = { name, width, height, look: { scaleX: look, scaleY: look } };
	const source = emoji.source(layer, 1);
	const notes = emoji.notes.map((n) => n.problem);
	if (!source) return { none: true, draws: emoji.draws(name), notes };
	for (let i = 0; i < again; i++) emoji.source(layer, 1);
	const { width: w, height: h, data } = read(source.image);
	let [left, top, right, bottom] = [w, h, -1, -1];
	const colors = new Set();
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const at = (y * w + x) * 4;
			if (data[at + 3] < 128) continue;
			[left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
			colors.add(`${data[at] >> 5},${data[at + 1] >> 5},${data[at + 2] >> 5}`);
		}
	return { draws: emoji.draws(name), notes, width: w, height: h, size: [...source.size], ink: [left / w, top / h, (right + 1) / w, (bottom + 1) / h], colors: colors.size, painted: emoji.painted, png: await png(source.image, w, h) };
};

/**
 * A graphic that moves by itself, at these seconds: how much of its box is covered at each, whether it reaches the
 * edge of its picture, whether another painter makes the very same picture, and how much of some places is covered.
 */
report.moving = async (c) => {
	const out = [];
	const at = (seconds) => ({ name: c.kind, width: c.width, height: c.height, seconds, duration: c.duration, look: { scaleX: 1, scaleY: 1 }, settings: { get: (name, otherwise) => (name in c.settings ? c.settings[name] : otherwise) } });
	const layer = at(0);
	for (const seconds of c.times) {
		layer.seconds = seconds;
		const source = graphics.source(layer, { width: 1920, height: 1080 }, 1);
		if (!source) return { none: true };
		const version = source.version;
		const { width, height, data } = read(source.image);
		const other = new Graphics().source(at(seconds), { width: 1920, height: 1080 }, 1);
		const twin = read(other.image).data;
		let isSame = twin.length === data.length;
		for (let i = 0; i < data.length && isSame; i++) isSame = data[i] === twin[i];
		let [area, edge] = [0, 0];
		const reach = [(source.size[0] - c.width) / 2, (source.size[1] - c.height) / 2];
		const parts = (c.parts ?? []).map(() => 0);
		for (let y = 0; y < height; y++)
			for (let x = 0; x < width; x++) {
				const a = data[(y * width + x) * 4 + 3];
				if (!a) continue;
				area += a / 255;
				if (a > 8 && (x === 0 || y === 0 || x === width - 1 || y === height - 1)) edge++;
				// Shares of the box.
				const [u, v] = [(x + 0.5 - reach[0]) / c.width, (y + 0.5 - reach[1]) / c.height];
				(c.parts ?? []).forEach((p, i) => {
					if (p.round ? Math.hypot(u * 2 - 1, v * 2 - 1) < p.round : u >= p[0] && u < p[2] && v >= p[1] && v < p[3]) parts[i] += a / 255;
				});
			}
		out.push({ seconds, area, share: area / (c.width * c.height), edge, isSame, version, parts, reach: reach[0], png: c.keep?.includes(seconds) ? await png(source.image, width, height) : null });
	}
	return { out };
};

report.unknown = () => {
	const values = {};
	const layer = { name: "made-up", width: 100, height: 100, look: { scaleX: 1, scaleY: 1 }, settings: { get: (name, otherwise) => (name in values ? values[name] : otherwise) } };
	const first = graphics.source(layer, { width: 1920, height: 1080 }, 1);
	graphics.source(layer, { width: 1920, height: 1080 }, 1);
	return { none: first === null, notes: graphics.notes.filter((n) => n.name === "made-up").map((n) => n.problem) };
};

report.path = (d) => flattened(d);
report.ready = true;
