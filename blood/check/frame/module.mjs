// Runs the frames and sounds of made-up projects through a built module, reads them with web/frame/read.js, and
// compares them with what the editor before this one drew and played:
//   node blood/check/frame/module.mjs FILE.wasm
//
// The projects and tables are the samples of `picture`. Its own tests compare the same without a module.
import assert from "node:assert/strict";
import fs from "node:fs";
import { Reader, Room } from "../../web/frame/read.js";

const file = process.argv[2];
if (!file) throw Error("Name the module: node check/frame/module.mjs core.wasm");
const module = new WebAssembly.Module(fs.readFileSync(file));
const needs = WebAssembly.Module.imports(module);
assert.equal(needs.length, 0, `the module asks for ${needs.map(({ name }) => name)}`);
const wasm = new WebAssembly.Instance(module, {}).exports;
wasm._initialize?.();

const encoder = new TextEncoder();
/** Hands a text to the module for one call. */
function handed(text, call) {
	const bytes = encoder.encode(text);
	const at = wasm.blood_alloc(Math.max(bytes.length, 1), 16) >>> 0;
	assert.ok(at, "the module has no memory left");
	new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
	const answer = call(at, bytes.length);
	wasm.blood_free(at, Math.max(bytes.length, 1));
	return answer;
}

/** The texts of a file of samples, by name. */
function samples(name) {
	const source = fs.readFileSync(
		new URL(`../../picture/samples/${name}_tests.blood`, import.meta.url),
		"utf8",
	);
	const found = source.matchAll(/pub const (\w+): str = r##"([\s\S]*?)"##/g);
	return Object.fromEntries(Array.from(found, ([, key, text]) => [key, text]));
}

function open(text, files) {
	const handle = handed(text, wasm.open_core);
	assert.ok(handle, "the module can't read the project");
	const understood = handed(JSON.stringify(files), (at, size) =>
		wasm.media_core(handle, at, size),
	);
	assert.equal(understood, 1);
	return handle;
}

const PICTURES = [
	{ id: "wide", width: 1920, height: 1080 },
	{ id: "small", width: 100, height: 50 },
	{ id: "a", width: 1000, height: 1000 },
	{ id: "b", width: 1000, height: 1000 },
];

/** A frame in the words of the table. `gone` are texts off the canvas, which the old editor left out. */
function written(frame, gone) {
	const { width, height } = frame;
	const layer = (l, opacity = l.look.opacity) => {
		const { look } = l;
		const words = ["L", l.clip];
		const place = (at) => [
			width / 2 + at.x,
			height / 2 + at.y,
			l.width * Math.abs(at.scaleX),
			l.height * Math.abs(at.scaleY),
			at.turn,
			at.scaleX < 0 ? 1 : 0,
			at.scaleY < 0 ? 1 : 0,
		];
		if (l.width === null) words.push("P", look.x, look.y, look.scaleX, look.scaleY, look.turn);
		else words.push("Q", ...place(look));
		words.push("o", opacity, l.blend, "fx", look.effects.length);
		for (const { kind, settings } of look.effects) {
			words.push(kind);
			if (kind === "blur") words.push(settings.number("intensity"));
		}
		words.push("m", look.masks.length);
		for (const { kind, mode, settings } of look.masks) {
			words.push(kind, mode);
			for (const key of ["feather", "centerX", "centerY", "width", "height", "rotation"])
				words.push(settings.number(key));
		}
		if (l.width === null) words.push("v", l.motion.length ? "some" : 0);
		else {
			words.push("v", l.motion.length);
			if (l.motion.length) {
				const last = place(l.motion.at(-1));
				const first = place(l.motion[0]);
				words.push(first[0], last[1], first[4]);
			}
		}
		if (l.frame) words.push("(", ...written(l.frame, gone), ")");
		return words;
	};
	return frame.items.flatMap((item) => {
		if (item.kind === "adjust") return ["A"];
		if (item.kind === "layer")
			return gone.includes(item.layer.clip) ? [] : layer(item.layer);
		const { from, to, share } = item;
		if (gone.includes(to.clip)) return layer(from, from.look.opacity * (1 - share));
		return ["T", item.transition, share, item.numbers.length, ...item.numbers, ...layer(from), ...layer(to)];
	});
}

/** How far two words are from each other, for their size. */
function distance(now, wanted) {
	if (String(now) === wanted) return 0;
	const [a, b] = [Number(now), Number(wanted)];
	if (Number.isNaN(a) || Number.isNaN(b)) return Number.POSITIVE_INFINITY;
	return Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));
}

