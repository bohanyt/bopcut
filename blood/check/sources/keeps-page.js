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
import { address, limited } from "./readers.js";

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
/** A clock of the sound for all films, as a page can have one. */
let clock = null;
const card = async () => (device ??= await (await navigator.gpu.requestAdapter()).requestDevice());
const now = () => ({ ...held(), moduleMB: wasm.memory.buffer.byteLength / 1e6 });

/** Opens the film, moves about, plays, takes a still and closes it, so many times. `own`: with a device of its own each time. */
/** Ends the clock that films shared. */
report.hush = async () => {
	await clock?.close();
	clock = null;
};

report.rounds = ({ text, files, times, own = false, plays = true, stills = true, shares = false }) =>
	limited(
		(async () => {
			const during = [];
			for (let i = 0; i < times; i++) {
				const film = openFilm(await module(), text, { files });
				const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
				const show = await Show.open({ canvas, film, address, device: own ? null : await card(), context: shares ? (clock ??= new AudioContext({ sampleRate: 48000 })) : null });
				show.at(2.2);
				await pause(60);
				if (plays) await show.play(0.7);
				await pause(500);
				if (stills) (await show.still({ seconds: 1.2 })).close();
				if (i === 0) during.push(now());
				show.close();
				film.close();
			}
			await pause(300);
			return { during: during[0], after: now() };
		})(),
	);

/** The browser alone, without anything of ours: a file asked for as a whole and left after its first megabyte. */
report.bare = ({ name, times }) =>
	limited(
		(async () => {
			for (let i = 0; i < times; i++) {
				const stop = new AbortController();
				const reader = (await fetch(address("media", name), { headers: { Range: "bytes=0-" }, signal: stop.signal })).body.getReader();
				for (let got = 0; got < 1e6; ) {
					const { done, value } = await reader.read();
					if (done) break;
					got += value.length;
				}
				stop.abort();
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
				const began = performance.now();
				show.at(seconds);
				waits.push(performance.now() - began);
				await pause(50);
				look();
			}
			for (const seconds of plays) {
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
