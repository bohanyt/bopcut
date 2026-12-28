// The frames the player is checked with: the sample of check/frame/sample.mjs as it is written, and that
// sample with one thing changed at a time. Each comes as the cells `reel` would write, as the plain frame they
// were made of, and as the frame the drawer should get with made-up pictures in place of the media.

import { EFFECTS } from "../../web/gpu/effects.js";
import { FRAME, frameCells } from "../frame/sample.mjs";
import { STAND_IN } from "./stand-in.mjs";

export { STAND_IN };

/** The size of those pictures. */
const OWN = [540, 960];

const clone = (value) => structuredClone(value);
const look = (more = {}) => ({ x: 0, y: 0, z: 0, turn: 0, turnX: 0, turnY: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [], ...more });
const mix = (f) => f.items[3];

/** A name, what it changes in a copy of the sample, and the pixels it is drawn at. `back`: a colour written into the cells afterwards. */
const CHANGES = [
	["sample", () => {}, [1920, 1080]],
	["sample-half", () => {}, [960, 540]],
	["still", (f) => {
		// Without the looks of a motion blur the first look counts, with its effects and masks.
		f.items[0].layer.motion = [];
		f.items[0].layer.look.masks.pop();
	}, [960, 540]],
	["letters", (f) => {
		f.items[0].layer.motion = [];
		f.items[0].layer.look.masks = [{ kind: "text", mode: "add", settings: { content: "AB", fontSize: 30, fontFamily: "Arial" } }];
	}, [960, 540], { answer: false }],
	["wipe-early", (f) => Object.assign(mix(f), { share: 0.1, numbers: [1, 0, 0.2] }), [960, 540]],
	["wipe-middle", (f) => Object.assign(mix(f), { share: 0.5, numbers: [0, 1, 0.4] }), [960, 540]],
	["wipe-late", (f) => Object.assign(mix(f), { transition: "circle", share: 0.9, numbers: [1, 0.3] }), [960, 540]],
	["colour-back", (f) => {
		f.items[0].layer.blend = "screen";
	}, [960, 540], { back: 0x336699ff }],
	["adjusted", (f) => {
		f.items[1].effect = { kind: "color-adjust", settings: { brightness: 20, contrast: 30, saturation: -40, temperature: 10, tint: -10 }, seconds: null };
	}, [960, 540]],
	["flat-scene", (f) => {
		const scene = f.items[4].layer;
		scene.look = look({ x: 300, y: -100, turn: 10, scaleX: 0.5, scaleY: 0.5, opacity: 0.9 });
		scene.frame = {
			width: 540,
			height: 960,
			isSpace: false,
			background: null,
			items: [
				{ kind: "layer", layer: { ...clone(f.items[0].layer), width: 540, height: 960, blend: "normal", look: look({ scaleX: 0.8, scaleY: 0.8, turn: 15 }), motion: [] } },
				{ kind: "layer", layer: { ...clone(f.items[3].to), look: look({ y: 200, opacity: 0.7 }) } },
			],
		};
	}, [960, 540]],
	["no-back", (f) => {
		f.background = null;
	}, [960, 540]],
];

/** The frame the drawer should get for a plain frame of the sample, with the names of made-up pictures as sources. */
export function forDrawer(f) {
	if (f.isSpace) return { width: f.width, height: f.height, background: null, items: [] };
	const source = (l) => {
		if (l.source === "scene") return l.frame.isSpace ? null : { frame: forDrawer(l.frame) };
		return l.source === "text" ? STAND_IN.text : (STAND_IN[l.name] ?? null);
	};
	const layer = (l) => {
		const from = source(l);
		if (!from) return null;
		const one = (k) => ({ x: k.x, y: k.y, turn: k.turn, scaleX: k.scaleX, scaleY: k.scaleY, opacity: k.opacity, effects: k.effects.map((e) => ({ kind: e.kind, settings: e.settings, seconds: e.seconds ?? 0 })), masks: k.masks.map((m) => ({ kind: m.kind, mode: m.mode, settings: m.settings })) });
		return { source: from, size: l.width === null ? undefined : [l.width, l.height], blend: l.blend, kind: l.source === "text" ? "text" : undefined, looks: [l.look, ...l.motion].map(one) };
	};
	const back = f.background;
	const items = [];
	for (const item of f.items) {
		if (item.kind === "layer") {
			const l = layer(item.layer);
			if (l) items.push({ layer: l });
		} else if (item.kind === "adjust") items.push({ adjust: { kind: item.effect.kind, settings: item.effect.settings, seconds: item.effect.seconds ?? 0 } });
		else items.push({ transition: { kind: item.transition, numbers: item.numbers, share: item.share, from: layer(item.from) ?? { source: { color: 0 } }, to: layer(item.to) ?? { source: { color: 0 } } } });
	}
	return {
		width: f.width,
		height: f.height,
		background: !back ? null : back.kind === "blur" ? { pictures: back.pictures.map((p) => STAND_IN[p.name]), intensity: back.intensity } : back.color,
		items,
	};
}

