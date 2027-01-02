// The page of run.mjs and measure.mjs: writes a made-up film with `exportFilm`, encoded by the graphics card's encoder behind
// the server or by the browser, and gives its pictures as they went in. Each carries its number as eight bars.

import { openEncoder } from "../../web/encode/encode.js";
import { Nv12, readsRight } from "../../web/encode/nv12.js";
import { exportFilm } from "../../web/sources/export.js";

const SHADER = /* wgsl */ `
@group(0) @binding(0) var<uniform> now: vec4f; // the number of the picture, width, height, grain
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(vec2f(vec2u(i & 1, i >> 1)) * 4 - 1, 0, 1); }
fn chance(p: vec3u) -> f32 {
	var h = p.x * 1664525u + p.y * 22695477u + p.z * 1013904223u;
	h = (h ^ (h >> 15u)) * 2246822519u; h = (h ^ (h >> 13u)) * 3266489917u;
	return f32((h ^ (h >> 16u)) & 0xffffu) / 65535.0;
}
@fragment fn paint(@builtin(position) at: vec4f) -> @location(0) vec4f {
	let size = now.yz; let n = now.x; let p = at.xy / size;
	if (p.y < 0.08) { return vec4f(vec3f(f32((u32(n) >> u32(p.x * 8)) & 1)), 1); }
	// A slope that drifts, hills with fine lines, a disc and a card that move, as a person before a wall.
	var c = mix(vec3f(0.16, 0.22, 0.34), vec3f(0.72, 0.55, 0.42), p.y + 0.1 * sin(p.x * 5 + n * 0.02));
	let hills = sin((at.x + n * 3) * 0.021) * 0.06 + sin((at.x + n * 3) * 0.13) * 0.012 + 0.62;
	if (p.y > hills) { c = mix(vec3f(0.12, 0.35, 0.18), vec3f(0.42, 0.56, 0.2), 0.5 + 0.5 * sin(at.x * 0.9 + n * 2.7) * sin(at.y * 0.7)); }
	let middle = vec2f(0.5 + 0.2 * sin(n * 0.05), 0.42 + 0.05 * cos(n * 0.07)) * size;
	let far = length(at.xy - middle) / size.x;
	c = mix(vec3f(0.86, 0.62, 0.5) * (1.1 - far * 1.5), c, smoothstep(0.24, 0.245, far));
	let card = abs(at.xy - vec2f(fract(n * 0.008) * 1.4 - 0.2, 0.85) * size) / size.x;
	if (card.x < 0.16 && card.y < 0.06) { c = select(vec3f(0.95, 0.15, 0.25), vec3f(1), fract(at.x / size.x * 24) < 0.3 && card.y < 0.03); }
	return vec4f(c + (chance(vec3u(vec2u(at.xy), u32(n))) - 0.5) * now.w, 1);
}`;

/** `draw(index)` answers the canvas with that picture. */
function painter(device, { width, height, grain = 0.05 }) {
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("webgpu");
	const format = navigator.gpu.getPreferredCanvasFormat();
	context.configure({ device, format, alphaMode: "opaque" });
	const module = device.createShaderModule({ code: SHADER });
	const pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module }, fragment: { module, targets: [{ format }] } });
	const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }] });
	return (index) => {
		device.queue.writeBuffer(buffer, 0, new Float32Array([index, width, height, grain]));
		const encoder = device.createCommandEncoder();
		const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" }] });
		pass.setPipeline(pipeline);
		pass.setBindGroup(0, group);
		pass.draw(3);
		pass.end();
		device.queue.submit([encoder.finish()]);
		return canvas;
	};
}

/** A tone that begins at each whole second, as loud as it may be, in place of a `Mix`. */
const RATE = 48000;
const beeps = {
	rate: RATE,
	async *render(from, to, { signal, progress } = {}) {
		for (let at = from; at < to; at += 1) {
			if (signal?.aborted) throw signal.reason;
			const buffer = new AudioBuffer({ length: Math.round((Math.min(to, at + 1) - at) * RATE), numberOfChannels: 2, sampleRate: RATE });
			for (let c = 0; c < 2; c++) buffer.getChannelData(c).forEach((_, i, all) => (all[i] = i < RATE / 10 ? 0.5 * Math.sin((i / RATE) * 2 * Math.PI * 880) : 0));
			progress?.((at - from) / (to - from));
			yield buffer;
		}
	},
};

