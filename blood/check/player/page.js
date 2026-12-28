// The page of the player checks: it gets the cells of a frame, as `reel` writes them, and has the player draw
// them three ways: into the page's canvas as a preview does, into a canvas of its own as an export does, and
// onto the card to be read. It says whether the three are the same bytes.

import { Player } from "../../web/player/player.js";
import { picture } from "../gpu/pictures.mjs";
import { STAND_IN } from "./stand-in.mjs";

const report = { ready: false };
window.playerCheck = report;

/** Where the cells lie in the memory they are read from: not at its start, as in a module. */
const AT = 4096;

function fromBase64(text) {
	const raw = atob(text);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return bytes;
}
function base64(bytes) {
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

/** The made-up picture that stands in for a media: one object for each, so that it is sent to the card once. */
const kept = new Map();
function standIn(name) {
	if (!name) return null;
	if (!kept.has(name)) kept.set(name, { pixels: picture(name), slot: name });
	return kept.get(name);
}
const sources = {
	layer: (l) => standIn(l.source === "text" ? STAND_IN.text : STAND_IN[l.name]),
	picture: (p) => standIn(STAND_IN[p.name]),
};

/** A device, asked for a few times: after the card's process has gone it takes a moment until there is one again. */
async function newDevice(tries = 1) {
	for (let i = 0; i < tries; i++) {
		if (i > 0) await new Promise((done) => setTimeout(done, 500));
		try {
			const adapter = (await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" })) ?? (await navigator.gpu?.requestAdapter({ forceFallbackAdapter: true }));
			if (adapter) return { adapter, device: await adapter.requestDevice() };
		} catch {
			// asked again
		}
	}
	return null;
}

const within = (promise, seconds) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(`no answer in ${seconds} s`)), seconds * 1000))]);

/**
 * What this browser can do with a canvas, without the player: clear one to a colour, and get that colour back
 * by a copy to a buffer or by drawing the canvas on a 2D one. Each with a device of its own, since one that
 * fails can take the device with it.
 */
async function probe() {
	const out = [];
	const format = navigator.gpu.getPreferredCanvasFormat();
	const want = [51, 102, 153, 255];
	for (const where of ["outside the page", "in the page"])
		for (const how of ["cleared", "copied to a buffer", "drawn on a 2D canvas"]) {
			const got = await newDevice(8);
			if (!got) {
				out.push({ where, how, ok: false, said: "no device" });
				continue;
			}
			const { device } = got;
			let lost = null;
			device.lost.then((info) => {
				lost = `${info.reason}: ${info.message}`;
			});
			const errors = [];
			device.addEventListener("uncapturederror", (e) => errors.push(e.error.message));
			let said = "done";
			let ok = true;
			try {
				const canvas = where === "in the page" ? document.getElementById("preview") : new OffscreenCanvas(8, 8);
				canvas.width = 8;
				canvas.height = 8;
				const context = canvas.getContext("webgpu");
				const copied = how === "copied to a buffer";
				context.configure({ device, format, alphaMode: "premultiplied", usage: GPUTextureUsage.RENDER_ATTACHMENT | (copied ? GPUTextureUsage.COPY_SRC : 0) });
				const texture = context.getCurrentTexture();
				const encoder = device.createCommandEncoder();
				encoder.beginRenderPass({ colorAttachments: [{ view: texture.createView(), clearValue: { r: 0.2, g: 0.4, b: 0.6, a: 1 }, loadOp: "clear", storeOp: "store" }] }).end();
				const buffer = copied ? device.createBuffer({ size: 256 * 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) : null;
				if (copied) encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: 256 }, [8, 8]);
				device.queue.submit([encoder.finish()]);
				let bytes = null;
				if (copied) {
					await within(buffer.mapAsync(GPUMapMode.READ), 20);
					bytes = Array.from(new Uint8Array(buffer.getMappedRange(0, 4)));
					if (format === "bgra8unorm") bytes = [bytes[2], bytes[1], bytes[0], bytes[3]];
				} else if (how === "drawn on a 2D canvas") {
					const flat = new OffscreenCanvas(8, 8).getContext("2d", { willReadFrequently: true });
					flat.drawImage(canvas, 0, 0);
					bytes = Array.from(flat.getImageData(0, 0, 1, 1).data);
				}
				await within(device.queue.onSubmittedWorkDone(), 20);
				if (bytes) {
					ok = bytes.every((v, i) => v === want[i]);
					said = ok ? "the right colour" : `the colour ${bytes.join(" ")} for ${want.join(" ")}`;
				}
			} catch (e) {
				ok = false;
				said = String(e?.message ?? e);
			}
			await new Promise((done) => setTimeout(done, 100));
			if (lost) said += `; the device was lost (${lost})`;
			if (errors.length) said += `; ${errors[0]}`;
			out.push({ where, how, ok: ok && !lost && errors.length === 0, said });
			device.destroy();
		}
	return out;
}

