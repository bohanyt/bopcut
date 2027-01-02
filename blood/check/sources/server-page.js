// The page of the checks with the editor's own server: it knows a project's files from the server's list alone.

import { openFilm, Show } from "../../web/sources/show.js";
import { Mix } from "../../web/sources/sound.js";
import { Videos } from "../../web/sources/video.js";
import { framesOf, goesOn, kept, limited, listOf, numberOf, RATE, soundOf, TICKS } from "./readers.js";

const report = { ready: false };
window.check = report;
const address = (kind, name) => (kind === "media" ? `/media/p/${name}` : null);

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}
/** The files as `openFilm` wants them, from the server's list. */
async function filesOf() {
	const { ok, files } = await (await fetch("/media/p")).json();
	if (!ok) throw Error("the server gave no list");
	return files;
}
const listed = (files) => files.map(({ id, width, height, audio }) => ({ id, width, height, silent: audio === 0 }));

async function opened(text) {
	const list = await filesOf();
	const film = openFilm(await module(), text, { files: listed(list) });
	const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
	return { list, film, show: await Show.open({ canvas, film, address }) };
}
const inkOf = (image) => {
	const ink = new OffscreenCanvas(image.displayWidth ?? image.width, image.displayHeight ?? image.height).getContext("2d", { willReadFrequently: true });
	ink.drawImage(image, 0, 0);
	return ink;
};

report.film = ({ text, times, name }) =>
	limited(
		(async () => {
			const { list, film, show } = await opened(text);
			const stills = [];
			for (const seconds of times) {
				goesOn();
				const image = await show.still({ seconds });
				stills.push(numberOf({ image }).n);
				image.close();
			}
			const photo = inkOf(await show.still({ seconds: 2.5 }));
			const named = ([r, , b]) => (r > 200 && b < 60 ? "red" : b > 200 && r < 60 ? "blue" : "other");
			const sides = [160, 480].map((x) => named(photo.getImageData(x, 180, 1, 1).data)).join(" ");
			const made = await show.export();
			await kept(name, made.bytes);
			const moments = Array.from({ length: 60 }, (_, i) => i / 30 + 1 / 60);
			const { numbers } = await framesOf(`out/${name}`, moments);
			const wrong = numbers.filter((n, k) => n !== (k < 30 ? 30 + k : k - 30)).length;
			const { rms } = await soundOf(`out/${name}`, 3);
			// What the browser's encoders cannot do is no fault of the files.
			const notes = [...show.notes, ...made.notes.filter((one) => one.name)];
			show.close();
			film.close();
			return { list, stills, photo: sides, made: { ...made, bytes: null }, wrong, rms, notes };
		})(),
	);

let videos = null;
let mix = null;
let told = 0;
let reads = 0;
report.begin = () => {
	videos = new Videos({ address, exact: true, changed: () => told++ });
	mix = new Mix({ address, sounds: listOf([{ clip: "c", name: "tone", points: [[0, 1, 0], [70, 1, 70]] }]), rate: RATE });
};
/** A frame and a second of sound from another place of the two long files, with what is open already. */
report.read = () =>
	limited(
		(async () => {
			const seconds = [2, 33][reads++];
			let source = null;
			for (let round = 0; round < 6 && !source; round++) {
				videos.begin();
				source = videos.frame("a", "long", seconds * TICKS);
				if (!source) await videos.settled(8000);
			}
			// Of 144 points of the picture, how many are red.
			let red = 0;
			if (source) {
				const ink = inkOf(source.image);
				for (let i = 0; i < 144; i++) {
					const [r, g, b] = ink.getImageData(20 + (i % 16) * 40, 20 + Math.floor(i / 16) * 40, 1, 1).data;
					if (r > 200 && g < 60 && b < 60) red++;
				}
			}
			let sum = 0;
			let count = 0;
			for await (const piece of mix.render(seconds, seconds + 1))
				for (const v of piece.getChannelData(0)) {
					sum += v * v;
					count++;
				}
			return { red, level: Math.sqrt(sum / count), told, videoNotes: videos.notes, soundNotes: mix.notes };
		})(),
	);

report.absent = ({ text, times }) =>
	limited(
		(async () => {
			videos.close();
			mix.close();
			const { film, show } = await opened(text);
			const stills = [];
			let green = 0;
			for (const seconds of times) {
				goesOn();
				const image = await show.still({ seconds });
				stills.push(numberOf({ image }).n);
				if (seconds === times[0]) {
					const { data } = inkOf(image).getImageData(0, 280, 640, 80);
					for (let i = 0; i < data.length; i += 4) if (data[i + 1] > 150 && data[i] < 100) green++;
				}
				image.close();
				show.at(seconds);
				await new Promise((done) => setTimeout(done, 300));
			}
			const { notes } = show;
			show.close();
			film.close();
			return { stills, green, notes };
		})(),
	);

report.ready = true;
