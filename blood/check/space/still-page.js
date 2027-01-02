// The page of the `still` check. It plays films with this tree or an earlier one that lies in SCRATCH, and counts what
// both do, without asking the players.

import { Videos } from "../../web/sources/video.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const address = (_, name) => `/scratch/${name.startsWith("out/") ? name : `media/${name}`}`;
const canvas = document.getElementById("film");
const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
instance.exports._initialize?.();

// Each step of getting 3D ready ends with a mark for the card, and nothing else makes one.
let [steps, pipelines] = [0, 0];
// The light of a photo is worked out in such an array, 128 by 64 points.
let photos = 0;
window.Uint16Array = new Proxy(window.Uint16Array, {
	construct(of, given) {
		if (given[0] === 128 * 64 * 4) photos++;
		return Reflect.construct(of, given);
	},
});
window.Uint16Array.prototype.constructor = window.Uint16Array;
const counted = (of, name, count) => {
	const made = of[name];
	of[name] = function (...given) {
		count();
		return made.apply(this, given);
	};
};
counted(WebGL2RenderingContext.prototype, "fenceSync", () => steps++);
counted(GPUDevice.prototype, "createRenderPipeline", () => pipelines++);
// The canvas is read by copying its texture: see show-page.js of the sources.
const devices = new WeakMap();
const { configure } = GPUCanvasContext.prototype;
GPUCanvasContext.prototype.configure = function (settings) {
	devices.set(this, settings.device);
	return configure.call(this, { ...settings, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
};
async function pointsOf(texture, device) {
	const { width, height, format } = texture;
	const row = Math.ceil((width * 4) / 256) * 256;
	const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	const encoder = device.createCommandEncoder();
	encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
	device.queue.submit([encoder.finish()]);
	await buffer.mapAsync(GPUMapMode.READ);
	const from = new Uint8Array(buffer.getMappedRange());
	const image = new ImageData(width, height);
	for (let y = 0; y < height; y++) image.data.set(from.subarray(y * row, y * row + width * 4), y * width * 4);
	buffer.destroy();
	if (format.startsWith("bgra")) for (let i = 0; i < image.data.length; i += 4) [image.data[i], image.data[i + 2]] = [image.data[i + 2], image.data[i]];
	return image;
}
const flatOf = (image) => {
	const [width, height] = [image.displayWidth ?? image.width, image.displayHeight ?? image.height];
	const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	ink.drawImage(image, 0, 0, width, height);
	return ink.getImageData(0, 0, width, height);
};
/** The share of points that differ by more than 16, and the most one differs. */
function apart(one, two) {
	if (one.data.length !== two.data.length) return { share: 1, most: 255 };
	let [many, most] = [0, 0];
	for (let i = 0; i < one.data.length; i += 4) {
		const far = Math.max(...[0, 1, 2].map((k) => Math.abs(one.data[i + k] - two.data[i + k])));
		most = Math.max(most, far);
		if (far > 16) many++;
	}
	return { share: many / (one.data.length / 4), most };
}

const trees = { now: "/web", before: "/scratch/before/blood/web", first: "/scratch/first/blood/web" };
const of = (tree, file) => import(`${trees[tree]}/${file}`);
let [show, film, told] = [null, null, () => {}];
/** Who draws 3D for `show`. */
let space = null;
/** When the last picture was drawn: what comes late to a film that stands is drawn once the card is done with the one before. */
let drawn = 0;
/** Waits until the picture that stands is whole. A space shows without a model that is on its way, and nothing is missing then: so that is asked for too, and for two looks one after the other. */
const whole = async () => {
	const until = performance.now() + 20000;
	for (let looks = 0; looks < 2 && performance.now() < until; ) {
		await pause(250);
		const { sources, spaces } = show.stats.left;
		looks = sources || spaces || space?.waiting || performance.now() - drawn < 250 ? 0 : looks + 1;
	}
};
function hears(one) {
	if (one.kind === "picture") drawn = performance.now();
	told(one);
}
report.open = async ({ tree = "now", text, files }) => {
	show?.close();
	film?.close();
	const [{ openFilm, Show }, { space3d }] = await Promise.all([of(tree, "sources/show.js"), of(tree, "space/source.js")]);
	film = openFilm(instance.exports, text, { files });
	show = await Show.open({ canvas, film, address, space: (given) => (space = space3d(given)), told: (one) => hears(one) });
};

/** Plays a part at its own speed or another: the longest waits for a picture of the screen, and what was counted up to each picture of the film. */
report.play = async ({ from, to, speed = 1 }) => {
	show.at(from);
	await whole();
	const [pictures, gaps] = [[], []];
	const began = [steps, pipelines, photos];
	told = ({ kind, seconds }) => kind === "picture" && show.playing && pictures.push({ seconds, steps: steps - began[0], pipelines: pipelines - began[1], firsts: show.stats.firsts ?? [] });
	let last = null;
	let isOver = false;
	const look = (at) => {
		if (last !== null) gaps.push([at - last, show.time]);
		last = at;
		if (!isOver) requestAnimationFrame(look);
	};
	await show.play(from, speed);
	requestAnimationFrame(look);
	while (show.playing && show.time < to) await pause(20);
	show.stop();
	isOver = true;
	told = () => {};
	gaps.sort((a, b) => b[0] - a[0]);
	return { pictures, gaps: gaps.slice(0, 5), over: gaps.reduce((sum, [ms]) => sum + Math.max(0, ms - 50), 0), count: gaps.length, photos: photos - began[2], notes: show.notes };
};

/** Plays at half the speed towards texts of masks whose fonts come late, and holds the preview beside the exact picture there. */
report.letters = async ({ tree, text, files, fonts: list, from, to }) => {
	const { fonts } = await of(tree, "fonts/fonts.js");
	fonts.own(list);
	await report.open({ tree, text, files });
	const context = canvas.getContext("webgpu");
	let last = null;
	told = ({ kind }) => kind === "picture" && (last = pointsOf(context.getCurrentTexture(), devices.get(context)));
	show.at(from);
	await show.play(from, 0.5);
	while (show.time < to) await pause(20);
	const seconds = show.stop();
	show.at(seconds);
	await pause(1500);
	told = () => {};
	const preview = await last;
	const image = await show.still({ seconds });
	const exact = flatOf(image);
	image.close();
	return { ...apart(preview, exact), notes: show.notes };
};

/** Goes to a second and waits until its picture is whole. */
report.goes = async ({ to }) => {
	show.at(to);
	await whole();
};

/** How often the letters of masks are drawn while a film stands still and the fonts of `list` come, for so many milliseconds. */
report.shapes = async ({ tree, text, files, fonts: list, ms }) => {
	const [{ fonts }, { Shapes }] = await Promise.all([of(tree, "fonts/fonts.js"), of(tree, "gpu/masks.js")]);
	const { make } = Shapes.prototype;
	let made = 0;
	Shapes.prototype.make = function (...given) {
		made++;
		return make.apply(this, given);
	};
	try {
		fonts.own(list);
		await report.open({ tree, text, files });
		show.at(0);
		await pause(ms);
		return { made, fonts: list.filter(({ family }) => document.fonts.check(`16px "${family}"`)).length, notes: show.notes };
	} finally {
		Shapes.prototype.make = make;
	}
};

/** A still whose font is asked for by nobody else, beside the same still when that font is here. */
report.stills = async ({ tree, text, files, font, seconds }) => {
	const { fonts } = await of(tree, "fonts/fonts.js");
	fonts.own([font]);
	await report.open({ tree, text, files });
	const still = async () => {
		const image = await show.still({ seconds });
		const points = flatOf(image);
		image.close();
		return points;
	};
	const first = await still();
	await document.fonts.load(`16px "${font.family}"`, "MiHg");
	return { ...apart(first, await still()), notes: show.notes };
};

const written = new Map();
/** Writes a part of the open film and keeps its decoded pictures as `name`. */
report.write = async ({ name, from, to, fps }) => {
	const made = await show.export({ from, to, fps, sound: false });
	await fetch(`/scratch/out/${name}.mp4`, { method: "PUT", body: made.bytes });
	const videos = new Videos({ address, exact: true });
	const frames = [];
	for (let nth = 0; nth < made.frames; nth++) {
		let source = null;
		for (let round = 0; round < 5 && !source; round++) {
			videos.begin();
			source = videos.frame("a", `out/${name}.mp4`, Math.round((nth * 120000) / fps));
			if (!source) await videos.settled(8000);
		}
		frames.push(flatOf(source.image));
	}
	videos.close();
	written.set(name, frames);
	return { frames: made.frames, size: made.bytes.byteLength, notes: made.notes.map(({ problem }) => problem) };
};
report.beside = ([a, b]) => {
	const [one, two] = [written.get(a), written.get(b)];
	const all = one.map((frame, nth) => apart(frame, two[nth]));
	return { frames: [one.length, two.length], differ: all.filter(({ most }) => most > 0).length, most: Math.max(...all.map(({ most }) => most)) };
};

/** Sends `count` large pictures to the card one after the other, each before it is drawn a few times. */
report.many = async ({ count, side }) => {
	const { Drawer } = await of("now", "gpu/drawer.js");
	const adapter = (await navigator.gpu.requestAdapter()) ?? (await navigator.gpu.requestAdapter({ forceFallbackAdapter: true }));
	const device = await adapter.requestDevice();
	const drawer = new Drawer(device, { width: 64, height: 64 });
	const image = new OffscreenCanvas(side, side);
	image.getContext("2d").fillRect(0, 0, side, side);
	const out = { full: 0, late: 0, most: 0 };
	const draw = (source) => {
		drawer.firsts.length = 0;
		drawer.draw({ width: 64, height: 64, background: null, items: [{ layer: { source, size: [64, 64], blend: "normal", kind: undefined, looks: [{ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] }] } }] });
		if (drawer.firsts.some((what) => what.startsWith("picture"))) out.late++;
		out.most = Math.max(out.most, drawer.stats.keptBytes);
	};
	let now = null;
	for (let nth = 0; nth < count; nth++) {
		const next = { image, slot: {}, version: 1 };
		let said = "more";
		while (said === "more") said = drawer.send(next);
		if (said === "full") out.full++;
		// The one before it still shows, while this one is there already.
		if (now) for (let i = 0; i < 6; i++) draw(now);
		for (let i = 0; i < 6; i++) draw(next);
		now = next;
		await device.queue.onSubmittedWorkDone();
	}
	drawer.close();
	device.destroy();
	return out;
};
report.close = () => show.close();
report.ready = true;
