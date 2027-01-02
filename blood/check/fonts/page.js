// The page of the font checks: a project in the preview, and the same moment as a still picture or out of an export.

import { fonts } from "../../web/fonts/fonts.js";
import { openFilm, Show } from "../../web/sources/show.js";
import { Texts } from "../../web/sources/text.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

const canvas = document.getElementById("film");
const ink = document.getElementById("exact").getContext("2d");

// The software card of the checks shows nothing on the canvas itself, so each picture is copied from its texture right
// after it was drawn. For that the canvas gets one more use.
let device = null;
const { configure } = GPUCanvasContext.prototype;
GPUCanvasContext.prototype.configure = function (settings) {
	if (this.canvas === canvas) device = settings.device;
	return configure.call(this, { ...settings, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
};
async function pixels() {
	const texture = canvas.getContext("webgpu").getCurrentTexture();
	const { width, height, format } = texture;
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
	if (format.startsWith("bgra")) for (let i = 0; i < image.data.length; i += 4) [image.data[i], image.data[i + 2]] = [image.data[i + 2], image.data[i]];
	const flat = new OffscreenCanvas(width, height);
	flat.getContext("2d").putImageData(image, 0, 0);
	const bytes = new Uint8Array(await (await flat.convertToBlob()).arrayBuffer());
	let text = "";
	for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
	return btoa(text);
}
/** Every picture the preview has shown since the film was opened or changed, as a PNG. */
let shown = [];
const told = ({ kind }) => kind === "picture" && shown.push(pixels());
report.pictures = () => Promise.all(shown);
let wasm = null;
let show = null;
let film = null;

report.open = async (text) => {
	if (!wasm) {
		const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
		instance.exports._initialize?.();
		wasm = instance.exports;
	}
	film = openFilm(wasm, text, { files: [] });
	shown = [];
	show = await Show.open({ canvas, film, address: () => null, told });
};
report.at = (seconds) => show.at(seconds);

/**
 * A text by itself that gets another font, as after an edit of its project: whether it has its old picture meanwhile
 * (`kept`), what the text of another clip has (`other`), and whether a new one comes with the font (`then`).
 */
report.swap = async (content, before, after) => {
	const texts = new Texts();
	const now = { content, fontSize: 16, fontFamily: before };
	const layer = { clip: "text", settings: { get: (name, rest) => now[name] ?? rest }, look: { scaleX: 1, scaleY: 1 }, typed: 1, letters: null, words: [] };
	const paint = (one) => texts.source(one, { width: 640, height: 360 });
	const { version } = paint(layer);
	now.fontFamily = after;
	const kept = paint(layer)?.version === version;
	const other = paint({ ...layer, clip: "another" });
	await texts.settled();
	const then = paint(layer).version === version + 1;
	texts.close();
	return { kept, other, then };
};
report.own = (list) => fonts.own(list);
let release = () => {};
report.keep = (families) => void (release = fonts.keep(families));
report.release = () => release();
/** How wide these words are at 100 pixels in the font with these bytes. */
report.wide = async (base64, words) => {
	const face = await new FontFace("Wide", Uint8Array.from(atob(base64), (one) => one.charCodeAt(0)), { weight: "100 900" }).load();
	document.fonts.add(face);
	const ink = new OffscreenCanvas(1, 1).getContext("2d");
	ink.font = '100px "Wide"';
	const { width } = ink.measureText(words);
	document.fonts.delete(face);
	return width;
};
report.here = () => fonts.here();
report.notes = () => show.notes;

/** Draws the exact picture of a second on the lower canvas. */
report.still = async (seconds) => {
	const notes = [];
	const picture = await show.still({ seconds, notes });
	ink.drawImage(picture, 0, 0);
	picture.close();
	return notes;
};

/** Exports a part, and draws the picture in its middle on the lower canvas, as the browser plays it. */
report.export = async (from, to) => {
	const made = await show.export({ from, to, sound: false });
	const video = Object.assign(document.createElement("video"), { muted: true, src: URL.createObjectURL(new Blob([made.bytes], { type: "video/mp4" })) });
	const at = (to - from) / 2;
	await new Promise((done, fail) => {
		// "seeked" can come before the frame does: on a busy computer there is no picture to draw by then.
		const look = () => video.requestVideoFrameCallback((_, { mediaTime }) => (Math.abs(mediaTime - at) < 0.1 ? done() : look()));
		look();
		video.onerror = () => fail(Error(video.error?.message));
		video.currentTime = at;
	});
	// On a busy computer it is there a moment after the browser says so: until then nothing is drawn.
	const { width, height } = ink.canvas;
	ink.clearRect(0, 0, width, height);
	for (let tries = 0; tries < 100 && !ink.getImageData(0, 0, 1, 1).data[3]; tries++) {
		if (tries) await new Promise((done) => setTimeout(done, 50));
		ink.drawImage(video, 0, 0);
	}
	return made.notes;
};

const pixelsOf = async (base64) => {
	const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
	const own = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
	own.drawImage(picture, 0, 0);
	return own.getImageData(0, 0, picture.width, picture.height).data;
};
/** How alike two pictures are in dB, 99 for the same, and how many points of the first are lit. */
report.compare = async (one, other) => {
	const [a, b] = [await pixelsOf(one), await pixelsOf(other)];
	let [sum, lit] = [0, 0];
	for (let i = 0; i < a.length; i++) {
		sum += (a[i] - b[i]) ** 2;
		if (i % 4 === 1 && a[i] > 100) lit++;
	}
	return { alike: sum === 0 ? 99 : Math.min(99, 10 * Math.log10((255 * 255 * a.length) / sum)), lit };
};
report.ready = true;