const check = (window.check = { ready: false });
/** What the page said of how it encodes. */
const told = [];
const info = console.info;
console.info = (...words) => (told.push(words.join(" ")), info.apply(console, words));
let stop = null;
check.stop = () => stop?.abort();
const device = await (await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" }))?.requestDevice().catch((error) => (check.error = error.message));

/**
 * Writes a film and hands it to the server as `name`. `way`: "card" or "browser". `to`: "memory", or "disk", a file of the
 * browser's own. `canvas`: the pictures come on one without a card. `stopAt`: it is stopped at that picture. `address` and
 * `quiet` as `openEncoder` has them. `breaks`: the file takes no more after so many bytes, as on a full disk.
 */
check.film = async ({ name, width, height, fps, seconds, bitrate, way, to = "memory", canvas = false, stopAt = -1, address = "/encode", quiet, sound = true, grain, breaks = 0 }) => {
	const draw = painter(device, { width, height, grain });
	const ink = canvas ? new OffscreenCanvas(width, height).getContext("2d") : null;
	stop = new AbortController();
	const shares = [];
	const folder = to === "disk" ? await navigator.storage.getDirectory() : null;
	let file = await folder?.getFileHandle(name, { create: true });
	if (breaks) {
		const real = file;
		file = { getFile: () => real.getFile(), remove: () => folder.removeEntry(name), async createWritable() {
			const stream = await real.createWritable();
			return { write: (chunk) => (chunk.position + chunk.data.byteLength > breaks ? Promise.reject(new DOMException("full", "QuotaExceededError")) : stream.write(chunk)), close: () => stream.close(), abort: (why) => stream.abort(why) };
		} };
	}
	const out = { drawn: 0 };
	told.length = 0;
	const began = performance.now();
	try {
		const made = await exportFilm({
			width, height, fps, seconds, bitrate, file, mix: sound ? beeps : null, signal: stop.signal,
			progress: (share, by) => shares.push([share, by]),
			picture(_, index, { canvas: asCanvas } = {}) {
				out.drawn++;
				if (index === stopAt) stop.abort();
				const drawn = draw(index);
				if (ink) return ink.drawImage(drawn, 0, 0), ink.canvas;
				return asCanvas ? drawn : new VideoFrame(drawn, { timestamp: 0, alpha: "discard" });
			},
			encoder: way === "card" ? (more) => openEncoder({ ...more, device, address, quiet }) : null,
		});
		out.ms = performance.now() - began;
		const bytes = made.bytes ?? (await (await folder.getFileHandle(name)).getFile());
		await fetch(`/scratch/out/${name}`, { method: "PUT", body: bytes });
		Object.assign(out, { by: made.by, size: made.size, frames: made.frames, picture: made.picture, sound: made.sound, notes: made.notes, times: made.times });
	} catch (error) {
		out.failure = `${error.name}: ${error.message}`;
	}
	out.console = [...told];
	out.last = shares.at(-1) ?? null;
	out.said = [...new Set(shares.map(([, by]) => by))];
	if (folder) out.left = await folder.getFileHandle(name).then((kept) => kept.getFile()).then(({ size }) => size, () => null);
	await folder?.removeEntry(name).catch(() => {});
	return out;
};

/** Sends the pictures of such a film to `/compare` as they went into the encoders, for `films` of the server. Answers what it says of each. */
check.compare = async ({ width, height, fps, seconds, grain, films }) => {
	const draw = painter(device, { width, height, grain });
	const reader = new Nv12(device, { width, height });
	const socket = new WebSocket(`${location.origin.replace("http", "ws")}/compare?${new URLSearchParams({ width, height, fps, films })}`);
	const heard = [];
	let wake = () => {};
	socket.onmessage = ({ data }) => (heard.push(JSON.parse(data)), wake());
	socket.onclose = () => (heard.push({ why: "closed" }), wake());
	const next = async () => {
		while (!heard.length) await new Promise((done) => (wake = done));
		return heard.shift();
	};
	await next();
	for (let index = 0; index < Math.round(seconds * fps); index++) {
		const { bytes, letGo } = await reader.read(draw(index));
		socket.send(bytes);
		letGo();
		const { why } = await next();
		if (why) throw Error(why);
	}
	socket.send("end");
	const answer = await next();
	reader.close();
	return answer;
};

/** How far the card's bytes of a picture are from those worked out here of its pixels: the largest difference, of brightness and of colour. */
check.colours = async ({ width, height }) => {
	const canvas = painter(device, { width, height, grain: 0.8 })(5);
	const ink = new OffscreenCanvas(width, height).getContext("2d");
	ink.drawImage(canvas, 0, 0);
	const { data } = ink.getImageData(0, 0, width, height);
	const reader = new Nv12(device, { width, height });
	const out = {};
	for (const [what, image] of Object.entries({ card: canvas, canvas: ink.canvas, frame: new VideoFrame(ink.canvas, { timestamp: 0, alpha: "discard" }) })) {
		const { bytes, letGo } = await reader.read(image);
		const most = [0, 0];
		const at = (x, y) => [0, 1, 2].map((c) => data[(y * width + x) * 4 + c] / 255);
		const bright = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
		for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) most[0] = Math.max(most[0], Math.abs(bytes[y * width + x] - 16 - 219 * bright(at(x, y))));
		for (let y = 0; y < height; y += 2)
			for (let x = 0; x < width; x += 2) {
				const four = [at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)];
				const c = [0, 1, 2].map((i) => four.reduce((sum, one) => sum + one[i], 0) / 4);
				const from = width * height + (y / 2) * width + x;
				most[1] = Math.max(most[1], Math.abs(bytes[from] - 128 - (224 * (c[2] - bright(c))) / 1.8556), Math.abs(bytes[from + 1] - 128 - (224 * (c[0] - bright(c))) / 1.5748));
			}
		out[what] = most.map((one) => Math.round(one * 100) / 100);
		letGo();
	}
	reader.close();
	return out;
};
check.reads = () => readsRight(device);
if (!device) check.error ??= "This browser has no WebGPU.";
check.ready = true;

// measure.mjs starts a browser without a driver, which would copy every picture: the page asks for what it has to do.
if (new URLSearchParams(location.search).has("asks"))
	for (;;) {
		const { does, ...how } = await (await fetch("/next")).json();
		const answer = check.error ? { failure: check.error } : await check[does](how).catch((error) => ({ failure: error.message }));
		await fetch("/done", { method: "POST", body: JSON.stringify(answer) });
	}
