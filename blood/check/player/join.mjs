// Checks web/player/join.js without a browser: the cells of each check frame, read by web/frame/read.js and
// joined, are the frame the drawer should get; and a frame joined again makes nothing new.
//   node blood/check/player/join.mjs
import assert from "node:assert/strict";
import { Reader } from "../../web/frame/read.js";
import { Join } from "../../web/player/join.js";
import { FRAME, frameCells } from "../frame/sample.mjs";
import { STAND_IN, frames } from "./frames.mjs";

/** The cells where a module would have them: in a larger memory, at a multiple of 8. */
function inMemory(cells, at = 4096) {
	const memory = new ArrayBuffer(at + cells.byteLength + 64);
	new Float64Array(memory, at, cells.length).set(cells);
	return [memory, at];
}

const asked = [];
const sources = {
	layer: (l) => {
		asked.push(`${l.source} ${l.name}`);
		return l.source === "text" ? STAND_IN.text : (STAND_IN[l.name] ?? null);
	},
	picture: (p) => STAND_IN[p.name] ?? null,
};

/** A joined frame as plain objects with only what the drawer reads. */
function plain(frame) {
	const settings = (s) => ({ ...s });
	const layer = (l) => ({
		source: l.source.frame ? { frame: plain(l.source.frame) } : l.source,
		size: l.size ? [...l.size] : undefined,
		blend: l.blend,
		kind: l.kind,
		looks: l.looks.map((k) => ({ x: k.x, y: k.y, turn: k.turn, scaleX: k.scaleX, scaleY: k.scaleY, opacity: k.opacity, effects: k.effects.map((e) => ({ kind: e.kind, settings: settings(e.settings), seconds: e.seconds })), masks: k.masks.map((m) => ({ kind: m.kind, mode: m.mode, settings: settings(m.settings) })) })),
	});
	const back = frame.background;
	return {
		width: frame.width,
		height: frame.height,
		background: back && typeof back === "object" ? { pictures: [...back.pictures], intensity: back.intensity } : back,
		items: frame.items.map((item) =>
			item.layer ? { layer: layer(item.layer) } : item.adjust ? { adjust: { kind: item.adjust.kind, settings: settings(item.adjust.settings), seconds: item.adjust.seconds } } : { transition: { kind: item.transition.kind, numbers: [...item.transition.numbers], share: item.transition.share, from: layer(item.transition.from), to: layer(item.transition.to) } },
		),
	};
}

let passed = 0;
function test(name, run) {
	run();
	passed += 1;
	console.log(`ok   ${name}`);
}

const all = frames();
const reader = new Reader();
const join = new Join(sources);

for (const f of all) {
	test(`${f.name}: the joined frame is the one the drawer should get`, () => {
		const [memory, at] = inMemory(f.cells);
		assert.deepEqual(plain(join.frame(reader.read(memory, at))), f.wanted);
	});
}

test("a 3D space is left to who draws it, and counted", () => {
	const [memory, at] = inMemory(all[0].cells);
	const frame = join.frame(reader.read(memory, at));
	assert.equal(join.left.spaces, 1);
	assert.equal(join.left.sources, 0);
	assert.equal(frame.items.length, 4);
	// With someone who draws it, its picture is the layer's source.
	const picture = { texture: "of the space" };
	const other = new Join({ ...sources, space: () => picture });
	const drawn = other.frame(reader.read(memory, at));
	assert.equal(drawn.items.length, 5);
	assert.equal(drawn.items[4].layer.source, picture);
	assert.deepEqual(drawn.items[4].layer.size, [1920, 1080]);
	assert.equal(other.left.spaces, 0);
});

