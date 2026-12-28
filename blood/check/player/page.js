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

async function start() {
	const adapter = (await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" })) ?? (await navigator.gpu?.requestAdapter({ forceFallbackAdapter: true }));
	if (!adapter) {
		report.none = true;
		report.error = navigator.gpu ? "no graphics card for WebGPU" : "this browser has no WebGPU here";
		report.ready = true;
		return;
	}
	const device = await adapter.requestDevice();
	device.addEventListener("uncapturederror", (e) => {
		report.errors = [...(report.errors ?? []), e.error.message];
	});
	report.card = adapter.info ? `${adapter.info.vendor} ${adapter.info.architecture} ${adapter.info.description ?? ""}`.trim() : "";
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

	/** Shows the frame in a canvas and answers what the canvas then holds. */
	async function shownIn(canvas, width, height) {
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("webgpu");
		context.configure({ device, format, alphaMode: "premultiplied", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
		const texture = context.getCurrentTexture();
		if (!player.show(memory, AT, texture)) throw new Error("the device is lost");
		return bytesOf(texture, width, height);
	}

	/** How many bytes of two pictures differ. */
	const differing = (a, b) => {
		let n = a.length === b.length ? 0 : Math.max(a.length, b.length);
		for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++;
		return n;
	};

	/**
	 * Draws the cells at a size, as a preview, as an export into a canvas and as an export read from the card.
	 * Answers the last one as base64 of RGBA that is not multiplied, and how many bytes the others differ by.
	 */
	report.draw = async (cells, width, height) => {
		put(cells);
		player.resize(width, height);
		const preview = await shownIn(document.getElementById("preview"), width, height);
		const exported = await shownIn(new OffscreenCanvas(width, height), width, height);
		const read = await player.bytes(memory, AT);
		// The reader divides by the opacity; so do the canvas's bytes here, to be compared.
		const divided = new Uint8Array(preview);
		for (let i = 0; i < divided.length; i += 4) {
			const a = divided[i + 3];
			if (a > 0 && a < 255) for (let c = 0; c < 3; c++) divided[i + c] = Math.min(255, Math.round((divided[i + c] * 255) / a));
		}
		return {
			width: read.width,
			height: read.height,
			data: base64(new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength)),
			canvases: differing(preview, exported),
			read: differing(divided, new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength)),
			left: { ...player.left },
			stats: player.stats,
		};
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
