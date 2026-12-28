// Checks web/frame/read.js against the numbers that the tests of `reel` write:
//   node blood/check/frame/read.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { FORMAT, Points, Reader, Settings, hexOf, rgbaOf } from "../../web/frame/read.js";
import { cellsIn, FILE, FRAME, frameCells, SOUNDS, soundCells } from "./sample.mjs";

const source = fs.readFileSync(FILE, "utf8");

/** What the reader answers, as plain objects without what a kind doesn't have. */
function plain(value) {
	if (value instanceof Settings) return value.all();
	if (value instanceof Points)
		return Array.from({ length: value.count }, (_, i) => [value.time(i), value.gain(i), value.media(i)]);
	if (Array.isArray(value)) return value.map(plain);
	if (value === null || typeof value !== "object") return value;
	const out = Object.fromEntries(Object.entries(value).map(([key, one]) => [key, plain(one)]));
	if ("lettersNow" in out) delete out.lettersNow;
	if ("back" in out) {
		delete out.back;
		delete out.serial;
	}
	if ("pictures" in out) {
		if (out.kind !== "blur") return { kind: out.kind, css: out.css };
		return { kind: out.kind, intensity: out.intensity, pictures: out.pictures };
	}
	if (out.kind === "layer") return { kind: out.kind, layer: out.layer };
	if (out.kind === "adjust") return { kind: out.kind, clip: out.clip, effect: out.effect };
	if (out.kind === "transition") {
		const { kind, transition, share, numbers, from, to } = out;
		return { kind, transition, share, numbers, from, to };
	}
	return out;
}

let passed = 0;
function test(name, run) {
	run();
	passed += 1;
	console.log(`ok   ${name}`);
}

const frame = cellsIn(source, "FRAME");
const sounds = cellsIn(source, "SOUNDS");

test("the samples of `reel` are the ones described here", () => {
	assert.deepEqual(frame, frameCells());
	assert.deepEqual(sounds, soundCells());
});

test("a frame reads as it is described, field by field", () => {
	assert.deepEqual(plain(new Reader().read(frame.buffer)), FRAME);
});

test("so do sounds, and lines between their points are the sound", () => {
	const read = new Reader().read(sounds.buffer);
	assert.deepEqual(plain(read.sounds), SOUNDS);
	const { points } = read.sounds[0];
	assert.equal(points.gainAt(150000), 1);
	assert.equal(points.mediaAt(150000), 36000);
	assert.equal(points.mediaAt(0), 6000);
	assert.equal(points.mediaAt(200000), 66000);
});

test("one reader reads on, with the objects it has", () => {
	const reader = new Reader();
	const memory = new ArrayBuffer(65536);
	const at = 4096;
	const cells = new Float64Array(memory, at, frame.length);
	cells.set(frame);
	const first = reader.read(memory, at);
	const { layer } = first.items[0];
	const { items } = first;
	assert.equal(layer.look.x, -12.25);
	const texts = new Uint8Array(memory);
	const where = Buffer.from(memory).indexOf("beach");
	texts[where] = "p".charCodeAt(0);
	const xOfFirstLook = cells[6 + 2 * 3];
	cells[xOfFirstLook] = 7;
	assert.equal(reader.read(memory, at), first);
	assert.equal(first.items, items);
	assert.equal(first.items[0].layer, layer);
	assert.equal(layer.look.x, 7);
	assert.equal(layer.name, "beach", "texts are kept while their number stays");
	cells[5] += 1;
	reader.read(memory, at);
	assert.equal(layer.name, "peach");
	// The memory of a module that grew is another one.
	const grown = memory.slice(0);
	assert.equal(reader.read(grown, at).items[0].layer.look.x, 7);
	// And fewer things leave nothing of the ones before.
	new Float64Array(grown, at, sounds.length).set(sounds);
	assert.equal(reader.read(grown, at).sounds.length, 2);
});

test("settings answer by name, or what one asks for instead", () => {
	const { settings } = new Reader().read(frame.buffer).items[2].layer;
	assert.equal(settings.number("fontSize"), 15);
	assert.equal(settings.number("content", 3), 3);
	assert.equal(settings.number("missing", 3), 3);
	assert.equal(settings.color("color"), 0xffffffff);
	assert.equal(settings.get("missing"), undefined);
	assert.equal(settings.has("bold"), true);
	assert.equal(settings.get("bold"), false);
});

test("colours", () => {
	assert.equal(hexOf(0x00336699), "#00336699");
	assert.deepEqual(rgbaOf(0xff800040, []), [1, 128 / 255, 0, 64 / 255]);
	const [red, , , alpha] = rgbaOf(0xff800040, [], true);
	assert.ok(Math.abs(red - alpha) < 1e-12);
});

test("another format is refused, and so is anything else", () => {
	const other = frame.slice();
	other[1] = FORMAT + 1;
	assert.throws(
		() => new Reader().read(other.buffer),
		/have format 2 and this reader knows format 1/,
	);
	assert.throws(() => new Reader().read(new ArrayBuffer(800)), /not a frame/);
	assert.throws(() => new Reader().read(new ArrayBuffer(8)), /not a frame/);
});

console.log(`${passed} checks of the reader passed`);
