// What is left of the shake when a clip is kept steady, and what it costs in size: made-up films whose ways are known are
// measured as `measureShake` does it, the module takes the answer (`place.stabilize`), and what it then says to the
// drawer for each picture is laid on the true way. Without a browser.
//
//   CORE_WASM=<core/wasm> REEL_WASM=<reel/core> node steady-run.mjs [a part of a film's name]

import { readFileSync } from "node:fs";
import { Reader, Room } from "../../web/frame/read.js";
import { startModule } from "../../web/host/tests/setup.mjs";
import { shakeOf } from "../../web/measure/measure.js";
import { Shake } from "../../web/measure/shake.js";
import { shrunk, smallSize } from "../../web/measure/small.js";
import { project, T, video } from "../sources/projects.mjs";
import { FPS, frameOf, H, steadied, W } from "./films.mjs";
import { n } from "./judge.mjs";
import { LIMITS } from "./limits.mjs";

const only = process.argv[2] ?? "";
let failed = 0;
const check = (isRight, text) => {
	if (!isRight) failed++;
	console.log(`${isRight ? "ok     " : "FAILS  "}${text}`);
};
const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];

/** The effect `steady` of each picture, after the clip was told to be kept steady with these rows. */
function asked(count, shake, strength) {
	const seconds = count / FPS;
	const module = startModule();
	const ask = (line, body = "") => {
		const answer = decoder.decode(module.call(encoder.encode(`${JSON.stringify({ v: 1, ...line })}\n${body}`)));
		const cut = answer.indexOf("\n");
		return [JSON.parse(cut < 0 ? answer : answer.slice(0, cut)), cut < 0 ? "" : answer.slice(cut + 1)];
	};
	const [opened] = ask({ do: "open", as: "writer", writer: "tab" }, project({ seconds, words: "", main: [video("take", 0, seconds, 0, { sourceDuration: seconds * T })] }));
	if (!opened.ok) throw Error(`the project does not open: ${JSON.stringify(opened)}`);
	// Whoever hosts the module says how large the files are, with each message.
	const sizes = { "steady.mp4": [W, H] };
	const [first] = ask({ do: "place.stabilize", clip: "take", strength, sizes });
	const said = first.got ?? first;
	if (!said.needs?.includes("shake")) throw Error(`it does not ask for the shake: ${JSON.stringify(first).slice(0, 500)}`);
	const [done] = ask({ ...said.send, sizes, shake });
	if (!done.ok) throw Error(`it does not take the shake: ${JSON.stringify(done).slice(0, 500)}`);
	const [, text] = ask({ do: "save" });

	const wasm = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.env.REEL_WASM)), {}).exports;
	wasm._initialize?.();
	const handed = (text, call) => {
		const bytes = encoder.encode(text);
		const at = wasm.blood_alloc(bytes.length, 16) >>> 0;
		new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
		return call(at, bytes.length);
	};
	const handle = handed(text, wasm.open_core);
	handed(JSON.stringify([{ id: "steady.mp4", width: W, height: H, silent: true }]), (at, size) => wasm.media_core(handle, at, size));
	const [room, reader] = [new Room(wasm), new Reader()];
	const out = [];
	const began = performance.now();
	for (let i = 0; i < count; i++) {
		handed("s1", (at, size) => room.fill((to, cells) => wasm.frame_core(handle, at, size, Math.round(((i + 0.5) / FPS) * T), to, cells)));
		const { layer } = reader.read(wasm.memory.buffer, room.at).items[0];
		const settings = layer.look.effects.find((effect) => effect.kind === "steady")?.settings;
		out.push(["x", "y", "turn", "scale"].map((name) => settings?.get(name, name === "scale" ? 1 : 0) ?? (name === "scale" ? 1 : 0)));
	}
	return { moves: out, ms: (performance.now() - began) / count, letters: text.length };
}

/** What each of eleven pictures weighs for the one in their middle: as a mean, and for the parabola that fits them best. */
const MEAN = Array(11).fill(1 / 11);
const PARABOLA = [-36, 9, 44, 69, 84, 89, 84, 69, 44, 9, -36].map((x) => x / 429);
const spots = [-250, 0, 250].flatMap((u) => [-140, 0, 140].map((v) => [u, v]));
const laid = ({ x, y, turn, size }, [u, v]) => {
	const [c, s] = [Math.cos((turn * Math.PI) / 180) * size, Math.sin((turn * Math.PI) / 180) * size];
	return [x + c * u - s * v, y + s * u + c * v];
};
/**
 * How far nine places of the world jump in the picture, beside the way that was wanted: each from the middle of the
 * pictures within a sixth of a second. The mean of the squares, and the most. The `middle` is their
 * mean, or where a parabola through them has it.
 */
