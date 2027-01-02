// The timeline draws a row of clips again only when something of it is another (`row_stamp` in editor/tracks.blood). Here
// random hands work in the built module, without a browser, and after each thing they do the frame has to be the one that a
// window draws which has nothing left of the frame before: another size makes it forget, and then it has its size again.
//   node check/rows.mjs [web/editor.wasm] [SEED:COUNT]
import fs from "node:fs";
import { EV } from "../web/ui/abi.js";
import { openWindow } from "../web/ui/window.js";
import { longFiles, longFilm } from "./lib/long-film.mjs";

const module = new WebAssembly.Module(fs.readFileSync(process.argv[2] ?? new URL("../web/editor.wasm", import.meta.url)));
const [from, count] = (process.argv[3] ?? "1:14").split(":").map(Number);
const ACTIONS = 40;
const [WIDE, HIGH] = [1100, 1500];
const S = 120_000;
const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];

/** Numbers from 0 to 1, the same for the same seed. */
function random(seed) {
	let x = (seed * 2654435761) >>> 0 || 1;
	const next = () => {
		x ^= x << 13;
		x >>>= 0;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		return x / 2 ** 32;
	};
	for (let i = 0; i < 9; i++) next();
	return next;
}

/** The module with a window, as web/bridge.js has it. */
async function open() {
	const window = await openWindow(module, WIDE, HIGH, true);
	const { exports, handle } = window;
	let now = 1000;
	const put = (text, call) => {
		const bytes = encoder.encode(text);
		const at = exports.blood_alloc(bytes.length, 16) >>> 0;
		new Uint8Array(exports.memory.buffer, at, bytes.length).set(bytes);
		const answer = call(at, bytes.length);
		exports.blood_free(at, bytes.length);
		return answer;
	};
	const step = (kind = 0, x = 0, y = 0, mods = 0) => window.step((now += 16), kind, mods, Math.round(x * 16), Math.round(y * 16));
	const drawn = () => {
		const { controls, runs, quads, strokes, images, tris, icons } = step();
		return [controls.map(({ name, rect }) => `${name} ${[...rect]}`).join("\n"), JSON.stringify(runs), ...[quads, strokes, images, tris, icons].map((bytes) => Buffer.from(bytes).toString("base64"))];
	};
	return {
		step,
		drawn,
		/** The same from nothing. */
		anew() {
			step(EV.resize, WIDE + 1, HIGH);
			step();
			step(EV.resize, WIDE, HIGH);
			return drawn();
		},
		tell: (news) => put(JSON.stringify(news), (at, length) => exports.tell_surface(handle, at, length)),
		call: (head, body = "") => put(`${JSON.stringify({ v: 1, ...head })}\n${body}`, (at, length) => exports.call_surface(handle, at, length)),
	};
}

/** A film with tracks that are hidden or locked, clips that overlap, groups, and sounds of their own. */
function film(chance) {
	const project = longFilm(40);
	const { overlay, main, audio } = project.scenes[0].tracks;
	project.settings.ripplesMain = chance() < 0.5;
	for (const track of [...overlay, main, ...audio]) {
		for (const state of ["locked", "hidden", "muted"]) if (chance() < 0.06) track[state] = true;
		for (const clip of track.elements) {
			if (chance() < 0.04) clip.hidden = true;
			if (chance() < 0.04) clip.groupId = chance() < 0.5 ? "one" : "two";
			if (chance() < 0.05) clip.startTime += S;
			// A compound clip without a name shows that of its scene.
			if (clip.type === "compound" && chance() < 0.5) clip.name = "";
		}
	}
	const face = { ...structuredClone(main.elements[2]), id: "face", params: { "half.of": main.elements[2].id } };
	overlay.unshift({ id: "faces", name: "Faces", type: "video", elements: [face] });
	return JSON.stringify(project);
}
const filesOf = (files) => files.map((file, i) => ({ id: file.id, name: file.name, len: file.seconds * S, first: file.what === "video" ? 1 + i * 4000 : 0, count: file.what === "video" ? 3600 : 0, sound: file.what === "sound" || file.id === "m2" }));

