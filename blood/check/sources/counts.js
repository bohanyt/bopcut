// Counts what a page holds of the things that are not let go by themselves: textures and buffers of the card,
// decoded frames, sounds and pictures, decoders, and the clocks of the sound. It must be imported before anything
// that makes them.

const live = { textures: new Map(), buffers: new Set() };
for (const [make, list] of [["createTexture", live.textures], ["createBuffer", live.buffers]]) {
	const real = GPUDevice.prototype[make];
	GPUDevice.prototype[make] = function (settings) {
		const made = real.call(this, settings);
		if (make === "createTexture") list.set(made, made.width * made.height * made.depthOrArrayLayers * (/16float/.test(made.format) ? 8 : /32float/.test(made.format) ? 16 : 4));
		else list.add(made);
		return made;
	};
}
for (const [kind, list] of [[GPUTexture, live.textures], [GPUBuffer, live.buffers]]) {
	const real = kind.prototype.destroy;
	kind.prototype.destroy = function () {
		list.delete(this);
		return real.call(this);
	};
}

/** Things with an end of their own: each list keeps those that `isOpen` still. */
const kinds = {
	frames: { list: new Set(), isOpen: (one) => one.format !== null },
	sounds: { list: new Set(), isOpen: (one) => one.format !== null },
	bitmaps: { list: new Set(), isOpen: (one) => one.width > 0 },
	decoders: { list: new Set(), isOpen: (one) => one.state !== "closed" },
	clocks: { list: new Set(), isOpen: (one) => one.state !== "closed" },
};
const pruned = (kind) => {
	const { list, isOpen } = kinds[kind];
	for (const one of list) if (!isOpen(one)) list.delete(one);
	return list.size;
};
const widths = new Map();
const note = ({ codedWidth }) => codedWidth && widths.set(codedWidth, (widths.get(codedWidth) ?? 0) + 1);
/** When and by what each thing was made, for `old`. */
const births = new WeakMap();
const add = (kind, one, by = "made") => {
	births.set(one, [performance.now(), by]);
	kinds[kind].list.add(one);
	// Now and then those that are over are forgotten, so that counting does not keep them itself.
	if (kinds[kind].list.size % 64 === 0) pruned(kind);
	return one;
};

for (const [name, kind] of [["VideoDecoder", "frames"], ["AudioDecoder", "sounds"]]) {
	const Real = window[name];
	if (!Real) continue;
	window[name] = class extends Real {
		constructor({ output, error }) {
			super({ output: (one) => (note(one), output(add(kind, one, "decoded"))), error });
			add("decoders", this, Error().stack.split("\n").slice(2, 6).map((line) => line.trim().slice(0, 90)).join(" < "));
		}
	};
}
for (const [name, kind] of [["VideoFrame", "frames"], ["AudioData", "sounds"]]) {
	const Real = window[name];
	if (!Real) continue;
	const { clone } = Real.prototype;
	Real.prototype.clone = function () {
		return add(kind, clone.call(this), "copied");
	};
	window[name] = new Proxy(Real, { construct: (what, args) => add(kind, new what(...args)) });
}
const bitmap = window.createImageBitmap.bind(window);
window.createImageBitmap = async (...args) => add("bitmaps", await bitmap(...args));
const Clock = window.AudioContext;
window.AudioContext = new Proxy(Clock, { construct: (what, args) => add("clocks", new what(...args)) });

/** How many video frames were decoded so far, by their width. */
export const decodedOf = (width) => widths.get(width) ?? 0;

/** What is held now: how many of each, and the megabytes of the textures and of the frames (three bytes for two points). */
export function held() {
	const out = { textures: live.textures.size, textureMB: Math.round([...live.textures.values()].reduce((sum, n) => sum + n, 0) / 1e5) / 10, buffers: live.buffers.size };
	for (const kind of Object.keys(kinds)) out[kind] = pruned(kind);
	out.frameMB = Math.round([...kinds.frames.list].reduce((sum, { codedWidth, codedHeight }) => sum + codedWidth * codedHeight * 1.5, 0) / 1e5) / 10;
	return out;
}

/** The decoders that are open: their state, how many seconds they are old, and who made them. */
export function openDecoders() {
	pruned("decoders");
	return [...kinds.decoders.list].map((one) => `${one.state}, ${((performance.now() - births.get(one)[0]) / 1000).toFixed(1)} s: ${births.get(one)[1]}`);
}

/** The video frames that are open for more than so many seconds: how each was made, and the second of its file. */
export function old(seconds = 8) {
	pruned("frames");
	const out = {};
	for (const one of kinds.frames.list) {
		const [at, by] = births.get(one);
		if (performance.now() - at > seconds * 1000) (out[by] ??= []).push(Math.round(one.timestamp / 1e4) / 100);
	}
	return out;
}
