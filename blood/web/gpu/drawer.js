// Draws a frame: a list of layers, adjustments and transitions, as plain objects. README.md has the exact
// objects it takes, the colour space, and where each formula comes from.

import { isProgram } from "./card.js";
import { colorInto, curveTable, readCube } from "./color.js";
import { Dry, DryShapes } from "./dry.js";
import { BLUR_SIGMA, blurred, EFFECTS } from "./effects.js";
import { gradientCanvas } from "./gradient.js";
import { setMasks, Shapes } from "./masks.js";
import { ADD, COLOR, E, FLOAT, OVER, PLAIN } from "./passes.js";
import { formatOf, half, isProgram, Stage } from "./stage.js";
import { setTransition } from "./transitions.js";
import { BLEND_MODES } from "./wgsl.js";

/** The largest side of a picture a layer's effects work on. */
const MOST = 4096;
/** A compound clip inside a compound clip, this deep at most. */
const DEEPEST = 8;
const WHOLE = [0, 0, 1, 1];
/** A picture this little larger than its place on the target counts as the same size: one point a pixel. */
const SAME = 0.01;
/** Whether a `steady` moves the picture at all. */
export const isMoved = (s) => (s.scale ?? 1) > 0 && !!(s.x || s.y || s.turn || (s.scale ?? 1) !== 1);
const ADDED = -1;
/**
 * A layer whose middle and sides are this near to those of the canvas is the canvas: half a pixel where its short side
 * has 1,080. It is a share, so that a preview of any size decides as the export does. A video of 854 by 480 in a frame
 * of 1,920 by 1,080 is 0.42 of a pixel short at two sides.
 */
const NEAR = 0.5 / 1080;
/** The effects that go by the picture of the file, of which the layer shows a part. */
const OF_FILE = ["erase", "cutout", "steady"];

/** The first effect that goes by the frame and changes something, after the last of those that go by the file. */
function firstOfFrame(effects, env) {
	let first = null;
	for (const e of effects) {
		if (OF_FILE.includes(e.kind)) first = null;
		else if (!first && EFFECTS[e.kind]?.frame) {
			env.seconds = e.seconds;
			if (!EFFECTS[e.kind].rest(e.settings, env)) first = e;
		}
	}
	return first;
}
/** For each device, who wants to hear of its loss, and what was said when it is lost already. */
const listeners = new WeakMap();
/**
 * Calls `told(info)` when the device is lost, and answers what ends that. A promise cannot be left: whoever waited
 * for `device.lost` would stay in memory, with all it holds, as long as the device lives.
 */
function whenLost(device, told) {
	let one = listeners.get(device);
	if (!one) {
		const made = (one = { all: new Set(), info: null });
		listeners.set(device, made);
		device.lost.then((info) => {
			made.info = info;
			for (const call of [...made.all]) if (made.all.has(call)) call(info);
		});
	}
	one.all.add(told);
	if (one.info) queueMicrotask(() => one.all.has(told) && told(one.info));
	return () => one.all.delete(told);
}

/** Pictures kept on the card beyond this many bytes go again, the one not seen for longest first. */
const KEPT_BYTES = 512 * 1024 * 1024;
/** So many points of a picture are sent to the card at once before it shows: a large one goes in parts. */
const PART = 1_000_000;
/** What was made to draw into before it is needed stays for so many frames more than other pictures do. */
const EARLY = 300;
/** A picture that a frame to come needs is not let go of for so many milliseconds. */
const HELD = 4000;

export class Drawer {
	/**
	 * `width` and `height` are the pixels it draws: those of the canvas, or fewer for a preview. `onLost` is
	 * called when the device is lost: make a new device and hand it to `rebuild`. `onAgain` is called when the
	 * frame drawn last lacks a picture that the card takes another way: draw it once more.
	 */
	constructor(device, { width, height, onLost, onAgain } = {}) {
		this.width = Math.max(1, Math.round(width));
		this.height = Math.max(1, Math.round(height));
		this.onLost = onLost;
		this.onAgain = onAgain;
		/** How wide a blur spreads past a layer's own edge, in sigmas. 0 cuts it at the edge. */
		this.lost = null;
		this.luts = new Map();
		this.#start(device);
	}

	#stage;
	#shapes;
	#tables;
	#kept = new Map();
	#keptBytes = 0;
	/** Pictures that are on their way to the card in parts, by the same names. */
	#begun = new Map();
	#last = null;
	#target = { view: null, format: COLOR };
	#env = { width: 0, height: 0, unit: 1, px: 1, scale: 1, seconds: 0, open: false, short: 0, tables: null, part: WHOLE, room: 0, texel: [1, 1] };
	#drawn = [null, null, null];
	#lies = { x: 0, y: 0, turn: 0, across: 1, down: 1 };
	#color = new Float32Array(4);
	#scratch = new Uint8Array(0);
	#query = null;
	/** Whether this card takes decoded frames of a video as they are: nothing while no answer came yet. */
	#takes = null;
	#asked = null;
	#flat = null;
	/** The numbers of the last two frames that were drawn: a picture used after the first of them may be one that shows. */
	#drawnAt = [0, 0];
	#fonts = 0;
	/** Stops listening for the loss of the device. */
	#leave = () => {};
	/** While `flat` works: where the picture of the layer is left, in place of being put on a canvas. */
	#caught = null;