let done = 0;
for (let seed = from; seed < from + count; seed++) {
	const chance = random(seed);
	const pick = (list) => list[Math.floor(chance() * list.length)];
	const at = await open();
	const did = [];
	const press = (part, key) => at.tell({ kind: "press", part, key });
	const settings = (style, lang, shade) => at.tell({ kind: "settings", text: JSON.stringify({ style, lang, shade, upper: 0, bin: 0, settings: 0, given: [], taken: [] }) });
	/** Somebody else, or an AI, changes the project. */
	const elsewhere = (...edits) => at.call({ do: "run", label: "Change", mode: "forced" }, JSON.stringify(edits));
	const inside = (edit) => elsewhere({ scene: `in${chance() < 0.5 ? 0 : 1}`, ...edit });
	const reopen = () => {
		at.call({ do: "open", as: "alone" }, film(chance));
		at.tell({ kind: "media", list: filesOf(longFiles(40)) });
	};
	/** A clip that is in view, and a point in it. */
	const aim = () => {
		const clips = at.step().controls.filter(({ name, rect }) => /, \d+:[\d.]+ /.test(name) && rect[0] > 170 && rect[0] < WIDE - 20);
		if (!clips.length) return null;
		const [x, y, w, h] = pick(clips).rect;
		return { x, w, y: y + Math.min(h / 2, 16), in: Math.min(x + w * (0.2 + 0.6 * chance()), WIDE - 15) };
	};
	const drag = (x, y, dx, dy) => {
		at.step(EV.move, x, y);
		at.step(EV.down, x, y);
		for (let i = 1; i <= 3; i++) at.step(EV.move, x + (dx * i) / 3, y + (dy * i) / 3);
		same("drag");
		at.step(EV.up, x + dx, y + dy);
	};
	function same(what) {
		did.push(what);
		const kept = at.drawn();
		// While something is held another size would be another place.
		if (what === "drag") return;
		const anew = at.anew();
		const wrong = kept.findIndex((part, i) => part !== anew[i]);
		if (wrong < 0) return;
		const [a, b] = [kept[wrong], anew[wrong]];
		let i = 0;
		while (a[i] === b[i]) i++;
		console.log(`Seed ${seed}: after ${did.slice(-5).join(", ")} the timeline shows what was there before.\n  shown  ${a.slice(Math.max(0, i - 80), i + 160)}\n  right  ${b.slice(Math.max(0, i - 80), i + 160)}`);
		process.exit(1);
	}
	const hands = {
		press: (clip) => clip && (at.step(EV.move, clip.in, clip.y), at.step(EV.down, clip.in, clip.y, chance() < 0.3 ? 2 : 0), at.step(EV.up, clip.in, clip.y)),
		move: (clip) => clip && drag(clip.in, clip.y, (chance() - 0.5) * 300, chance() < 0.5 ? 0 : (chance() - 0.5) * 500),
		trim: (clip) => clip && drag(Math.min(clip.x + clip.w - 3, WIDE - 14), clip.y, (chance() - 0.5) * 200, 0),
		hover: (clip) => clip && at.step(EV.move, clip.in, clip.y),
		split() {
			at.tell({ kind: "go", scene: "s", at: Math.round(chance() * 1500) * 4000 });
			press("bar", "split");
		},
		delete: () => press("bar", "delete"),
		undo: () => press("bar", "undo"),
		redo: () => press("bar", "redo"),
		zoom: () => at.tell({ kind: "zoom", steps: chance() < 0.5 ? 4 : -4, x: 500 }),
		scroll: () => at.step(EV.scroll, (chance() - 0.5) * 400, (chance() - 0.5) * 200),
		play() {
			press("bar", "play");
			at.tell({ kind: "playedTo", at: S });
			at.tell({ kind: "pause" });
		},
		style: () => settings(pick(["plain", "capcut", "premiere"]), pick(["en", "id"]), pick(["light", "dark", "system"])),
		outside: () => at.tell({ kind: "outside", light: chance() < 0.5 }),
		hands: () => at.tell({ kind: "hands", fingers: chance() < 0.5, phone: false, sideways: false, typing: false }),
		all: () => press("bar", "select-all"),
		/** One of the small buttons before the tracks. */
		state() {
			const buttons = at.step().controls.filter(({ name, rect }) => rect[0] < 170 && /^(Mute|Unmute|Hide|Show|Lock|Unlock|Bisukan|Bunyikan|Sembunyikan|Tampilkan|Kunci|Buka kunci) /.test(name));
			if (!buttons.length) return;
			const [x, y, w, h] = pick(buttons).rect;
			at.step(EV.move, x + w / 2, y + h / 2);
			at.step(EV.down, x + w / 2, y + h / 2);
			at.step(EV.up, x + w / 2, y + h / 2);
		},
		/** What is in a compound clip, and what its scene is called. */
		inside() {
			const k = chance() < 0.5 ? 0 : 1;
			const hidden = chance() < 0.5;
			elsewhere(...["a", "b"].map((part) => ({ do: "setClip", scene: `in${k}`, id: `in${k}${part}`, set: "hidden", to: hidden })));
		},
		rename: () => inside({ do: "setScene", set: "name", to: `Card ${did.length}` }),
		/** The card that finds the shots of a clip marks them on it. */
		shots() {
			const k = Math.floor(chance() * 6);
			const marks = Math.floor(chance() * 4);
			at.tell({ kind: "shots", clip: `c${k}`, at: Array.from({ length: marks }, (_, i) => (k * 18 + 3 + 4 * i) * S), off: Array.from({ length: marks }, () => chance() < 0.3) });
		},
		files: () => at.tell({ kind: "media", list: [{ id: pick(["m1", "m3", "s1"]), name: `file ${did.length}`, len: 99 * S, first: 90_000 + 100 * did.length, count: chance() < 0.5 ? 99 : 0, sound: chance() < 0.5 }] }),
		gone: () => at.tell({ kind: "known", field: "media", json: JSON.stringify([{ id: pick(["m2", "v3"]), name: "x", kind: "video", missing: chance() < 0.7 }]) }),
		widths() {
			const run = pick(at.step().runs.filter(({ text }) => text));
			if (run) at.tell({ kind: "widths", face: run.face, size: run.size, texts: [run.text], widths: [run.size * run.text.length * chance()] });
		},
		pictures: () => at.tell({ kind: "draws", on: chance() < 0.5 }),
		open: reopen,
	};
	// What people do most, more often.
	const names = [...Object.keys(hands), "press", "press", "move", "move", "trim", "trim", "undo", "zoom", "scroll"];
	settings("plain", "en");
	reopen();
	same("open");
	for (let i = 0; i < ACTIONS; i++) {
		const name = pick(names);
		hands[name](["press", "move", "trim", "hover"].includes(name) ? aim() : null);
		same(name);
		done++;
	}
}
console.log(`the timeline after ${done} random actions: each frame as one from nothing`);