test("an image in a box is cut to it, or stands whole in its middle", () => {
	const settings = (of) => ({ get: (name, rest) => of[name] ?? rest, has: (name) => name in of, all: () => of });
	const look = { x: 5, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] };
	const layer = { source: "image", name: "photo", width: 300, height: 300, blend: "normal", look, motion: [], settings: settings({ "box.shape": 1, "box.fit": "cover" }) };
	const read = { width: 640, height: 360, isSpace: false, background: null, items: [{ kind: "layer", layer }] };
	const image = { width: 600, height: 200 };
	const boxes = new Join({ layer: () => ({ image, slot: "photo", version: 3 }) });
	const one = () => boxes.frame(read).items[0].layer;
	let got = one();
	assert.deepEqual([...got.size], [300, 300]);
	assert.deepEqual([got.source.image, got.source.slot, got.source.version], [image, "photo", 3]);
	assert.deepEqual(got.source.crop.map((v) => Number(v.toFixed(6))), [0.333333, 0, 0.333333, 1]);
	image.height = 1200;
	assert.deepEqual(one().source.crop, [0, 0.25, 1, 0.5]);
	image.height = 200;
	layer.settings = settings({ "box.shape": 1, "box.fit": "contain" });
	got = one();
	assert.deepEqual([...got.size], [300, 300]);
	const inside = got.source.frame;
	assert.deepEqual([inside.width, inside.height, inside.background, inside.items.length], [300, 300, null, 1]);
	assert.deepEqual([...inside.items[0].layer.size], [300, 100]);
	assert.equal(inside.items[0].layer.source.image, image);
	assert.equal(got.looks[0].x, 5);
	assert.equal(inside.items[0].layer.looks[0].x, 0);
	const before = boxes.made;
	assert.equal(one().source.frame, inside);
	assert.equal(boxes.made, before);
	// Without a box it is as before.
	layer.settings = settings({});
	assert.equal(one().source.crop, undefined);
});

test("a cutout is asked for with the picture of its layer, and stands with the effect", () => {
	const settings = { get: (name, rest) => ({ mask: "kept", time: 1.5 })[name] ?? rest, has: () => true, all: () => ({}) };
	const look = { x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [{ kind: "cutout", settings, seconds: 0 }], masks: [] };
	const layer = { source: "video", name: "film", width: 300, height: 300, blend: "normal", look, motion: [{ ...look, effects: [{ kind: "cutout", settings, seconds: 0 }] }], settings };
	const read = { width: 640, height: 360, isSpace: false, background: null, items: [{ kind: "layer", layer }] };
	const [now, kept, mask] = [{ image: "now" }, { image: "kept" }, { image: "mask" }];
	let answer = { source: kept, mask };
	const heard = [];
	const cut = new Join({ layer: () => now, cutout: (...given) => (heard.push(given), answer) });
	let got = cut.frame(read).items[0].layer;
	assert.deepEqual(heard, [[layer, settings, now]]);
	assert.equal(got.source, kept);
	assert.deepEqual(got.looks.map((one) => one.effects[0].source), [mask, mask]);
	answer = { source: now, mask: null };
	got = cut.frame(read).items[0].layer;
	assert.deepEqual([got.source, got.looks[0].effects[0].source], [now, null]);
	answer = null;
	assert.equal(cut.frame(read).items.length, 0);
	assert.equal(cut.left.sources, 1);
});

test("a compound clip whose mask waits for its font has no picture, and what is in it is asked for meanwhile", () => {
	const settings = { get: (name, rest) => rest, has: () => false, all: () => ({}) };
	const look = { x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [{ kind: "text", mode: "add", settings }] };
	const size = { width: 640, height: 360, background: null };
	const inner = { source: "image", name: "photo", width: 300, height: 300, blend: "normal", look: { ...look, masks: [] }, motion: [], settings };
	for (const isSpace of [false, true]) {
		const layer = { source: "scene", name: "box", ...size, blend: "normal", look, motion: [], settings, frame: { ...size, isSpace, items: [{ kind: "layer", layer: inner }] } };
		const heard = [];
		let isHere = false;
		const join = new Join({ layer: () => (heard.push("inside"), { image: "photo" }), space: () => (heard.push("inside"), { texture: "space" }), hasLetters: (read) => (heard.push(read.name), isHere) });
		const read = { ...size, isSpace: false, items: [{ kind: "layer", layer }] };
		assert.equal(join.frame(read).items.length, 0);
		assert.deepEqual([join.left.sources, heard], [1, ["inside", "box"]]);
		isHere = true;
		assert.equal(join.frame(read).items.length, 1);
		assert.equal(join.left.sources, 0);
	}
});

