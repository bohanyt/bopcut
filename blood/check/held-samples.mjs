// Temporary: what the held camera of main does, as numbers.
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const m = await import(pathToFileURL(process.argv[2]).href);
const { applyHeld, HELD_MOVES, heldAt, heldCurve, heldFrom, heldSeconds, heldText, lensOf, readHeld } = m;
const four = (x) => [x.turn, x.up, x.roll, x.near];
const set = (move, more) => ({ move, strength: 1, smooth: 0, start: 0, on: "clip", ...more });
const out = { moves: [...HELD_MOVES], exports: Object.keys(m) };
for (const move of HELD_MOVES) {
	out[move] = Array.from({ length: 12800 }, (_, i) => four(heldAt(set(move), i / 64)));
	for (const smooth of [0.1, 0.5, 1]) out[`${move} ${smooth}`] = Array.from({ length: 1600 }, (_, i) => four(heldAt(set(move, { smooth }), i / 64)));
}
out.jolt_near = Array.from({ length: 2048 }, (_, i) => four(heldAt(set("jolt"), (i - 512) / 512)));
out.jolt_at_2 = Array.from({ length: 256 }, (_, i) => four(heldAt(set("jolt", { start: 2 }), i / 64)));
out.walk_at_2 = Array.from({ length: 64 }, (_, i) => four(heldAt(set("walk", { start: 2 }), i / 64)));
out.walk_before = Array.from({ length: 64 }, (_, i) => four(heldAt(set("walk"), -i / 64)));
const one = heldFrom(20, Array.from({ length: 40 }, (_, i) => ({ turn: i === 20 ? 1 : 0, up: i === 0 ? 1 : 0, roll: i === 39 ? 1 : 0, near: i === 20 ? 0.1 : 0 })));
for (const smooth of [0, 0.1, 0.25, 0.5, 0.75, 1]) out[`one ${smooth}`] = Array.from({ length: 800 }, (_, i) => four(heldAt(set(one, { smooth }), i / 400)));
const texts = [[0, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 0.1], [-1, -2, -3, -0.2], [100, 100, 100, 5], [-100, -100, -100, -5], [0.0004, 0.0006, 0.001, 0.00005]];
out.texts = texts.map(([turn, up, roll, near]) => { const c = heldFrom(20, [{ turn, up, roll, near }, { turn, up, roll, near }]); return [[turn, up, roll, near], heldText(c), [...c.values], four(heldAt(set(c), 0))]; });
const moments = (n, rate) => { const c = heldFrom(rate, Array.from({ length: n }, () => ({ turn: 1, up: 0, roll: 0, near: 0 }))); let back = null; try { back = heldCurve(heldText(c)); } catch (e) { return String(e); } return back && [back.rate, back.values.length, heldSeconds(back)]; };
out.limits = [[1, 20], [2, 20], [3, 20], [400, 20], [401, 20], [600, 20], [1200, 20], [1201, 20], [40, 1], [40, 0.5], [40, 24], [40, 60], [40, 61], [40, 100], [40, 120], [40, 1000], [40, 12.5]].map(([n, r]) => [n, r, moments(n, r)]);
out.lens = [[1920, 1080], [1080, 1920], [1080, 1080], [640, 360]].map(([w, h]) => [w, h, lensOf(w, h)]);
const plain = { position: { x: 100, y: -40 }, scaleX: 1.2, scaleY: -0.8, rotate: 5 };
out.applied = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 2, 0], [0, 0, 0, 0.1], [3, 2, 5, -0.1]].map(([turn, up, roll, near]) => applyHeld({ transform: plain, settings: set(heldFrom(20, [{ turn, up, roll, near }, { turn, up, roll, near }])), seconds: 0, canvas: { width: 1080, height: 1920 } }));
const read = (params, on) => { const r = readHeld(params, on); return r && { ...r, move: typeof r.move === "string" ? r.move : "curve" }; };
const text = heldText(one);
out.read = [{ "held.like": "walk" }, { "held.like": "walk", "held.strength": "2" }, { "held.like": "walk", "held.smooth": 3 }, { "held.like": "walk", "held.start": -4 }, { "held.like": "video", "held.curve": text }, { "held.like": "video", "held.curve": `${text}:1:a:b` }, { "held.like": "video", "held.curve": `${text}:x:a` }, { "held.like": "video", "held.curve": `${text}:1` }, { "held.like": "jolt", "held.strength": -1 }].map((p) => [p["held.curve"] ? "curve" : p, read(p) ?? null]);
writeFileSync(process.argv[3], JSON.stringify(out));
