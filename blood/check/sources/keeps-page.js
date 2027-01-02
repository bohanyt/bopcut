// The page of the checks for what stays in memory: a film opened, played and closed again and again, and one of
// 100 files and 1,000 clips.

import { held } from "./counts.js";
import { Drawer } from "../../web/gpu/drawer.js";
import { Player } from "../../web/player/player.js";
import { openFilm, Show } from "../../web/sources/show.js";
import { Mix } from "../../web/sources/sound.js";
import { Sources } from "../../web/sources/sources.js";
import { Videos } from "../../web/sources/video.js";
import { Input } from "mediabunny";
import { address, goesOn, limited } from "./readers.js";

const report = { ready: false, kinds: { Show, Player, Drawer, Sources, Videos, Mix, Input } };
window.check = report;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}
let device = null;
const card = async () => (device ??= await (await navigator.gpu.requestAdapter()).requestDevice());
const now = () => ({ ...held(), moduleMB: wasm.memory.buffer.byteLength / 1e6 });

/** Opens the film, moves about, plays, takes a still and closes it, so many times. `own`: with a device of its own each time. */
report.rounds = ({ text, files, times, own = false }) =>
	limited(
		(async () => {
			const during = [];
			for (let i = 0; i < times; i++) {
				const film = openFilm(await module(), text, { files });
				const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
				const show = await Show.open({ canvas, film, address, device: own ? null : await card() });
				show.at(2.2);
				await pause(60);
				await show.play(0.7);
				await pause(500);
				(await show.still({ seconds: 1.2 })).close();
				if (i === 0) during.push(now());
				show.close();
				film.close();
			}
			await pause(300);
			return { during: during[0], after: now() };
		})(),
	);

/**
 * A film whose cards change: `lost` breaks its card so many times, each time it has shown a moment; else the page hands it
 * another one while the first still works. What is held at the end, and with `midway` closed while the card is gone.
 */
report.cards = ({ text, files, times, lost, midway = false }) =>
	limited(
		(async () => {
			const cards = [];
			const next = async () => (cards.push(await (await navigator.gpu.requestAdapter()).requestDevice()), cards.at(-1));
			// A film with cards of its own asks for them itself: they are caught on the way.
			const ask = GPUAdapter.prototype.requestDevice;
			if (lost) GPUAdapter.prototype.requestDevice = async function (...args) {
				const made = await ask.apply(this, args);
				cards.push(made);
				return made;
			};
			const film = openFilm(await module(), text, { files });
			const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
			let pictures = 0;
			const show = await Show.open({ canvas, film, address, device: lost ? null : await next(), told: ({ kind }) => kind === "picture" && pictures++ });
			const most = [];
			for (let i = 0; i < times; i++) {
				show.at(0.7 + i * 0.1);
				await pause(400);
				most.push(held().textures);
				if (lost) cards.at(-1).destroy();
				else show.use(await next());
				if (!(midway && i === times - 1)) await pause(500);
			}
			const seen = pictures;
			show.close();
			film.close();
			await pause(1500);
			GPUAdapter.prototype.requestDevice = ask;
			const after = now();
			for (const one of cards) one.destroy();
			return { most, seen, cards: cards.length, after };
		})(),
	);

/** The browser alone, without anything of ours: the same requests, `[address, range]`, read to their ends, so many times. */
report.bare = ({ requests, times }) =>
	limited(
		(async () => {
			for (let i = 0; i < times; i++) {
				const held = [];
				for (const [from, range] of requests) {
					const reader = (await fetch(from, { headers: range ? { Range: range } : {} })).body.getReader();
					for (;;) {
						const { done, value } = await reader.read();
						if (done) break;
						held.push(value);
					}
				}
				await pause(100);
			}
		})(),
	);

let show = null;
let film = null;
/** The largest value each number had. */
const most = {};
const look = () => {
	for (const [name, n] of Object.entries({ ...show.stats, left: 0, ...now() })) if (typeof n === "number") most[name] = Math.max(most[name] ?? 0, n);
};

/** Opens the wide project. Its files are a few real ones under many names. `photo` is the size of the photos made here. */
report.wide = ({ text, files, photo }) =>
	limited(
		(async () => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
			const pictures = new Map();
			for (const { id } of files.filter((one) => one.id.startsWith("photo"))) {
				const ink = new OffscreenCanvas(...photo).getContext("2d");
				ink.fillStyle = `hsl(${Number(id.slice(6)) * 18} 80% 50%)`;
				ink.fillRect(0, 0, ...photo);
				pictures.set(id, URL.createObjectURL(await ink.canvas.convertToBlob({ type: "image/jpeg" })));
			}
			const real = { video: "steady.mp4", sound: "tone.wav" };
			const from = (kind, name) => pictures.get(name) ?? `${address("media", real[name.split("-")[0]])}?of=${name}`;
			const began = performance.now();
			film = openFilm(await module(), text, { files });
			const opened = performance.now() - began;
			show = await Show.open({ canvas, film, address: from, device: await card() });
			return { opened: Math.round(opened), seconds: film.seconds };
		})(),
	);

/** Goes to these seconds one after the other, then plays from each of `plays` for a while. */
report.walk = ({ times, plays }) =>
	limited(
		(async () => {
			const waits = [];
			for (const seconds of times) {
				goesOn();
				const began = performance.now();
				show.at(seconds);
				waits.push(performance.now() - began);
				await pause(50);
				look();
			}
			for (const seconds of plays) {
				goesOn();
				await show.play(seconds);
				for (let i = 0; i < 8; i++) {
					await pause(100);
					look();
				}
				show.stop();
			}
			waits.sort((a, b) => a - b);
			return { most, middle: waits[Math.floor(waits.length / 2)], slowest: waits.at(-1), notes: show.notes };
		})(),
	);

report.end = async () => {
	show.close();
	film.close();
	await pause(300);
	return now();
};

report.ready = true;