	#start(device) {
		// What lay on the card before: it may still be there, when the page changed cards by itself.
		if (this.#stage) this.#empty();
		this.device = device;
		this.lost = null;
		this.#stage = new Stage(device);
		this.#shapes = new Shapes(this.#stage);
		this.#shapes.fonts = this.#fonts;
		this.#drawnAt = [0, 0];
		this.#tables = new Tables(this.#stage, this.luts);
		this.#env.tables = this.#tables;
		this.#last = null;
		this.#query = null;
		// Without a card an export draws most pictures on a 2D canvas (web/player/plain.js), which reads the colours of a
		// small video a little otherwise than WebGPU: then all of them are read there, or they would change in the middle of a film.
		this.#takes = isProgram(device) ? false : null;
		this.#asked = null;
		this.#leave();
		this.#leave = whenLost(device, (info) => {
			this.lost = info;
			this.onLost?.(info);
		});
	}

	/** After the device was lost: goes on with a new one. Pictures are sent to the card again as frames name them. */
	rebuild(device) {
		this.#start(device);
	}

	/** Another number when a font came: the letters of masks are drawn anew. */
	set fonts(number) {
		this.#fonts = this.#shapes.fonts = number;
	}

	/** What stopped the shaders from compiling, or nothing. For checks. */
	faults() {
		return this.#stage.faults();
	}

	resize(width, height) {
		this.width = Math.max(1, Math.round(width));
		this.height = Math.max(1, Math.round(height));
	}

	/** Gives a colour table of an effect `lut` its `.cube` text, by the id the effect names. Nothing takes it away. */
	setLut(id, text) {
		if (text === null || text === undefined) this.luts.delete(id);
		else this.luts.set(id, readCube(text));
		this.#tables.forgetLut(id);
	}

	/**
	 * Draws `frame`. `target` is a texture to show it in, such as a canvas's current one; without it the
	 * picture stays on the card for `read`. Answers false when the device is lost.
	 */
	draw(frame, target) {
		if (this.lost) return false;
		const s = this.#stage;
		s.begin();
		this.#drawnAt = [this.#drawnAt[1], s.frame];
		if (this.#query) s.mark(this.#query, 0);
		const out = this.#frame(frame, this.width, this.height, 0);
		if (target) {
			this.#target.view = target.createView();
			this.#target.format = formatOf(target.format);
			s.set(0, 1, 1, 0, 0);
			s.set(1, 0, 0, 1);
			s.pass(E.copy, this.#target, out);
		}
		if (this.#query) s.mark(this.#query, 1);
		s.give(this.#last);
		this.#last = out;
		s.end();
		if (s.frame % 256 === 0) this.#trim();
		if (this.#keptBytes > KEPT_BYTES) this.#lighten(KEPT_BYTES);
		return true;
	}

	/**
	 * The picture of one layer by itself, upright, with its effects and masks: for who places it otherwise, such as
	 * in a 3D space. `width` and `height` are those of the frame it stands in, `scale` the pixels to draw for one of
	 * the frame. Answers `{ texture, width, height }`: a texture for the caller, colours multiplied, and how large
	 * it stands in the frame, with the room a glow or shadow takes around the layer. Place, turn, mirroring and
	 * opacity are left to the caller. Hand the answer in as `keep` the next time and its texture is used again; to
	 * let go, destroy the texture. Nothing when the layer has no picture. Not to be called while `draw` runs.
	 */
	flat(layer, width, height, scale = 1, keep = null) {
		if (this.lost) return null;
		const s = this.#stage;
		s.begin();
		const caught = this.#upright(layer, width, height, scale);
		const { now } = caught;
		if (now) {
			if (!keep || keep.device !== this.device || keep.texture.width !== now.width || keep.texture.height !== now.height) {
				keep?.texture.destroy();
				const texture = this.device.createTexture({ size: [now.width, now.height], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
				keep = { texture, device: this.device, target: { view: texture.createView(), format: COLOR }, width: 0, height: 0 };
			}
			keep.width = caught.width / scale;
			keep.height = caught.height / scale;
			s.set(0, 1, 1, 0, 0);
			s.set(1, 0, 0, 1);
			s.pass(E.copy, keep.target, now);
			s.give(now);
		}
		s.end();
		return now ? keep : null;
	}

	/** The picture of one layer as `flat` has it, in a room of the stage: `{ now, width, height }`. */
	#upright(layer, width, height, scale) {
		const look = { ...layer.looks[0], x: 0, y: 0, turn: 0, opacity: 1 };
		const caught = (this.#caught = { now: null, width: 0, height: 0 });
		try {
			this.#layer(null, { source: layer.source, size: layer.size, kind: layer.kind, blend: "normal", looks: [look] }, scale, scale, width * scale, height * scale, 0, true);
		} finally {
			this.#caught = null;
		}
		return caught;
	}

	/**
	 * What `frame` needs that is not made yet, for one that shows soon: see dry.js. Nothing is drawn or made. Nothing when
	 * the device is lost. Not to be called while `draw` runs.
	 */
	lacks(frame) {
		return this.#tried((dry) => dry.pass(E.copy, this.#target, this.#frame(frame, this.width, this.height, 0)));
	}

	/** The same for `flat`. */
	lacksFlat(layer, width, height, scale = 1) {
		return this.#tried((dry) => {
			if (this.#upright(layer, width, height, scale).now) dry.pass(E.copy, { format: COLOR });
		});
	}

	#tried(draw) {
		if (this.lost) return null;
		const [stage, shapes] = [this.#stage, this.#shapes];
		const dry = new Dry(stage);
		[this.#stage, this.#shapes] = [dry, new DryShapes(dry, shapes)];
		try {
			draw(dry);
		} finally {
			[this.#stage, this.#shapes] = [stage, shapes];
		}
		return dry;
	}

	/** Has pipelines of `lacks` made beside the page; `coming` says how many are not there yet. */
	ready(pipelines) {
		this.#stage.ready(pipelines);
	}

	get coming() {
		return this.#stage.coming.size;
	}

	readyGradient(css, width, height) {
		this.#gradientOf(css, width, height);
	}

	readyShape(asked) {
		this.#stage.begin();
		this.#shapes.of(...asked);
		this.#stage.end();
	}

	readyRooms(rooms) {
		const s = this.#stage;
		for (const [width, height, format] of rooms) {
			const entry = s.make(width, height, format, true);
			entry.stamp = s.frame + EARLY;
			s.give(entry);
		}
	}

	/**
	 * Sends a picture to the card before it is drawn, a part of a large one at a time: "more" while there is some left, "done",
	 * or "full" when there is no room for it.
	 */
	send(source) {
		const of = source.image ?? source.pixels;
		const size = of && sizeOf(of);
		if (this.lost || !(size?.[0] > 0 && size[1] > 0)) return "full";
		const s = this.#stage;
		const [width, height] = size;
		const key = source.slot ?? of;
		const { version } = source;
		const kept = this.#kept.get(key);
		if (kept?.entry.width === width && kept.entry.height === height) {
			this.#fill(kept, source, width, height);
			kept.held = performance.now() + HELD;
			return "done";
		}
		let begun = this.#begun.get(key);
		if (begun && (begun.of !== of || begun.version !== version || begun.entry.width !== width || begun.entry.height !== height)) {
			this.#leaveBegun(key);
			begun = null;
		}
		if (!begun) {
			const room = KEPT_BYTES - width * height * 4;
			if (this.#keptBytes > room) this.#lighten(room);
			if (this.#keptBytes > room) return "full";
			begun = { entry: s.make(width, height, COLOR, false), of, version, rows: 0, at: performance.now() };
			this.#begun.set(key, begun);
		}
		const inParts = [globalThis.ImageBitmap, globalThis.OffscreenCanvas].some((kind) => kind && source.image instanceof kind);
		if (inParts) {
			const rows = Math.min(height - begun.rows, Math.max(1, Math.floor(PART / width)));
			const origin = [0, begun.rows];
			s.device.queue.copyExternalImageToTexture({ source: of, origin }, { texture: begun.entry.texture, origin, premultipliedAlpha: true }, [width, rows]);
			begun.rows += rows;
			if (begun.rows < height) return "more";
		}
		this.#begun.delete(key);
		if (kept) this.#drop(key, kept);
		const made = { entry: begun.entry, of: inParts ? of : null, version, stamp: s.frame, soon: performance.now(), held: performance.now() + HELD };
		this.#kept.set(key, made);
		this.#keptBytes += width * height * 4;
		if (!inParts) this.#fill(made, source, width, height);
		return "done";
	}

	#leaveBegun(key) {
		const { entry } = this.#begun.get(key);
		this.#stage.forget(entry.id);
		entry.texture.destroy();
		this.#begun.delete(key);
	}

	/** Lets go of what was sent before `time`, by the clock of the page, and never drawn. */
	letGoSoon(time) {
		for (const [key, { at }] of this.#begun) if (at < time) this.#leaveBegun(key);
		for (const [key, kept] of this.#kept) if (kept.soon && kept.soon < time) this.#drop(key, kept);
	}

	/** What had to be made in the middle of drawing, in words, since the list was emptied. */
	get firsts() {
		return this.#stage.firsts;
	}

	/**
	 * Resolves when it is known whether the card took the video frames of the frame drawn last. True when it did
	 * not, so that the frame has to be drawn again: an export waits for this before it uses the picture.
	 */
	async sure() {
		return this.#asked ? this.#asked : false;
	}

	/** The frame drawn last as { width, height, data }: RGBA of 8 bits, not multiplied by the opacity. */
	async read() {
		const picture = await this.#stage.pixels(this.#last);
		const d = picture.data;
		for (let i = 0; i < d.length; i += 4) {
			const a = d[i + 3];
			if (a > 0 && a < 255) {
				d[i] = Math.min(255, Math.round((d[i] * 255) / a));
				d[i + 1] = Math.min(255, Math.round((d[i + 1] * 255) / a));
				d[i + 2] = Math.min(255, Math.round((d[i + 2] * 255) / a));
			}
		}
		return picture;
	}

	/** Passes and new pictures of the last frame, and what the drawer holds on the card. */
	get stats() {
		const s = this.#stage;
		return { passes: s.passes, made: s.made, ...s.held(), kept: this.#kept.size, keptBytes: this.#keptBytes, pipelines: s.pipelines.size };
	}

	/**
	 * Milliseconds the card takes for `frame`, as the middle one of `rounds` drawings. It needs a device with
	 * "timestamp-query"; without one it answers the time until the card says it is done, which is longer.
	 */
	async time(frame, rounds = 20) {
		const s = this.#stage;
		const d = this.device;
		const times = [];
		if (!d.features.has("timestamp-query")) {
			for (let i = 0; i < rounds; i++) {
				const from = performance.now();
				this.draw(frame);
				await d.queue.onSubmittedWorkDone();
				times.push(performance.now() - from);
			}
		} else {
			const set = d.createQuerySet({ type: "timestamp", count: 2 });
			const solved = d.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
			const read = d.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
			for (let i = 0; i < rounds; i++) {
				this.#query = set;
				this.draw(frame);
				this.#query = null;
				const encoder = d.createCommandEncoder();
				encoder.resolveQuerySet(set, 0, 2, solved, 0);
				encoder.copyBufferToBuffer(solved, 0, read, 0, 16);
				d.queue.submit([encoder.finish()]);
				await read.mapAsync(GPUMapMode.READ);
				const t = new BigInt64Array(read.getMappedRange());
				times.push(Number(t[1] - t[0]) / 1e6);
				read.unmap();
			}
			set.destroy();
			solved.destroy();
			read.destroy();
		}
		times.sort((a, b) => a - b);
		return { middle: times[times.length >> 1], least: times[0], most: times[times.length - 1], exact: d.features.has("timestamp-query") };
	}

	close() {
		this.#leave();
		this.#empty();
	}

	/** Lets go of everything on the card. */
	#empty() {
		this.#shapes.close();
		this.#tables.close();
		for (const kept of [...this.#kept.values(), ...this.#begun.values()]) kept.entry.texture.destroy();
		this.#kept.clear();
		this.#begun.clear();
		this.#keptBytes = 0;
		this.#stage.close();
	}

	#trim() {
		const s = this.#stage;
		this.#shapes.trim();
		for (const [key, kept] of this.#kept) {
			if (s.frame - kept.stamp > 600) this.#drop(key, kept);
		}
	}

	#drop(key, kept) {
		this.#stage.forget(kept.entry.id);
		kept.entry.texture.destroy();
		this.#keptBytes -= kept.entry.width * kept.entry.height * 4;
		this.#kept.delete(key);
	}

	/**
	 * More than `most` bytes are kept: those go that the last frames did not show. They are sent again when they come back.
	 * What the picture of now has stays, however much was got ready since, and what one to come needs.
	 */
	#lighten(most) {
		const now = this.#stage.frame;
		const time = performance.now();
		for (const [key, kept] of [...this.#kept].sort((a, b) => a[1].stamp - b[1].stamp)) {
			if (this.#keptBytes <= most || now - kept.stamp < 8 || kept.stamp > this.#drawnAt[0]) return;
			if (!(kept.held > time)) this.#drop(key, kept);
		}
	}

	/** A whole frame into a new picture of `w` by `h` pixels. */
	#frame(frame, w, h, depth) {
		const s = this.#stage;
		const kx = w / frame.width;
		const ky = h / frame.height;
		let acc = s.take(w, h);
		const back = frame.background;
		if (back === null || back === undefined) s.clear(acc);
		else if (typeof back === "string" && back.includes("gradient(")) this.#gradient(acc, back);
		else if (back.pictures) acc = this.#blurredBack(acc, back, w, h);
		else {
			const c = colorInto(this.#color, back, 0x000000ff);
			s.clear(acc, c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]);
		}
		for (const item of frame.items) {
			if (item.layer) this.#layer(acc, item.layer, kx, ky, w, h, depth, false);
			else if (item.adjust) acc = this.#adjust(acc, item.adjust, w, h);
			else if (item.transition) this.#transition(acc, item.transition, kx, ky, w, h, depth);
		}
		return acc;
	}

	#gradient(acc, css) {
		const s = this.#stage;
		const entry = this.#gradientOf(css, acc.width, acc.height);
		s.set(0, 1, 1, 0, 0);
		s.set(1, 0, 0, 1);
		s.pass(E.copy, acc, entry);
	}

	#gradientOf(css, width, height) {
		const s = this.#stage;
		const key = `${css}|${width}|${height}`;
		let kept = this.#kept.get(key);
		if (s.isDry) {
			if (!kept) s.gradients.push([css, width, height]);
			return s.make(width, height, COLOR);
		}
		if (!kept) {
			const canvas = gradientCanvas(css, width, height);
			const entry = s.make(width, height, COLOR, false);
			if (canvas) s.device.queue.copyExternalImageToTexture({ source: canvas }, { texture: entry.texture, premultipliedAlpha: true }, [width, height]);
			kept = { entry, of: css, version: 0, stamp: 0 };
			this.#kept.set(key, kept);
			this.#keptBytes += width * height * 4;
			s.firsts.push("gradient");
		}
		kept.stamp = s.frame;
		return kept.entry;
	}

	/** The pictures of the main track, each filling the canvas, blurred. */
	#blurredBack(acc, back, w, h) {
		const s = this.#stage;
		s.clear(acc, 0, 0, 0, 1);
		for (const source of back.pictures) {
			const entry = this.#picture(source);
			if (!entry) continue;
			const crop = source.crop ?? WHOLE;
			const scale = Math.max(w / (entry.width * crop[2]), h / (entry.height * crop[3]));
			this.#place(acc, entry, w / 2, h / 2, (entry.width * crop[2] * scale) / 2, (entry.height * crop[3] * scale) / 2, 0, 1, 1, 1, 0, false, crop, !!source.straight, null);
		}
		if (!(back.intensity > 0)) return acc;
		const soft = blurred(s, acc, back.intensity * BLUR_SIGMA * (Math.min(w, h) / 1080), false);
		return this.#whole(acc, soft, w, h);
	}

	/** `out` in place of `acc`, at the full size. */
	#whole(acc, out, w, h) {
		const s = this.#stage;
		s.give(acc);
		if (out.width === w && out.height === h) return out;
		s.set(0, 1, 1, 0, 0);
		s.set(1, 0, 0, 1);
		const full = s.to(E.copy, w, h, out);
		s.give(out);
		return full;
	}

	#adjust(acc, effect, w, h) {
		const fx = EFFECTS[effect.kind];
		const env = this.#env;
		env.width = w;
		env.height = h;
		env.unit = env.px = Math.min(w, h) / 1080;
		env.short = Math.min(w, h);
		env.scale = 1;
		env.seconds = effect.seconds;
		env.open = false;
		if (!fx || fx.rest(effect.settings, env)) return acc;
		return this.#whole(acc, fx.run(this.#stage, acc, effect.settings, env), w, h);
	}

	#transition(acc, t, kx, ky, w, h, depth) {
		const s = this.#stage;
		const a = this.#alone(t.from, kx, ky, w, h, depth);
		const b = this.#alone(t.to, kx, ky, w, h, depth);
		const mode = BLEND_MODES.indexOf(t.to.blend);
		const shader = setTransition(s, t.kind, t.share, t.numbers, w, h);
		if (mode <= 0) s.pass(shader, acc, a, b, null, null, OVER, false);
		else {
			const mixed = s.to(shader, w, h, a, b);
			this.#join(acc, mixed, mode);
			s.give(mixed);
		}
		s.give(a);
		s.give(b);
	}

	/** A layer alone on a see-through picture as large as the canvas. */
	#alone(layer, kx, ky, w, h, depth) {
		const s = this.#stage;
		const out = s.take(w, h);
		s.clear(out);
		this.#layer(out, layer, kx, ky, w, h, depth, true);
		return out;
	}

	#layer(target, layer, kx, ky, w, h, depth, plain) {
		const s = this.#stage;
		const source = layer.source;
		let entry = null;
		let inner = false;
		if (source.frame) {
			if (depth >= DEEPEST) return;
			// The frame inside is drawn in its own shape, large enough for the longer way it is shown, and stretched
			// when it is placed: what is turned inside it stays turned by its own angles.
			const inside = source.frame;
			const size = layer.size ?? [inside.width, inside.height];
			const k = Math.min(Math.max((size[0] * kx) / inside.width, (size[1] * ky) / inside.height), MOST / inside.width, MOST / inside.height);
			// Only this layer is wanted by itself, not those in it.
			const caught = this.#caught;
			this.#caught = null;
			entry = this.#frame(inside, Math.max(1, Math.round(inside.width * k)), Math.max(1, Math.round(inside.height * k)), depth + 1);
			this.#caught = caught;
			inner = true;
		} else if (!source.color) {
			entry = this.#picture(source);
			if (!entry) return;
		}
		const mode = plain ? 0 : Math.max(0, BLEND_MODES.indexOf(layer.blend));
		const looks = layer.looks;
		if (looks.length > 1) {
			// Motion blur: the average of the layer at each moment, in place of the first look. A share of a dark
			// colour is less than one step of 8 bits, so it is added up in finer ones.
			const sum = s.take(w, h, FLOAT);
			s.clear(sum);
			const n = looks.length - 1;
			const { blur } = source;
			for (let i = 1; i <= n; i++) this.#look(sum, layer, looks[i], blur ? this.#picture(blur[Math.floor(((i - 0.5) * blur.length) / n)]) : entry, 1 / n, ADDED, kx, ky, w, h);
			this.#join(target, sum, mode);
			s.give(sum);
		} else this.#look(target, layer, looks[0], entry, 1, mode, kx, ky, w, h);
		if (inner) s.give(entry);
	}

	#look(target, layer, look, entry, weight, mode, kx, ky, w, h) {
		const s = this.#stage;
		const opacity = look.opacity * weight;
		if (!(opacity > 0)) return;
		const source = layer.source;
		const crop = source.crop ?? WHOLE;
		const size = layer.size;
		const baseW = size ? size[0] : entry ? (entry.width * crop[2]) / kx : w / kx;
		const baseH = size ? size[1] : entry ? (entry.height * crop[3]) / ky : h / ky;
		const fullW = baseW * Math.abs(look.scaleX) * kx;
		const fullH = baseH * Math.abs(look.scaleY) * ky;
		if (!(fullW > 0 && fullH > 0)) return;
		const cx = w / 2 + look.x * kx;
		const cy = h / 2 + look.y * ky;
		const mx = look.scaleX < 0 ? -1 : 1;
		const my = look.scaleY < 0 ? -1 : 1;
		const colour = source.color ? colorInto(this.#color, source.color) : null;
		const effects = look.effects;
		const masks = look.masks;

		// The picture the effects and masks work on: as large as the layer is on the target.
		const env = this.#env;
		const lw = Math.min(MOST, Math.max(1, Math.round(fullW)));
		const lh = Math.min(MOST, Math.max(1, Math.round(fullH)));
		env.unit = Math.min(w, h) / 1080;
		// The lines and grains of an effect shrink with the layer. A text has no size of its own: there the frame counts.
		const isText = layer.kind === "text";
		env.short = isText ? Math.min(w, h) : Math.min(fullW, fullH, MOST);
		env.px = env.short / 1080;
		env.open = false;
		env.width = lw;
		env.height = lh;
		// How large the layer is beside the canvas: a blur is that much narrower.
		env.scale = isText ? 1 : Math.sqrt((fullW * fullH) / (w * h));
		// Which part of the file's picture the layer shows, and how large one pixel of the file is on it.
		env.part = source.part ?? crop;
		env.room = 0;
		env.texel[0] = entry && !source.color ? lw / (entry.width * crop[2]) : 1;
		env.texel[1] = entry && !source.color ? lh / (entry.height * crop[3]) : 1;
		const caught = this.#caught;
		// Where the layer lies in a picture of the whole frame. Caught, it is upright in the middle of one that holds it all.
		const grow = caught ? Math.max(1, lw / w, lh / h) : 1;
		const fw = grow > 1 ? Math.min(MOST, Math.round(w * grow)) : w;
		const fh = grow > 1 ? Math.min(MOST, Math.round(h * grow)) : h;
		const [atX, atY, hx, hy] = caught ? [fw / 2, fh / 2, lw / 2, lh / 2] : [cx, cy, fullW / 2, fullH / 2];
		const [turn, sx, sy] = caught ? [0, 1, 1] : [look.turn, mx, my];
		const isFrame = turn % 360 === 0 && sx > 0 && sy > 0 && Math.max(Math.abs(atX - fw / 2), Math.abs(atY - fh / 2), Math.abs(hx - fw / 2), Math.abs(hy - fh / 2)) < NEAR * Math.min(fw, fh);
		// From this effect on the frame is worked on, with the layer in its place on it.
		const framed = isFrame || !effects ? null : firstOfFrame(effects, env);
		/** Nothing is done to the layer before. */
		let isDirect = false;
		let active = 0;
		let room = 0;
		// A picture that is kept steady is read in its new place at once, unless something is done to it before.
		let steady = null;
		if (effects)
			for (const e of effects) {
				const fx = EFFECTS[e.kind];
				env.seconds = e.seconds;
				if (e.kind === "cutout") {
					if (e.source) active++;
					continue;
				}
				if (e.kind === "steady") {
					if (!isMoved(e.settings)) continue;
					if (active === 0 && !steady) steady = e;
					else active++;
					continue;
				}
				if (e === framed) {
					isDirect = active === 0;
					active++;
					break;
				}
				if (!fx || fx.rest(e.settings, env)) continue;
				active++;
				if (fx.room) room = Math.max(room, fx.room(e.settings, env));
			}
		const masked = masks && masks.length > 0;
		if (active === 0 && !masked && !caught) {
			this.#place(target, entry, cx, cy, fullW / 2, fullH / 2, look.turn, mx, my, opacity, mode, true, crop, !!source.straight, colour, steady?.settings);
			return;
		}

		let pw = lw + 2 * room;
		let ph = lh + 2 * room;
		let now = entry;
		let own = false;
		const texels = entry ? Math.max((entry.width * crop[2]) / lw, (entry.height * crop[3]) / lh) : 1;
		if (isDirect) {
			[pw, ph] = [fw, fh];
			now = s.take(pw, ph);
			s.clear(now);
			this.#place(now, entry, atX, atY, hx, hy, turn, sx, sy, 1, 0, true, crop, !!source.straight, colour, steady?.settings);
			own = true;
		} else if (caught || room > 0 || colour || source.straight || crop !== WHOLE || steady || texels > 1 + SAME) {
			now = s.take(pw, ph);
			s.clear(now);
			this.#place(now, entry, pw / 2, ph / 2, lw / 2, lh / 2, 0, 1, 1, 1, 0, room > 0, crop, !!source.straight, colour, steady?.settings);
			own = true;
		}
		env.width = pw;
		env.height = ph;
		env.room = room;
		if (effects)
			for (const e of effects) {
				if (e === framed && !isDirect) {
					const laid = s.take(fw, fh);
					s.clear(laid);
					this.#place(laid, now, atX, atY, (hx * pw) / lw, (hy * ph) / lh, turn, sx, sy, 1, 0, room === 0, WHOLE, false, null);
					if (own) s.give(now);
					now = laid;
					own = true;
					[pw, ph, room] = [fw, fh, 0];
					env.width = pw;
					env.height = ph;
					env.room = 0;
				}
				const kind = EFFECTS[e.kind];
				env.seconds = e.seconds;
				let next;
				if (e.kind === "cutout") {
					const kept = e.source && this.#picture(e.source);
					if (!kept) continue;
					const laid = this.#laid(kept, env.part, pw, ph, lw, lh);
					next = s.to(E.cutout, pw, ph, now, laid);
					s.give(laid);
				} else if (e.kind === "steady") {
					if (e === steady || !isMoved(e.settings)) continue;
					// The part of the file that shows lies in the room there is around the layer.
					const part = [room / pw, room / ph, lw / pw, lh / ph];
					const whole = [part[0] - (crop[0] / crop[2]) * part[2], part[1] - (crop[1] / crop[3]) * part[3], part[2] / crop[2], part[3] / crop[3]];
					next = s.take(pw, ph);
					s.clear(next);
					this.#place(next, now, pw / 2, ph / 2, lw / 2, lh / 2, 0, 1, 1, 1, 0, room > 0, part, false, null, e.settings, whole, part);
				} else if (!kind || kind.rest(e.settings, env)) continue;
				else {
					// What is behind a box is another picture of the same place.
					const plate = e.source && this.#picture(e.source);
					env.plate = plate ? this.#laid(plate, env.part, pw, ph, lw, lh) : null;
					next = kind.run(s, now, e.settings, env);
					if (env.plate) s.give(env.plate);
					env.plate = null;
				}
				if (own) s.give(now);
				now = next;
				own = true;
			}
		if (masked) {
			const drawn = this.#drawn;
			let lies = null;
			if (framed) {
				lies = this.#lies;
				[lies.x, lies.y, lies.turn, lies.across, lies.down] = [atX, atY, turn, (sx * lw) / (2 * hx), (sy * lh) / (2 * hy)];
			}
			if (setMasks(s, masks, pw, ph, lw, lh, kx, this.#shapes, drawn, lies) > 0) {
				const next = s.to(E.mask, pw, ph, now, drawn[0], drawn[1], drawn[2]);
				if (own) s.give(now);
				now = next;
				own = true;
			}
		}
		if (caught) {
			caught.now = now;
			caught.width = (fullW * pw) / lw;
			caught.height = (fullH * ph) / lh;
			return;
		}
		if (framed) this.#place(target, now, w / 2, h / 2, w / 2, h / 2, 0, 1, 1, opacity, mode, false, WHOLE, false, null);
		else this.#place(target, now, cx, cy, ((fullW / 2) * pw) / lw, ((fullH / 2) * ph) / lh, look.turn, mx, my, opacity, mode, room === 0, WHOLE, false, null);
		if (own) s.give(now);
	}

	/**
	 * A second picture of the file as large as the layer, and the same `part` of it, for an effect that reads both: a finer
	 * one is the mean of what a pixel covers. Who asks gives it back.
	 */
	#laid(kept, part, pw, ph, lw, lh) {
		const laid = this.#stage.take(pw, ph);
		this.#stage.clear(laid);
		this.#place(laid, kept, pw / 2, ph / 2, lw / 2, lh / 2, 0, 1, 1, 1, 0, false, part, false, null);
		return laid;
	}

	/**
	 * Puts a picture, or a colour, on `target`: its middle at `cx`, `cy`, half as wide and high as `hx`, `hy`,
	 * all in pixels of the target. `mode` is a blend mode, or ADDED to add it to what is there. `lies`, when it is
	 * there, says how the picture is moved, turned and enlarged before its part `crop` is taken; `whole` is where the
	 * whole picture is in what is read, and `there` how much of it there is.
	 */
	#place(target, entry, cx, cy, hx, hy, turn, mx, my, opacity, mode, softEdge, crop, straight, colour, lies = null, whole = WHOLE, there = WHOLE) {
		const s = this.#stage;
		const angle = (turn * Math.PI) / 180;
		s.set(0, cx, cy, hx, hy);
		s.set(1, Math.cos(angle), Math.sin(angle), mx, my);
		s.set(2, target.width, target.height, opacity, mode > 0 ? mode : 0);
		s.set(3, crop[0], crop[1], crop[2], crop[3]);
		const texels = entry ? Math.max((entry.width * crop[2]) / (2 * hx), (entry.height * crop[3]) / (2 * hy)) / (lies?.scale ?? 1) : 1;
		// One point for each of the picture's pixels under a pixel of the target, a side: a picture made smaller is
		// the mean of what a pixel covers, and so a preview is the whole frame made smaller there too.
		s.set(4, Math.min(4, Math.max(1, Math.ceil(texels - SAME))), straight ? 1 : 0, softEdge ? 1 : 0, colour ? 1 : 0);
		if (lies) {
			const by = ((lies.turn ?? 0) * Math.PI) / 180;
			const size = lies.scale ?? 1;
			s.set(6, Math.cos(by) / size, Math.sin(by) / size, lies.x ?? 0, lies.y ?? 0);
			s.set(7, whole[0], whole[1], whole[2], whole[3]);
			s.set(8, there[0], there[1], there[2], there[3]);
		} else s.set(6);
		if (colour) s.set(5, colour[0] * colour[3], colour[1] * colour[3], colour[2] * colour[3], colour[3]);
		if (mode > 0) {
			const under = s.copyOf(target);
			s.pass(E.place_blend, target, entry, under, null, null, PLAIN, false);
			s.give(under);
		} else s.pass(E.place, target, entry, null, null, null, mode === ADDED ? ADD : OVER, false);
	}

	/** A picture as large as `target` on it, by a blend mode. */
	#join(target, over, mode) {
		const s = this.#stage;
		if (mode <= 0) {
			s.set(0, 1, 1, 0, 0);
			s.set(1, 0, 0, 1);
			s.pass(E.copy, target, over, null, null, null, OVER, false);
			return;
		}
		const under = s.copyOf(target);
		s.set(0, mode, 1);
		s.pass(E.join, target, under, over);
		s.give(under);
	}

	/** The picture of a source on the card. It is sent there when it is new or changed. */
	#picture(source) {
		const s = this.#stage;
		if (source.texture) return s.foreign(source.texture);
		const of = source.image ?? source.pixels;
		if (!of) return null;
		const key = source.slot ?? of;
		const [width, height] = sizeOf(of);
		if (!(width > 0 && height > 0)) return null;
		let kept = this.#kept.get(key);
		if (s.isDry) {
			const isThere = of.isStandIn || (kept?.entry.width === width && kept.entry.height === height && kept.of === of && kept.version === source.version);
			if (!isThere) s.pictures.push(source);
			else if (kept) kept.held = performance.now() + HELD;
			return s.make(width, height, COLOR);
		}
		if (kept && (kept.entry.width !== width || kept.entry.height !== height)) {
			this.#drop(key, kept);
			kept = undefined;
		}
		if (!kept) {
			kept = { entry: s.make(width, height, COLOR, false), of: null, version: undefined, stamp: 0, soon: 0, held: 0 };
			this.#kept.set(key, kept);
			this.#keptBytes += width * height * 4;
			s.firsts.push(`picture ${width}x${height}`);
		}
		kept.stamp = s.frame;
		kept.soon = kept.held = 0;
		if (kept.of !== of || kept.version !== source.version) this.#fill(kept, source, width, height);
		return kept.entry;
	}

	#fill(kept, source, width, height) {
		const of = source.image ?? source.pixels;
		kept.of = of;
		kept.version = source.version;
		if (source.bytes) this.#stage.device.queue.writeTexture({ texture: kept.entry.texture }, source.bytes, { bytesPerRow: width * 4 }, [width, height]);
		else if (source.image) this.#send(of, kept.entry.texture, width, height);
		else this.#stage.device.queue.writeTexture({ texture: kept.entry.texture }, this.#multiplied(of), { bytesPerRow: width * 4 }, [width, height]);
	}

	/**
	 * Sends an image to the card. Some cards, software ones among them, refuse the decoded frames of a video and
	 * leave the picture empty. That is only known a moment later, so the first ones are watched: once one is
	 * refused, all go over a 2D canvas, and the frame is drawn again.
	 */
	#send(image, texture, width, height) {
		const { device } = this;
		const isFrame = typeof VideoFrame === "function" && image instanceof VideoFrame;
		const put = (source) => device.queue.copyExternalImageToTexture({ source }, { texture, premultipliedAlpha: true }, [width, height]);
		if (!isFrame || this.#takes === true) return put(image);
		if (this.#takes === false) {
			this.#flat ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
			const { canvas } = this.#flat;
			if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height];
			this.#flat.clearRect(0, 0, width, height);
			this.#flat.drawImage(image, 0, 0, width, height);
			// A card that is none but a program gets bytes: they reach it four times as fast as a canvas does (check/sources/card-run.mjs).
			if (!isProgram(device)) return put(canvas);
			return device.queue.writeTexture({ texture }, this.#multiplied(this.#flat.getImageData(0, 0, width, height)), { bytesPerRow: width * 4 }, [width, height]);
		}
		device.pushErrorScope("validation");
		let popped;
		try {
			put(image);
		} finally {
			popped = device.popErrorScope();
		}
		const answer = popped.then(
			(error) => {
				if (this.device !== device || this.#takes === false) return this.device === device;
				this.#takes = !error;
				if (!error) return false;
				for (const kept of this.#kept.values()) kept.of = null;
				this.onAgain?.();
				return true;
			},
			() => false,
		);
		const before = this.#asked;
		const all = Promise.all([before, answer]).then((said) => {
			if (this.#asked === all) this.#asked = null;
			return said.some(Boolean);
		});
		this.#asked = all;
	}

	/** The bytes of `pixels` multiplied by their opacity. */
	#multiplied(pixels) {
		const d = pixels.data;
		if (this.#scratch.length < d.length) this.#scratch = new Uint8Array(d.length);
		const out = this.#scratch;
		for (let i = 0; i < d.length; i += 4) {
			const a = d[i + 3];
			out[i] = Math.round((d[i] * a) / 255);
			out[i + 1] = Math.round((d[i + 1] * a) / 255);
			out[i + 2] = Math.round((d[i + 2] * a) / 255);
			out[i + 3] = a;
		}
		return out.subarray(0, d.length);
	}
}

const sizeOf = (of) => [of.displayWidth ?? of.videoWidth ?? of.naturalWidth ?? of.width, of.displayHeight ?? of.videoHeight ?? of.naturalHeight ?? of.height];

/** The tables of the effects `curves` and `lut` as pictures, made when a frame first needs them. */
class Tables {
	constructor(stage, luts) {
		this.stage = stage;
		this.luts = luts;
		this.curveOf = new WeakMap();
		this.curveBy = new Map();
		this.lutBy = new Map();
	}

	/** The strip of a curves effect's settings, or nothing when its curves change nothing. */
	curves(s) {
		const known = this.curveOf.get(s);
		if (known && known.master === s.master && known.red === s.red && known.green === s.green && known.blue === s.blue) return known.entry;
		const key = `${s.master}|${s.red}|${s.green}|${s.blue}`;
		let entry = this.curveBy.get(key);
		if (entry === undefined) {
			const table = curveTable(s.master, s.red, s.green, s.blue);
			entry = table ? this.strip(table) : null;
			this.curveBy.set(key, entry);
		}
		this.curveOf.set(s, { master: s.master, red: s.red, green: s.green, blue: s.blue, entry });
		return entry;
	}

	strip(numbers) {
		const halves = new Uint16Array(numbers.length);
		for (let i = 0; i < numbers.length; i++) halves[i] = half(numbers[i]);
		return this.stage.filled(numbers.length / 4, 1, halves, FLOAT);
	}

	/** The table of a colour-table effect: { entry, size, low, high }, or nothing when there is none by that id. */
	lut(id) {
		let found = this.lutBy.get(id);
		if (found === undefined) {
			const table = this.luts.get(id);
			if (!table) return null;
			const numbers = table.slices ?? table.strip;
			const halves = new Uint16Array(numbers.length);
			for (let i = 0; i < numbers.length; i++) halves[i] = half(numbers[i]);
			const entry = table.size ? this.stage.filled(table.size * table.size, table.size, halves, FLOAT) : this.stage.filled(256, 1, halves, FLOAT);
			found = { entry, size: table.size, low: table.low, high: table.high };
			this.lutBy.set(id, found);
		}
		return found;
	}

	forgetLut(id) {
		const found = this.lutBy.get(id);
		if (!found) return;
		this.stage.forget(found.entry.id);
		found.entry.texture.destroy();
		this.lutBy.delete(id);
	}

	close() {
		for (const entry of this.curveBy.values()) entry?.texture.destroy();
		for (const found of this.lutBy.values()) found.entry.texture.destroy();
	}
}

export { BLEND_MODES };
