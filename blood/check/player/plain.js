// The page of plain.mjs: frames as the drawer takes them, drawn by it and by `Plain`, and compared.

import { Drawer } from "../../web/gpu/drawer.js";
import { isProgram } from "../../web/gpu/stage.js";
import { Plain } from "../../web/player/plain.js";
import { picture } from "../gpu/pictures.mjs";

const look = (more = {}) => ({ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [], ...more });
const layer = (source, size, more = {}, rest = {}) => ({ layer: { source, size, blend: "normal", looks: [look(more)], ...rest } });
const blur = (intensity) => ({ kind: "blur", settings: { intensity }, seconds: 0 });

/** `[name, frame, whether it is plain]`, each of 1920 by 1080. `wide` fills such a frame, `tall` is upright, `text` mostly see-through. */
const framesOf = ({ wide, tall, text }) => {
	const film = (items, background = "#203040") => ({ width: 1920, height: 1080, background, items });
	const inside = { width: 540, height: 960, background: "#804020", items: [layer(tall, [540, 960], { scaleX: 0.8, scaleY: 0.8, turn: 15 }), layer(text, [540, 960], { y: 200, opacity: 0.7 })] };
	return [
		["a video that fills the frame", film([layer(wide, [1920, 1080])]), true],
		["with a caption and a small picture", film([layer(wide, [1920, 1080]), layer(tall, [303.75, 540], { x: 700, y: 200 }), layer(text, [540, 960], { y: 100 })]), true],
		["closer, turned, half see-through", film([layer(wide, [1920, 1080], { scaleX: 1.3, scaleY: 1.3 }), layer(tall, [540, 960], { x: -400, turn: 20, opacity: 0.5 })]), true],
		["mirrored, cut off, a colour", film([layer(wide, [1920, 1080], { scaleX: -1 }), layer({ ...tall, crop: [0.1, 0.2, 0.7, 0.5] }, [800, 1000], { x: 300 }), layer({ color: 0xffcc0080 }, [500, 200], { y: -300, turn: -5 })]), true],
		["on a gradient", film([layer(tall, [607.5, 1080])], "linear-gradient(135deg, #ff5f6d 0%, #ffc371 100%)"), true],
		["a compound clip", film([layer(wide, [1920, 1080]), layer({ frame: inside }, [540, 960], { x: 400, scaleX: 0.9, scaleY: 0.9 })], null), true],
		["a little smaller, between two pixels", film([layer(wide, [1920, 1080], { scaleX: 0.9, scaleY: 0.9, x: 0.4, y: 0.3 }), layer(tall, [540, 960], { scaleX: 0.73, scaleY: 0.73, x: 500.6 })]), true],
		["much smaller", film([layer(wide, [1920, 1080], { scaleX: 0.3, scaleY: 0.3, x: -300.5 }), layer(text, [540, 960], { scaleX: 0.4, scaleY: 0.4, x: 400 })]), true],
		["an effect that does nothing now", film([layer(wide, [1920, 1080], { effects: [blur(0)] }), { adjust: blur(0) }]), true],
		["an effect", film([layer(wide, [1920, 1080], { effects: [blur(20)] })]), false],
		["an effect over all", film([layer(wide, [1920, 1080]), { adjust: blur(20) }]), false],
		["a mask", film([layer(wide, [1920, 1080], { masks: [{ kind: "ellipse", mode: "add", settings: {} }] })]), false],
		["another blend mode", film([layer(wide, [1920, 1080]), layer(tall, [540, 960], {}, { blend: "screen" })]), false],
		["a transition", film([{ transition: { kind: "fade", numbers: [], share: 0.5, from: layer(wide, [1920, 1080]).layer, to: layer(tall, [540, 960]).layer } }]), false],
		["a motion blur", film([{ layer: { ...layer(wide, [1920, 1080]).layer, looks: [look(), look({ x: 5 }), look({ x: 10 })] } }]), false],
		["a compound clip that is half see-through", film([layer({ frame: inside }, [540, 960], { opacity: 0.5 })]), false],
	];
};

/** PSNR of the colours, which both have on black. */
function against(a, b) {
	let sum = 0;
	for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) sum += (a[i + c] - b[i + c]) ** 2;
	return sum ? 10 * Math.log10((255 * 255 * 0.75 * a.length) / sum) : 99;
}

async function start() {
	const adapter = (await navigator.gpu?.requestAdapter()) ?? (await navigator.gpu?.requestAdapter({ forceFallbackAdapter: true }));
	if (!adapter) return { none: true };
	const device = await adapter.requestDevice();
	const bitmap = async (name, width, height) => {
		const { width: w, height: h, data } = picture(name);
		return { image: await createImageBitmap(new ImageData(new Uint8ClampedArray(data), w, h), { resizeWidth: width, resizeHeight: height, resizeQuality: "high" }), slot: name + width };
	};
	const sources = { wide: await bitmap("scene", 1920, 1080), tall: await bitmap("scene-2", 540, 960), text: await bitmap("shapes", 540, 960) };
	const rows = [];
	for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080]]) {
		const drawer = new Drawer(device, { width, height });
		const plain = new Plain(width, height);
		for (const [name, frame, isPlain] of framesOf(sources)) {
			const row = { name, size: `${width}x${height}`, isPlain, can: plain.can(frame) };
			rows.push(row);
			if (!row.can) continue;
			// Once to warm up, then the time of one.
			for (let i = 0; i < 2; i++) {
				let from = performance.now();
				drawer.draw(frame);
				const { data } = await drawer.read();
				row.shader = performance.now() - from;
				from = performance.now();
				const own = plain.draw(frame).getContext("2d").getImageData(0, 0, width, height).data;
				row.plain = performance.now() - from;
				// What is see-through stands on black in a film.
				for (let at = 0; at < data.length; at += 4) for (let c = 0; c < 3; c++) data[at + c] = (data[at + c] * data[at + 3]) / 255;
				row.db = against(data, own);
			}
		}
		drawer.close();
	}
	return { rows, isProgram: isProgram(device), info: JSON.stringify({ vendor: device.adapterInfo?.vendor, architecture: device.adapterInfo?.architecture, description: device.adapterInfo?.description, isFallback: device.adapterInfo?.isFallbackAdapter }) };
}
start().then(
	(out) => (window.plainCheck = out),
	(error) => (window.plainCheck = { error: String(error?.stack ?? error) }),
);