/**
 * The same frame for the worked-out answers of check/gpu/expect.mjs, `by` times as large: they want every
 * size written out, a colour as four numbers, and only effects that do something.
 */
export function forAnswer(frame, by = 1) {
	const env = { width: frame.width * by, height: frame.height * by, unit: (Math.min(frame.width, frame.height) * by) / 1080, short: Math.min(frame.width, frame.height) * by, scale: 1, seconds: 0, open: false };
	const works = (e) => EFFECTS[e.kind] && !EFFECTS[e.kind].rest(e.settings, env);
	const layer = (l) => {
		// A layer without a size is as large as its source's own pixels, on whatever is drawn.
		const size = l.size ? [l.size[0] * by, l.size[1] * by] : l.source.frame ? [l.source.frame.width, l.source.frame.height] : OWN;
		const source = l.source.frame ? { frame: forAnswer(l.source.frame, 1) } : l.source;
		// The answers want every setting of a mask; the drawer takes these for the ones a frame leaves out.
		const whole = (m) => ({ ...m, settings: { centerX: 0, centerY: 0, rotation: 0, feather: 0, strokeWidth: 0, ...m.settings } });
		// With a motion blur the first look is not drawn, and the answers work its effects and masks out for all of them.
		const looks = l.looks.map((k, at) => ({ ...k, x: k.x * by, y: k.y * by, effects: at === 0 && l.looks.length > 1 ? [] : k.effects.filter(works), masks: at === 0 && l.looks.length > 1 ? [] : k.masks.map(whole) }));
		return { ...l, source, size, looks };
	};
	const back = frame.background;
	return {
		width: frame.width * by,
		height: frame.height * by,
		background: typeof back === "number" ? [((back >>> 24) & 255) / 255, ((back >>> 16) & 255) / 255, ((back >>> 8) & 255) / 255, (back & 255) / 255] : back,
		items: frame.items
			.filter((item) => !item.adjust || works(item.adjust))
			.map((item) => (item.layer ? { layer: layer(item.layer) } : item.transition ? { transition: { ...item.transition, from: layer(item.transition.from), to: layer(item.transition.to) } } : item)),
	};
}

/** Every check frame: `{ name, width, height, cells, plain, wanted, answer }`. `width` and `height` are the pixels to draw. */
export function frames() {
	const kept = clone(FRAME);
	const out = [];
	CHANGES.forEach(([name, change, [width, height], more = {}], at) => {
		for (const key of Object.keys(FRAME)) delete FRAME[key];
		Object.assign(FRAME, clone(kept));
		change(FRAME);
		const cells = frameCells();
		const plain = clone(FRAME);
		// Each buffer has a number of its own, and so have its texts.
		cells[4] = at + 1;
		cells[5] = at + 1;
		if (more.back !== undefined) {
			cells[cells[6] + 3] = 1;
			cells[cells[6] + 4] = more.back;
			plain.background = { kind: "color", color: more.back };
		}
		out.push({ name, width, height, cells, plain, wanted: forDrawer(plain), answer: more.answer !== false });
	});
	for (const key of Object.keys(FRAME)) delete FRAME[key];
	Object.assign(FRAME, kept);
	return out;
}
