// The page of the check `frames`: draws a film as the preview does and writes it as the export window does. What came
// of it goes to the check as plain bytes, which compares them outside the browser.

import { openFilm, Show } from "../../web/sources/show.js";
import { space3d } from "../../web/space/source.js";

const report = { ready: false, faults: [] };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));
window.addEventListener("unhandledrejection", (e) => (report.error ??= String(e.reason?.stack ?? e.reason)));

const address = (kind, name) => (kind === "light" ? null : `/scratch/media/${name}`);
const kept = async (name, bytes) => {
	const answer = await fetch(`/scratch/out/${name}`, { method: "PUT", body: bytes });
	if (!answer.ok) throw Error(`${name} could not be kept`);
};

// A software card shows a canvas but lets no page draw it on another one, so its texture is copied.
const { configure } = GPUCanvasContext.prototype;
const devices = new WeakMap();
GPUCanvasContext.prototype.configure = function (settings) {
	devices.set(this, settings.device);
	return configure.call(this, { ...settings, usage: (settings.usage ?? GPUTextureUsage.RENDER_ATTACHMENT) | GPUTextureUsage.COPY_SRC });
};
/** The pixels of a canvas as RGBA. To be called right after it was drawn, before anything is waited for. */
async function pixels(canvas) {
	const context = canvas.getContext("webgpu");
	const device = devices.get(context);
	const texture = context.getCurrentTexture();
	const { width, height, format } = texture;
	const row = Math.ceil((width * 4) / 256) * 256;
	const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	const encoder = device.createCommandEncoder();
	encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
	device.queue.submit([encoder.finish()]);
	await buffer.mapAsync(GPUMapMode.READ);
	const from = new Uint8Array(buffer.getMappedRange());
	const out = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y++) out.set(from.subarray(y * row, y * row + width * 4), y * width * 4);
	buffer.destroy();
	if (format.startsWith("bgra")) for (let i = 0; i < out.length; i += 4) [out[i], out[i + 2]] = [out[i + 2], out[i]];
	return out;
}