test("a source that is blurred already is drawn once where it stands still, and at every look where it moves", () => {
	const settings = { get: (name, rest) => rest, has: () => false, all: () => ({}) };
	const look = { x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] };
	const layer = { source: "model", name: "cube", width: 300, height: 300, blend: "normal", look, motion: [{ ...look, x: 1 }, { ...look, x: 2 }], settings };
	const read = { width: 640, height: 360, isSpace: false, background: null, items: [{ kind: "layer", layer }] };
	const looksWith = (blur) => new Join({ layer: () => ({ image: "cube", blur }) }).frame(read).items[0].layer.looks.map((one) => one.x);
	assert.deepEqual(looksWith(undefined), [0, 1, 2]);
	assert.deepEqual(looksWith([{ image: "blurred" }]), [0]);
	assert.deepEqual(looksWith([{ image: "first" }, { image: "second" }]), [0, 1, 2]);
});

test("a layer without a picture is left out, and counted", () => {
	const [memory, at] = inMemory(all[0].cells);
	const none = new Join({ layer: () => null, picture: () => null });
	const frame = none.frame(reader.read(memory, at));
	// The adjustment and the transition stay; the transition gets two see-through sides.
	assert.deepEqual(frame.items.map((item) => (item.layer ? "layer" : item.adjust ? "adjust" : "transition")), ["adjust", "transition"]);
	assert.deepEqual(frame.items[1].transition.from.source, { color: 0 });
	assert.equal(none.left.sources, 6);
	assert.deepEqual(frame.background.pictures, []);
});

test("settings read as fields, each as the reader answers it", () => {
	const [memory, at] = inMemory(all[0].cells);
	const frame = join.frame(reader.read(memory, at));
	const first = frame.items[0].layer.looks[0];
	assert.equal(first.effects[0].settings.intensity, 15);
	assert.equal(first.effects[1].settings.tint, "#ff800040");
	assert.equal(first.effects[1].settings.missing, undefined);
	assert.equal(first.masks[0].settings.inverted, true);
	assert.equal(first.masks[2].settings.content, "#fff");
	assert.equal("feather" in first.masks[0].settings, true);
	assert.equal("width" in first.masks[0].settings, false);
});

test("the same frame joined again is the same objects and makes nothing new", () => {
	const [memory, at] = inMemory(all[0].cells);
	const one = join.frame(reader.read(memory, at));
	const parts = [one, one.items[0], one.items[0].layer, one.items[0].layer.looks[0], one.items[0].layer.looks[0].effects[0], one.items[0].layer.looks[0].effects[0].settings, one.items[3].transition];
	const made = join.made;
	for (let i = 0; i < 3; i++) {
		const again = join.frame(reader.read(memory, at));
		assert.deepEqual([again, again.items[0], again.items[0].layer, again.items[0].layer.looks[0], again.items[0].layer.looks[0].effects[0], again.items[0].layer.looks[0].effects[0].settings, again.items[3].transition].map((part, k) => part === parts[k]), parts.map(() => true));
	}
	assert.equal(join.made, made);
});

test("a setting is looked up anew for the next frame", () => {
	const still = all.find((f) => f.name === "wipe-early");
	const [memory, at] = inMemory(all[0].cells);
	const before = join.frame(reader.read(memory, at)).items[3].transition;
	assert.deepEqual([before.kind, before.share, [...before.numbers]], ["wipe", 0.375, [0, 0.25, -1]]);
	new Float64Array(memory, at, still.cells.length).set(still.cells);
	const after = join.frame(reader.read(memory, at)).items[3].transition;
	assert.equal(after, before);
	assert.deepEqual([after.kind, after.share, [...after.numbers]], ["wipe", 0.1, [1, 0, 0.2]]);
});

test("a colour table an effect names is asked for", () => {
	const kept = FRAME.items[1].effect;
	FRAME.items[1].effect = { kind: "lut", settings: { mediaId: "film", strength: 50 }, seconds: null };
	const cells = frameCells();
	FRAME.items[1].effect = kept;
	cells[4] = cells[5] = 99;
	const told = [];
	const withTable = new Join({ ...sources, lut: (id) => told.push(id) });
	const [memory, at] = inMemory(cells);
	const frame = withTable.frame(reader.read(memory, at));
	assert.deepEqual(told, ["film"]);
	assert.equal(frame.items[1].adjust.settings.strength, 50);
});

console.log(`${passed} passed; sources asked for: ${[...new Set(asked)].join(", ")}`);
