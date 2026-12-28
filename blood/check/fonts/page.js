// The page of the font checks: a project in the preview, and the same moment as a still picture or out of an export.

import { fonts } from "../../web/fonts/fonts.js";
import { openFilm, Show } from "../../web/sources/show.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

const ink = document.getElementById("exact").getContext("2d");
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
	show = await Show.open({ canvas: document.getElementById("film"), film, address: () => null });
};
report.at = (seconds) => show.at(seconds);
report.edit = (text) => {
	film.open(text);
	show.changed();
};
report.own = (list) => fonts.own(list);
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
	await new Promise((done, fail) => {
		video.onseeked = done;
		video.onerror = () => fail(Error(video.error?.message));
		video.currentTime = (to - from) / 2;
	});
	ink.drawImage(video, 0, 0);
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
