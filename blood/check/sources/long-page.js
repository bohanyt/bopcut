// The page of the long export: writes a film of minutes to a file of the browser, as a page writes to one of the
// person's, and reads every frame of it again.

import { held, old } from "./counts.js";
import { openFilm, Show } from "../../web/sources/show.js";
import { Videos } from "../../web/sources/video.js";
import { address, BARS, kept, limited, soundOf, TICKS } from "./readers.js";

const report = { ready: false, share: 0 };
window.check = report;

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}
/** What is held now, and how far the export is. */
report.now = () => ({ share: report.share, minute: minutes.length, ...held(), moduleMB: wasm ? wasm.memory.buffer.byteLength / 1e6 : 0 });

report.old = () => old();

/** When each minute of the film came to the encoder, in milliseconds from the start: its pictures, as the sound runs ahead of them. */
let minutes = [];
let began = 0;
const { encode } = VideoEncoder.prototype;
VideoEncoder.prototype.encode = function (frame, how) {
	const minute = Math.floor(frame.timestamp / 60e6);
	if (began && minute === minutes.length) minutes.push(Math.round(performance.now() - began));
	return encode.call(this, frame, how);
};

/** `most`: so many seconds it may take. What else there is goes to the export as it is. */
report.write = ({ text, files, name, most = 700, ...how }) =>
	limited(
		(async () => {
			const film = openFilm(await module(), text, { files });
			const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
			const show = await Show.open({ canvas, film, address });
			const file = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
			minutes = [];
			began = performance.now();
			const made = await show.export({ file, ...how, progress: (share) => (report.share = share) });
			const ms = Math.round(performance.now() - began);
			show.close();
			film.close();
			await kept(name, await file.getFile());
			return { made, ms, minutes, left: held() };
		})(),
		most,
	);

/**
 * What each frame from `from` to `to` carries: the number of the film behind, that of the small one above it, and
 * how many of its points are green. `small` is where the small one stands, in shares of the picture.
 */
report.read = ({ name, from, to, fps, small }) =>
	limited(
		(async () => {
			const videos = new Videos({ address, exact: true });
			const out = [];
			let ink = null;
			for (let index = from; index < to; index++) {
				let source = null;
				for (let round = 0; round < 4 && !source; round++) {
					videos.begin();
					source = videos.frame("a", `out/${name}`, Math.round(((index + 0.5) / fps) * TICKS));
					if (!source) await videos.settled(8000);
				}
				if (!source) {
					out.push(null);
					continue;
				}
				const { image } = source;
				const [w, h] = [image.displayWidth, image.displayHeight];
				ink ??= new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
				ink.drawImage(image, 0, 0);
				const number = (x, y, width) => {
					const { data } = ink.getImageData(0, Math.floor(y * h), w, 1);
					let n = 0;
					for (let i = 0; i < BARS; i++) if (data[Math.floor((x + ((i + 0.5) / BARS) * width) * w) * 4] > 128) n += 1 << i;
					return n;
				};
				const { data } = ink.getImageData(0, Math.floor(h * 0.78), w, Math.floor(h * 0.2));
				let green = 0;
				for (let i = 0; i < data.length; i += 4) if (data[i + 1] > 150 && data[i] < 110 && data[i + 2] < 110) green++;
				out.push([number(0, 0.5, 1), number(small.x, small.y, small.width), green]);
			}
			const { notes } = videos;
			const info = await videos.describe(`out/${name}`);
			videos.close();
			return { out, notes, info };
		})(),
		300,
	);

report.sound = ({ name, seconds }) => limited(soundOf(`out/${name}`, seconds), 120);

report.ready = true;