// Every still and every export has a drawer of its own, and a card that is a program takes seconds to compile for each. The
// same program is the same whoever asks for it.
const [made, named] = [new WeakMap(), new WeakMap()];
const nameOf = (thing) => {
	if (!named.has(thing)) named.set(thing, `#${Math.random()}`);
	return named.get(thing);
};
/** What a device made under this name before. Another device can use nothing of it. */
const known = (device, key, make) => {
	if (!made.has(device)) made.set(device, new Map());
	const map = made.get(device);
	if (!map.has(key)) map.set(key, make());
	return map.get(key);
};
const keyOf = (what) => JSON.stringify(what, (_, value) => (value instanceof GPUShaderModule || value instanceof GPUPipelineLayout || value instanceof GPUBindGroupLayout ? nameOf(value) : value));
const { createShaderModule, createBindGroupLayout, createPipelineLayout, createRenderPipeline } = GPUDevice.prototype;
GPUDevice.prototype.createBindGroupLayout = function (what) {
	return known(this, `b${keyOf(what)}`, () => createBindGroupLayout.call(this, what));
};
GPUDevice.prototype.createPipelineLayout = function (what) {
	return known(this, `p${keyOf(what)}`, () => createPipelineLayout.call(this, what));
};
GPUDevice.prototype.createShaderModule = function (what) {
	return known(this, `m${what.code}`, () => createShaderModule.call(this, what));
};
GPUDevice.prototype.createRenderPipeline = function (what) {
	return known(this, `r${keyOf(what)}`, () => createRenderPipeline.call(this, what));
};

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}
let device = null;
async function card() {
	if (device) return device;
	const adapter = (await navigator.gpu.requestAdapter()) ?? (await navigator.gpu.requestAdapter({ forceFallbackAdapter: true }));
	device = await adapter.requestDevice();
	device.addEventListener("uncapturederror", ({ error }) => report.faults.push(error.message.slice(0, 300)));
	// An export without a card draws plain pictures on a 2D canvas. What a person with one gets is asked for here.
	if (!new URLSearchParams(location.search).has("plain")) Object.defineProperty(device, "adapterInfo", { value: { vendor: "a card", architecture: "", description: "" } });
	return device;
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const limited = (work, seconds) => Promise.race([work, new Promise((_, fail) => setTimeout(() => fail(Error(`no answer after ${seconds} s`)), seconds * 1000))]);

/**
 * One film. `pictures` are the numbers of its pictures that are looked at, `shares` the sizes of the preview. Everything goes to
 * `out/<id>-…`. `asked` has what the export is given besides. `plays`: it is played as well, and what showed then is kept with its time.
 */
report.film = ({ id, text, files, pictures, shares = [1], asked = [{}], plays = false, isStill = false }) =>
	limited(
		(async () => {
			const film = openFilm(await module(), text, { files });
			const canvas = Object.assign(document.createElement("canvas"), { width: film.width, height: film.height });
			let last = null;
			let isPlaying = null;
			const show = await Show.open({
				canvas, film, address, device: await card(), space: space3d,
				told: ({ kind, seconds }) => {
					if (kind !== "picture") return;
					last = pixels(canvas);
					if (isPlaying) isPlaying.push({ seconds, left: { ...show.stats.left }, standIns: show.stats.standIns, late: show.stats.late, data: last });
				},
			});
			const took = { still: 0, shown: 0, kept: 0, export: 0 };
			const at = (index) => (index + 0.25) / film.fps;
			const out = { seconds: film.seconds, fps: film.fps, shown: [], exports: [], played: [] };
			try {
				for (const share of shares) {
					const [width, height] = [film.width, film.height].map((side) => Math.max(1, Math.round(side * share)));
					show.resize(width, height);
					for (const index of pictures.length > 2 && (isStill || share !== 1) ? pictures.slice(1, 3) : pictures) {
						const t0 = performance.now();
						const image = await show.still({ seconds: at(index), width, height });
						took.still += performance.now() - t0;
						const ink = new OffscreenCanvas(width, height).getContext("2d");
						ink.drawImage(image, 0, 0);
						image.close();
						const still = ink.getImageData(0, 0, width, height).data;
						await kept(`${id}-s${share}-${index}.raw`, still);
						if (isStill) {
							out.shown.push({ index, share, width, height });
							continue;
						}
						// What a person sees once nothing more arrives. Nobody tells when that is, so it ends as soon as the two are
						// alike; a preview that stays another picture is waited for a while. The reader of a see-through video takes
						// seconds for a jump back where there is no card.
						last = null;
						show.at(at(index));
						let seen = null;
						for (let quiet = performance.now(); performance.now() - quiet < 6000; await pause(15)) {
							if (!last) {
								if (performance.now() - quiet > 250) show.changed();
								continue;
							}
							const now = await last;
							if (now === seen) continue;
							quiet = performance.now();
							seen = now;
							// What is still on its way may look the same, such as a video below another one: it has to come, too.
							const { sources, spaces } = show.stats.left;
							if (sources + spaces === 0 && still.every((x, i) => Math.abs(x - now[i]) < 2)) break;
						}
						took.shown += performance.now() - t0;
						(took.each ??= []).push(Math.round(performance.now() - t0));
						const name = `${id}-p${share}-${index}.raw`;
						await kept(name, seen);
						out.shown.push({ name, index, share, width, height, left: { ...show.stats.left } });
					}
				}
				for (const [i, { looks = [], ...given }] of asked.entries()) {
					// What the film shows at the moments of these pictures of the file, as large as the file.
					const { from = 0, fps = film.fps, width = film.width, height = film.height } = given;
					for (const nth of looks) {
						const image = await show.still({ seconds: from + nth / fps, width, height });
						const ink = new OffscreenCanvas(width, height).getContext("2d");
						ink.drawImage(image, 0, 0);
						image.close();
						await kept(`${id}-x${i}-${nth}.raw`, ink.getImageData(0, 0, width, height).data);
					}
					const began = performance.now();
					const made = await show.export(given);
					const name = `${id}-e${i}.${given.as ?? "mp4"}`;
					await kept(name, made.bytes);
					took.export += performance.now() - began;
					out.exports.push({ ...made, bytes: null, name, given, ms: Math.round(performance.now() - began) });
				}
				if (plays) {
					show.resize(film.width, film.height);
					show.at(0);
					// All that the first picture shows is loaded before anybody presses play.
					do await pause(300);
					while (show.stats.left.sources + show.stats.left.spaces > 0);
					isPlaying = [];
					await show.play(0);
					while (show.playing) await pause(20);
					const list = isPlaying;
					isPlaying = null;
					// Each picture of the screen beside the one that an export has for its time, or one near by: a video may be a
					// picture behind while it plays.
					const stills = new Map();
					const still = async (index) => {
						if (!stills.has(index)) {
							const image = await show.still({ seconds: at(index) });
							const ink = new OffscreenCanvas(image.width, image.height).getContext("2d");
							ink.drawImage(image, 0, 0);
							stills.set(index, ink.getImageData(0, 0, image.width, image.height).data);
						}
						return stills.get(index);
					};
					const step = Math.max(1, Math.ceil(list.length / 14));
					for (const { data, ...one } of list.filter((_, i) => i % step === 0)) {
						const index = Math.floor(one.seconds * film.fps + 1e-4);
						const seen = await data;
						const offs = [];
						for (const near of [0, -1, 1, -2, -3, -4]) {
							if (index + near < 0 || index + near >= Math.round(film.seconds * film.fps)) continue;
							const other = await still(index + near);
							let count = 0;
							for (let i = 0; i < seen.length; i += 4) if (Math.abs(seen[i] - other[i]) > 8 || Math.abs(seen[i + 1] - other[i + 1]) > 8 || Math.abs(seen[i + 2] - other[i + 2]) > 8) count++;
							offs.push([near, count / (seen.length / 4)]);
							if (!count) break;
						}
						const best = offs.reduce((x, y) => (y[1] < x[1] ? y : x));
						if (best[1] > 0.0005) await kept(`${id}-r-${index}.raw`, seen);
						out.played.push({ ...one, index, near: best[0], off: best[1] });
					}
				}
				out.notes = show.notes;
				out.faults = report.faults.splice(0);
				out.took = took;
				return out;
			} finally {
				show.close();
				film.close();
			}
		})(),
		300,
	);

/** Every block that reaches the loudspeaker, in the order it came. */
async function tapOf(context) {
	const code = `class Tap extends AudioWorkletProcessor { process([i]) { this.port.postMessage([(i[0] ?? new Float32Array(128)).slice(), (i[1] ?? i[0] ?? new Float32Array(128)).slice()]); return true; } } registerProcessor("tap", Tap);`;
	await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
	const tap = new AudioWorkletNode(context, "tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: "explicit" });
	tap.connect(context.destination);
	const blocks = [];
	tap.port.onmessage = ({ data }) => blocks.push(data);
	return [tap, blocks];
}

/** The sounds of a film, as they are heard while it plays and as each of `asked` writes them. */
report.sounds = ({ id, text, files, asked }) =>
	limited(
		(async () => {
			const film = openFilm(await module(), text, { files });
			const canvas = Object.assign(document.createElement("canvas"), { width: 36, height: 64 });
			const context = new AudioContext({ sampleRate: 48000 });
			const [tap, blocks] = await tapOf(context);
			const show = await Show.open({ canvas, film, address, device: await card(), space: space3d, context, output: () => tap });
			try {
				const out = { exports: [], seconds: film.seconds };
				await show.play(0);
				while (show.playing) await pause(30);
				await pause(200);
				const heard = new Float32Array(blocks.length * 256);
				blocks.forEach(([left, right], k) => {
					for (let i = 0; i < 128; i++) [heard[k * 256 + 2 * i], heard[k * 256 + 2 * i + 1]] = [left[i], right[i]];
				});
				await kept(`${id}-h.f32`, heard);
				out.late = show.stats.late;
				for (const [i, given] of asked.entries()) {
					const made = await show.export(given);
					const name = `${id}-a${i}.${given.as ?? "mp4"}`;
					await kept(name, made.bytes);
					out.exports.push({ ...made, bytes: null, name, given });
				}
				out.notes = show.notes;
				return out;
			} finally {
				show.close();
				film.close();
				await context.close();
			}
		})(),
		120,
	);

report.ready = true;
