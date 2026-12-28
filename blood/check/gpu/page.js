// The page of the drawing checks: it draws cases with the new drawer and hands the pixels to whoever asks.

import { Drawer } from "../../web/gpu/drawer.js";
import { CANVAS, CASES } from "./cases.mjs";
import { cubeText, picture } from "./pictures.mjs";

const report = { ready: false };
window.gpuCheck = report;

const doubled = new Map();
/** A made-up picture at twice its size, each pixel four times: a source as large as a full frame, for timing. */
function twice(name) {
	if (!doubled.has(name)) {
		const p = picture(name);
		const data = new Uint8ClampedArray(p.data.length * 4);
		const from = new Uint32Array(p.data.buffer);
		const to = new Uint32Array(data.buffer);
		for (let y = 0; y < p.height * 2; y++) for (let x = 0; x < p.width * 2; x++) to[y * p.width * 2 + x] = from[(y >> 1) * p.width + (x >> 1)];
		doubled.set(name, { pixels: { width: p.width * 2, height: p.height * 2, data }, slot: `${name} twice` });
	}
	return doubled.get(name);
}

/** A case's frame with pictures in place of their names. */
function withPictures(frame) {
	const named = (name) => ({ pixels: picture(name), slot: name });
	/** The second picture an effect reads: a cutout, or what is behind a box. */
	const second = (e) => (e.kind === "cutout" ? e.settings.mask : e.kind === "erase" ? e.settings.plate : undefined);
	const cutOut = (look) => (look.effects.some(second) ? { ...look, effects: look.effects.map((e) => (second(e) ? { ...e, source: named(second(e)) } : e)) } : look);
	const layer = (given) => {
		const l = { ...given, looks: given.looks.map(cutOut) };
		const s = l.source;
		if (typeof s === "string") return { ...l, source: named(s) };
		if (s.twice) return { ...l, source: twice(s.twice) };
		if (s.name) return { ...l, source: { ...named(s.name), crop: s.crop } };
		if (s.frame) return { ...l, source: { frame: withPictures(s.frame) } };
		return l;
	};
	const back = frame.background;
	return {
		...frame,
		background: back?.pictures ? { ...back, pictures: back.pictures.map(named) } : back,
		items: frame.items.map((item) => {
			if (item.layer) return { layer: layer(item.layer) };
			if (item.transition) return { transition: { ...item.transition, from: layer(item.transition.from), to: layer(item.transition.to) } };
			return item;
		}),
	};
}

function base64(bytes) {
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

async function start() {
	// The fast card where there are two; where there is none, the one that works it out in software.
	const adapter = (await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" })) ?? (await navigator.gpu?.requestAdapter({ forceFallbackAdapter: true }));
	if (!adapter) {
		report.none = true;
		report.error = navigator.gpu ? "no graphics card for WebGPU" : "this browser has no WebGPU here";
		report.ready = true;
		return;
	}
	const features = adapter.features.has("timestamp-query") ? ["timestamp-query"] : [];
	let device = await adapter.requestDevice({ requiredFeatures: features });
	device.addEventListener("uncapturederror", (e) => {
		report.errors = [...(report.errors ?? []), e.error.message];
	});
	const drawers = new Map();
	const drawerOf = (width, height) => {
		const key = `${width}x${height}`;
		if (!drawers.has(key)) {
			const d = new Drawer(device, { width, height });
			d.setLut("turn", cubeText(17));
			drawers.set(key, d);
		}
		return drawers.get(key);
	};
	const frames = new Map(CASES.map((c) => [c.name, withPictures(c.frame)]));
	report.card = adapter.info ? `${adapter.info.vendor} ${adapter.info.architecture} ${adapter.info.description ?? ""}`.trim() : "";
	report.clock = features.length > 0;
	report.faults = await drawerOf(CANVAS.width, CANVAS.height).faults();

	/** A case, or a frame of one's own, as base64 of straight RGBA at that size. */
	report.draw = async (nameOrFrame, width = CANVAS.width, height = CANVAS.height) => {
		const frame = typeof nameOrFrame === "string" ? frames.get(nameOrFrame) : withPictures(nameOrFrame);
		const d = drawerOf(width, height);
		d.draw(frame);
		const out = await d.read();
		return { width: out.width, height: out.height, data: base64(new Uint8Array(out.data.buffer)), stats: d.stats };
	};

	/** The card's milliseconds for a frame at a size. */
	report.time = async (frame, width, height, rounds = 30) => {
		const d = drawerOf(width, height);
		const full = withPictures(frame);
		for (let i = 0; i < 5; i++) d.draw(full);
		await device.queue.onSubmittedWorkDone();
		const time = await d.time(full, rounds);
		return { ...time, stats: d.stats };
	};

	/** Draws one frame many times and says what it made on the way: nothing, after the first. */
	report.steady = async (frame, width, height, rounds = 50) => {
		const d = drawerOf(width, height);
		const full = withPictures(frame);
		d.draw(full);
		const first = d.stats;
		// The frame drawn last is kept until the next one is done, so the second frame makes one picture more.
		d.draw(full);
		const second = d.stats;
		let made = 0;
		let pipelines = 0;
		for (let i = 0; i < rounds; i++) {
			d.draw(full);
			made += d.stats.made;
			pipelines = d.stats.pipelines;
		}
		await device.queue.onSubmittedWorkDone();
		return { first, second, made, pipelines, last: d.stats };
	};

	/** Loses the device on purpose, builds the drawer again and draws: the picture before and after. */
	report.lose = async (name) => {
		const d = drawerOf(CANVAS.width, CANVAS.height);
		const frame = frames.get(name);
		d.draw(frame);
		const before = base64(new Uint8Array((await d.read()).data.buffer));
		let told = null;
		d.onLost = (info) => {
			told = info.reason ?? "lost";
		};
		device.destroy();
		await device.lost;
		await new Promise((done) => setTimeout(done, 50));
		const refused = d.draw(frame) === false;
		const again = (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" })) ?? (await navigator.gpu.requestAdapter({ forceFallbackAdapter: true }));
		device = await again.requestDevice({ requiredFeatures: features });
		d.rebuild(device);
		d.setLut("turn", cubeText(17));
		d.draw(frame);
		const after = base64(new Uint8Array((await d.read()).data.buffer));
		drawers.clear();
		return { told, refused, same: before === after };
	};
	report.ready = true;
}

start().catch((e) => {
	report.error = String(e?.stack ?? e);
	report.ready = true;
});