function shakeOfPlaces(count, place, wanted, middle = MEAN) {
	const near = 5;
	let [sum, most, many] = [0, 0, 0];
	for (const spot of spots) {
		const off = Array.from({ length: count }, (_, i) => {
			const [a, b] = [place(i, spot), wanted(i, spot)];
			return [a[0] - b[0], a[1] - b[1]];
		});
		for (let i = near; i < count - near; i++) {
			const mean = [0, 1].map((k) => off.slice(i - near, i + near + 1).reduce((all, one, j) => all + one[k] * middle[j], 0));
			const far = Math.hypot(off[i][0] - mean[0], off[i][1] - mean[1]);
			sum += far * far;
			most = Math.max(most, far);
			many++;
		}
	}
	return [Math.sqrt(sum / many), most];
}

for (const [name, film] of Object.entries(steadied)) {
	if (!name.includes(only)) continue;
	const { count } = film;
	const shake = new Shake();
	const steps = Array.from({ length: count }, (_, i) => {
		const whole = frameOf(film, i);
		const [width, height] = smallSize(W, H, 480);
		const picture = { width, height, data: shrunk(whole.data, { stride: W, across: W, down: H }, width, height) };
		const { x, y, ...rest } = shake.next(picture);
		return { time: i / FPS, x: x / width, y: y / height, ...rest };
	});
	const before = shakeOfPlaces(count, (i, spot) => laid(film.at(i), spot), (i, spot) => laid(film.wanted(i), spot), film.turns ? PARABOLA : MEAN);
	for (const strength of ["light", "medium", "strong"]) {
		try {
			const { moves, ms, letters } = asked(count, shakeOf({ steps }), strength);
			const zoom = Math.max(...moves.map((one) => one[3]));
			const now = (i) => ({ x: moves[i][0] * W, y: moves[i][1] * H, turn: moves[i][2], size: moves[i][3] });
			const seen = (i, spot) => laid(now(i), laid(film.at(i), spot));
			const meantWay = (i, spot) => laid(film.wanted(i), spot).map((far) => far * zoom);
			// A steadied swing gets faster and slower more gently: that is another way, not a shake, and a parabola follows it.
			const all = shakeOfPlaces(count, seen, meantWay);
			const left = film.turns ? shakeOfPlaces(count, seen, meantWay, PARABOLA) : all;
			// How far past the picture a corner of the frame looks, in points.
			let past = -Infinity;
			for (let i = 0; i < count; i++) {
				const { x, y, turn, size } = now(i);
				for (const [u, v] of [[-W / 2, -H / 2], [W / 2, -H / 2], [-W / 2, H / 2], [W / 2, H / 2]]) {
					const [a, b] = laid({ x: 0, y: 0, turn: -turn, size: 1 / size }, [u - x, v - y]);
					past = Math.max(past, Math.abs(a) - W / 2, Math.abs(b) - H / 2);
				}
			}
			const way = (place) => place(count - 6, [0, 0])[0] - place(5, [0, 0])[0];
			const [went, meant] = [way(seen) / zoom, way((i, spot) => laid(film.wanted(i), spot))];
			const result = { before: before[0], all: all[0], left: left[0], most: left[1], zoom, past, went, meant };
			check(LIMITS.steady(result, name, strength), `${name}, ${strength}: ${n(before[0])} points of shake (${n(before[1])} at most) become ${n(left[0])} (${n(left[1])})${film.turns ? `, and ${n(all[0])} (${n(all[1])}) with the other way it takes` : ""}; ${n(100 * (zoom - 1), 1)} % larger; ${past > 0.05 ? `an edge shows by ${n(past, 1)} points` : "no edge shows"}; the way goes ${n(went, 0)} of ${n(meant, 0)} points; ${n(ms, 2)} ms a frame, ${letters} letters`);
		} catch (e) {
			check(false, `${name}, ${strength}: ${e.message}`);
		}
	}
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