let [frames, layers, worst] = [0, 0, 0];
const pictures = samples("pictures");
for (const part of [1, 2, 3, 4]) {
	const handle = open(pictures[`PROJECT_${part}`], PICTURES);
	const [room, reader] = [new Room(wasm), new Reader()];
	let frame = null;
	for (const line of pictures[`PICTURES_${part}`].split("\n")) {
		const [scene, time, table, gone] = line.split("\t");
		const isNew = handed(scene, (at, size) =>
			room.fill((to, cells) => wasm.frame_core(handle, at, size, Number(time), to, cells)),
		);
		assert.notEqual(isNew, null, `no scene ${scene}`);
		if (isNew) frame = reader.read(wasm.memory.buffer, room.at);
		const now = written(frame, (gone ?? "").split(" "));
		const wanted = table.split(/\s+/).filter(Boolean);
		const far = wanted.map((word, i) => distance(now[i], word));
		const i = far.findIndex((x) => !(x <= 0.0001));
		assert.ok(
			i < 0 && now.length === wanted.length,
			`${scene} at ${time}: ${now.slice(i, i + 4)}, not ${wanted.slice(i, i + 4)}`,
		);
		worst = Math.max(worst, ...far);
		frames += 1;
		layers += wanted.filter((word) => word === "L").length;
		// The same moment again is nothing new.
		const again = handed(scene, (at, size) =>
			room.fill((to, cells) => wasm.frame_core(handle, at, size, Number(time), to, cells)),
		);
		assert.equal(again, false);
	}
	const missing = handed("no such scene", (at, size) =>
		room.fill((to, cells) => wasm.frame_core(handle, at, size, 0, to, cells)),
	);
	assert.equal(missing, null);
	room.free();
	wasm.close_core(handle);
}
assert.ok(frames >= 240);
console.log(`${frames} frames with ${layers} layers are those of the old editor, at most ${worst} apart`);

let [sounds, gains] = [0, 0];
/** 3 ms, in ticks. */
const CUT = 360;
const heard = samples("sounds");
const handle = open(heard.SOUNDS_PROJECT, [
	{ id: "quiet", silent: true },
	{ id: "gone", silent: true },
]);
const [room, reader] = [new Room(wasm), new Reader()];
let all = null;
for (const line of heard.SOUNDS.split("\n")) {
	const [scene, from, length, ...table] = line.split("\t");
	const [start, end] = [Number(from), Number(from) + Number(length)];
	const isNew = handed(scene, (at, size) =>
		room.fill((to, cells) => wasm.sounds_core(handle, at, size, start, end, to, cells)),
	);
	if (isNew) all = reader.read(wasm.memory.buffer, room.at);
	for (const wanted of table) {
		const words = wanted.trim().split(/\s+/);
		const sound = all.sounds.find((s) => [...s.within, s.clip].join("/") === words[0]);
		const looks = words.slice(6);
		if (!sound) {
			assert.ok(looks.every((look) => look.endsWith("=0")), `${scene} at ${from}: no ${words[0]}`);
			continue;
		}
		const tracks = sound.buses.map((bus) => [...bus.within, `track:${bus.track}`].join("/")).join(",") || "-";
		assert.deepEqual([sound.start, sound.duration, tracks].map(String), [words[1], words[2], words[5]]);
		for (const look of looks) {
			const [at, gain] = look.split("=").map(Number);
			const time = sound.start + at;
			// The points are only for the stretch that was asked for.
			if (time < start || time > end) continue;
			const now = sound.points.gainAt(time);
			// Lines between points may be 0.0005 off, and the table is rounded.
			// Within 3 ms of a cut a sound comes and goes here, and there it stopped at once with a click.
			if (at < CUT || at > sound.duration - CUT) assert.ok(now < gain + 0.0005, `${words[0]} at ${time}: ${now}, more than ${gain}`);
			else assert.ok(Math.abs(now - gain) < 0.0005 + gain * 0.0001, `${words[0]} at ${time}: ${now}, not ${gain}`);
			gains += 1;
		}
		sounds += 1;
	}
}
assert.ok(sounds > 120 && gains > 300, `only ${sounds} sounds with ${gains} gains`);
wasm.close_core(handle);
console.log(`${sounds} sounds are those of the old editor, at ${gains} moments`);