async function start() {
	const got = await newDevice(2);
	if (!got) {
		report.none = true;
		report.error = navigator.gpu ? "no graphics card for WebGPU" : "this browser has no WebGPU here";
		report.ready = true;
		return;
	}
	const { adapter, device } = got;
	report.card = adapter.info ? `${adapter.info.vendor} ${adapter.info.architecture} ${adapter.info.description ?? ""}`.trim() : "";
	if (new URLSearchParams(location.search).has("probe")) {
		device.destroy();
		report.probe = await probe();
		report.ready = true;
		return;
	}
	device.addEventListener("uncapturederror", (e) => {
		report.errors = [...(report.errors ?? []), e.error.message];
	});
	device.lost.then((info) => {
		report.lost = `${info.reason}: ${info.message}`;
	});
	const format = navigator.gpu.getPreferredCanvasFormat();
	report.format = format;
	const player = new Player(device, { width: 16, height: 16, sources });
	report.faults = await player.drawer.faults();

	/** The memory a module would have, with the cells in it. One and the same for every frame, as a room is. */
	let memory = new ArrayBuffer(AT + 8 * 4096);
	function put(text) {
		const bytes = fromBase64(text);
		if (AT + bytes.length > memory.byteLength) memory = new ArrayBuffer(AT + bytes.length * 2);
		new Uint8Array(memory, AT, bytes.length).set(bytes);
	}

	/** The bytes of a canvas's texture as RGBA, as they are: multiplied by the opacity. */
	async function bytesOf(texture, width, height) {
		const row = Math.ceil((width * 4) / 256) * 256;
		const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
		const encoder = device.createCommandEncoder();
		encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
		device.queue.submit([encoder.finish()]);
		await buffer.mapAsync(GPUMapMode.READ);
		const from = new Uint8Array(buffer.getMappedRange());
		const out = new Uint8Array(width * height * 4);
		const swap = format === "bgra8unorm";
		for (let y = 0; y < height; y++)
			for (let x = 0; x < width * 4; x += 4) {
				const i = y * row + x;
				const o = y * width * 4 + x;
				out[o] = from[i + (swap ? 2 : 0)];
				out[o + 1] = from[i + 1];
				out[o + 2] = from[i + (swap ? 0 : 2)];
				out[o + 3] = from[i + 3];
			}
		buffer.unmap();
		buffer.destroy();
		return out;
	}

	/**
	 * Shows the frame in a canvas and answers what the canvas then holds: by a copy of its texture ("copy", the
	 * bytes as they are, multiplied by the opacity), or as a 2D canvas gets it when it draws that canvas
	 * ("flat", divided by the opacity by the browser).
	 */
	async function shownIn(canvas, width, height, how) {
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("webgpu");
		context.configure({ device, format, alphaMode: "premultiplied", usage: GPUTextureUsage.RENDER_ATTACHMENT | (how === "copy" ? GPUTextureUsage.COPY_SRC : 0) });
		const texture = context.getCurrentTexture();
		if (!player.show(memory, AT, texture)) throw new Error("the device is lost");
		if (how === "copy") return bytesOf(texture, width, height);
		const flat = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
		flat.drawImage(canvas, 0, 0);
		return new Uint8Array(flat.getImageData(0, 0, width, height).data.buffer);
	}

	/** How many bytes of two pictures differ, and by how much at most. */
	const differing = (a, b) => {
		let count = a.length === b.length ? 0 : Math.max(a.length, b.length);
		let most = a.length === b.length ? 0 : 255;
		for (let i = 0; i < Math.min(a.length, b.length); i++)
			if (a[i] !== b[i]) {
				count++;
				most = Math.max(most, Math.abs(a[i] - b[i]));
			}
		return { count, most };
	};

	/**
	 * Draws the cells at a size as an export read from the card, and, by `how` ("copy" or "flat", see `shownIn`),
	 * as a preview in the page's canvas and as an export into a canvas of its own. Answers the first as base64
	 * of RGBA that is not multiplied, and how the others differ from it and from each other.
	 */
	report.draw = async (cells, width, height, how) => {
		put(cells);
		player.resize(width, height);
		const read = await within(player.bytes(memory, AT), 240);
		if (!read) throw new Error(`the device is lost (${report.lost})`);
		const data = new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength);
		const out = { width: read.width, height: read.height, data: base64(data), left: { ...player.left }, stats: player.stats };
		if (how !== "copy" && how !== "flat") {
			out.errors = [...new Set(report.errors ?? [])].slice(0, 6);
			report.errors = [];
			return out;
		}
		try {
			const preview = await within(shownIn(document.getElementById("preview"), width, height, how), 240);
			const exported = await within(shownIn(new OffscreenCanvas(width, height), width, height, how), 240);
			// The reader divides by the opacity; so do the canvas's bytes here, to be compared.
			const divided = new Uint8Array(preview);
			if (how === "copy")
				for (let i = 0; i < divided.length; i += 4) {
					const a = divided[i + 3];
					if (a > 0 && a < 255) for (let c = 0; c < 3; c++) divided[i + c] = Math.min(255, Math.round((divided[i + c] * 255) / a));
				}
			out.canvases = differing(preview, exported);
			out.read = differing(divided, data);
		} catch (e) {
			await new Promise((done) => setTimeout(done, 100));
			out.failed = `${e?.message ?? e}${report.lost ? `; the device was lost (${report.lost})` : ""}`;
		}
		out.errors = [...new Set(report.errors ?? [])].slice(0, 6);
		report.errors = [];
		return out;
	};

	/** Shows one frame many times: what the drawer and the joining make after the first two. */
	report.steady = async (cells, width, height, rounds = 60) => {
		put(cells);
		player.resize(width, height);
		player.show(memory, AT);
		const first = player.stats;
		player.show(memory, AT);
		const second = player.stats;
		let made = 0;
		for (let i = 0; i < rounds; i++) {
			player.show(memory, AT);
			made += player.stats.made;
		}
		await device.queue.onSubmittedWorkDone();
		return { first, second, made, joined: player.stats.joined - second.joined, last: player.stats };
	};
	report.ready = true;
}

start().catch((e) => {
	report.error = String(e?.stack ?? e);
	report.ready = true;
});
