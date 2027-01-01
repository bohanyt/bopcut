// Shapes on a thing in a clip, from the message an agent sends to the picture: the messages go through the module of the
// project, as in the editor, and the preview, a still and an exported film are looked at. The recording has a green
// button at a known place and zooms in, so that each shape can be measured against what it is for.
//
//   SCRATCH=<a folder outside the repository, with core.wasm of `reel` and project.wasm of `core`> node shapes-run.mjs

import fs from "node:fs";
import path from "node:path";
import { encode } from "../gpu/png.mjs";
import { Host } from "../../web/host/host.js";
import { compile, Module } from "../../web/host/module.js";
import { open, scratch, serve, tally } from "./lib.mjs";
import { place, T } from "./projects.mjs";

const t = tally();
const SCREEN = { id: "screen.png", width: 960, height: 540 };
/** The button, as shares of the picture: what an agent sends as "area". */
const AREA = [0.6, 0.1, 0.2, 0.08];
const INK = { button: [0, 170, 0], line: [255, 0, 255], arrow: [0, 255, 255], drawn: [0, 0, 255] };

/** A window with a bar, a few lines of text and the button. */
function screen() {
	const { width, height } = SCREEN;
	const data = new Uint8ClampedArray(width * height * 4);
	const fill = ([left, top, wide, high], [r, g, b]) => {
		for (let y = Math.round(top * height); y < Math.round((top + high) * height); y++)
			for (let x = Math.round(left * width); x < Math.round((left + wide) * width); x++) data.set([r, g, b, 255], (y * width + x) * 4);
	};
	fill([0, 0, 1, 1], [232, 234, 240]);
	fill([0, 0, 1, 0.05], [60, 64, 80]);
	for (let i = 0; i < 9; i++) fill([0.05, 0.12 + i * 0.09, 0.3 + (i % 3) * 0.07, 0.035], [170, 174, 186]);
	fill([0.6, 0.3, 0.34, 0.6], [205, 208, 218]);
	fill(AREA, INK.button);
	return encode({ width, height, data });
}

const keys = (list) => ({ keys: list.map(([seconds, value], i) => ({ id: `k${i}`, time: seconds * T, value, segmentToNext: "linear", tangentMode: "flat" })) });
const film = ({ width, height, params = {}, animations = {} }) =>
	JSON.stringify({
		version: 31,
		currentSceneId: "s1",
		metadata: { id: "p1", name: "made up", duration: 3 * T, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width, height }, background: { type: "color", color: "#000000" } },
		scenes: [
			{
				id: "s1",
				name: "Main scene",
				isMain: true,
				bookmarks: [],
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-01-01T00:00:00.000Z",
				tracks: {
					overlay: [],
					main: { id: "t1", name: "Main Track", type: "video", muted: false, hidden: false, elements: [{ type: "image", id: "take", name: "take", mediaId: SCREEN.id, startTime: 0, duration: 3 * T, trimStart: 0, trimEnd: 0, hidden: false, params: { ...place, ...params }, animations }] },
					audio: [],
				},
			},
		],
	});

const compiled = await compile(fs.readFileSync(path.join(scratch, "project.wasm")));
/** The project after these messages, as text. */
function after(text, messages) {
	const host = new Host(compiled, { start: () => Module.start(compiled, {}) });
	const opened = host.open(text, { as: "writer", writer: "agent" });
	if (!opened.ok) throw new Error(`the project does not open: ${opened.why}`);
	for (const { do: name, ...fields } of messages) {
		const got = host.message(name, { ...fields, files: [SCREEN] });
		if (!got.ok) throw new Error(`${name} ${JSON.stringify(fields)}: ${got.why}`);
		console.log(`  ${name} ${JSON.stringify(fields)} -> ${JSON.stringify(got.got)}`);
	}
	const { text: saved } = host.save();
	return typeof saved === "string" ? saved : new TextDecoder().decode(saved);
}

fs.mkdirSync(path.join(scratch, "media"), { recursive: true });
fs.mkdirSync(path.join(scratch, "sources", "shapes"), { recursive: true });
fs.writeFileSync(path.join(scratch, "media", SCREEN.id), screen());

const { server } = await serve();
const { chrome, tab, said } = await open("show.html", { gpu: true });
const looked = async (name, text, times, exported) => {
	await tab.reload();
	await tab.waitForFunction(() => window.check?.ready, null, { timeout: 120000 });
	const out = await tab.evaluate(async (ask) => (await window.check.open({ text: ask.text, files: ask.files, own: true }), window.check.spots(ask)), { text, files: [SCREEN], name, times, colours: INK, exported });
	for (const file of fs.readdirSync(path.join(scratch, "out"))) if (file.startsWith(`${name}-`)) fs.copyFileSync(path.join(scratch, "out", file), path.join(scratch, "sources", "shapes", file));
	return out;
};
const middle = ([left, , right]) => (left + right) / 2;
const same = (a, b, by) => (a === null || b === null ? a === b : a.every((x, i) => Math.abs(x - b[i]) <= by));
/** Whether every picture of the preview, and of the film, has the things where the still has them. */
const agree = (out, by) => out.stills.every((one, i) => Object.keys(INK).every((key) => same(one[key], out.canvas[i]?.[key] ?? null, 1) && (!out.film.length || same(one[key], out.film[i]?.[key] ?? null, by))));

try {
	const line = { color: "#ff00ff", line: 6 };
	{
		// A tall film of a wide recording that zooms in on the button.
		const text = film({ width: 540, height: 960, animations: { "transform.scaleX": keys([[0.5, 1], [1.5, 3]]), "transform.scaleY": keys([[0.5, 1], [1.5, 3]]), "transform.positionX": keys([[0.5, 0], [1.5, -300]]) } });
		const made = after(text, [
			{ do: "shapes.add", kind: "box", on: "take", area: AREA, ...line },
			{ do: "shapes.add", kind: "arrow", on: "take", area: AREA, color: "#00ffff", line: 6 },
			{ do: "shapes.emoji", emoji: "fire", on: "take", point: [0.2, 0.7], width: 0.15 },
		]);
		const out = await looked("zoom", made, [0.2, 1, 2.5], true);
		const off = out.stills.map(({ button, line: box }) => (button && box ? button.map((x, i) => Math.round((i < 2 ? x - box[i] : box[i] - x) * 10) / 10) : null));
		t.check(off.every((one) => one?.every((x) => Math.abs(x - 6) <= 1.6)), "a box lies right around the button before, in and after a zoom, and its line stays as thick", JSON.stringify(off));
		const tips = out.stills.map(({ button, arrow }) => (button && arrow ? [arrow[1] - button[3], middle(arrow) - middle(button)] : null));
		t.check(tips.every((one) => one && one[0] >= 0 && one[0] < 14 && Math.abs(one[1]) < 2), "the tip of an arrow stays at the button, in its middle", JSON.stringify(tips));
		t.check(out.stills.every(({ arrow }) => arrow && arrow[3] < 960 && arrow[0] > 0), "and the whole arrow stays in the frame", JSON.stringify(out.stills.map((one) => one.arrow)));
		t.check(agree(out, 3), "the preview, a still and the exported film show them at the same places", JSON.stringify([out.stills, out.canvas, out.film]));
		t.check(out.notes.length === 0, "nothing is left out of the picture", JSON.stringify(out.notes));
	}
	for (const [name, message] of [
		["closer", { do: "animation.zoom", clip: "take", from: 0.5, seconds: 1.5, amount: 250, ease: 0.6, x: 75, y: 10 }],
		["layer", { do: "animation.zoom", from: 0.5, seconds: 1.5, amount: 160, ease: 0.6, x: 60, y: 40 }],
	]) {
		// The usual way to go closer: an effect of the clip, or a layer over everything. One shape is there before, one comes after.
		const text = film({ width: 540, height: 960 });
		const made = after(text, [
			{ do: "shapes.add", kind: "box", on: "take", area: AREA, ...line },
			message,
			{ do: "shapes.add", kind: "arrow", on: "take", area: AREA, color: "#00ffff", line: 6 },
		]);
		const out = await looked(name, made, [0.2, 0.8, 1.6, 2.5], true);
		const off = out.stills.map(({ button, line: box }) => (button && box ? button.map((x, i) => Math.round((i < 2 ? x - box[i] : box[i] - x) * 10) / 10) : null));
		t.check(off.every((one) => one?.every((x) => Math.abs(x - 6) <= 1.8)), `${name}: the box lies around the button before, in and after the zoom`, JSON.stringify(off));
		const wide = out.stills.map(({ button }) => button && button[2] - button[0]);
		t.check(wide[2] > wide[0] * 1.5 && wide[1] > wide[0] + 4 && wide[1] < wide[2] && Math.abs(wide[3] - wide[0]) < 2, `${name}: and it did zoom`, JSON.stringify(wide));
		// It comes from under the button, or from above where that has the room when the zoom is closest, and from the same side all the time.
		const tips = out.stills.map(({ button, arrow }) => (button && arrow ? [arrow[1] > button[1] ? arrow[1] - button[3] : button[1] - arrow[3], middle(arrow) - middle(button), arrow[1] > button[1]] : null));
		t.check(tips.every((one) => one && one[0] >= 0 && one[0] < 20 && Math.abs(one[1]) < 2.5 && one[2] === tips[0][2]), `${name}: the tip of the arrow stays at the button`, JSON.stringify(tips));
		// The compression takes up to 5 pixels of the thin end of an arrow that just stopped growing.
		t.check(agree(out, 5), `${name}: the preview and the exported film show the same`, JSON.stringify([out.stills, out.canvas, out.film]));
	}
	{
		// A wide film: the recording mirrored, smaller, turned and off the middle; shapes drawn by hand.
		const text = film({ width: 960, height: 540, params: { "transform.scaleX": -0.7, "transform.scaleY": 0.7, "transform.rotate": 8, "transform.positionX": -80 } });
		const made = after(text, [
			{ do: "shapes.add", kind: "circle", hand: true, on: "take", area: AREA, ...line },
			{ do: "shapes.add", kind: "arrow", hand: true, on: "take", area: AREA, color: "#00ffff", line: 6 },
			{ do: "shapes.add", kind: "star", x: 380, y: 180, width: 120, color: "yellow" },
			{ do: "shapes.add", kind: "speed-lines", start: 2 },
			{ do: "shapes.add", kind: "line", from: [0.05, 0.95], point: [0.6, 0.95], color: "#0000ff", line: 8, draw: 1 },
		]);
		const out = await looked("hand", made, [0.3, 1.5, 2.3], false);
		const [early, late] = out.stills;
		const { button, line: ring, arrow } = late;
		t.check(ring[0] < button[0] && ring[1] < button[1] && ring[2] > button[2] && ring[3] > button[3] && ring[2] - ring[0] < (button[2] - button[0]) * 2, "a circle drawn by hand goes around the button of a mirrored, turned clip", JSON.stringify(late));
		t.check(early.drawn && early.drawn[2] < late.drawn[2] - 50 && early.arrow && early.arrow[2] - early.arrow[0] + early.arrow[3] - early.arrow[1] < arrow[2] - arrow[0] + arrow[3] - arrow[1], "they draw themselves on, and so does a line", JSON.stringify([early, late]));
		t.check(agree(out, 3), "the preview shows them as a still does", JSON.stringify([out.stills, out.canvas]));
	}
	{
		// Every shape there is, in two rows.
		const names = ["box", "circle", "arrow", "underline", "brackets", "line", "rectangle", "ellipse", "polygon", "triangle", "star", "hit-burst", "sparkles", "slash", "smoke-puff", "smoke-ring", "splash", "hand-box", "hand-circle", "hand-arrow", "hand-underline"];
		const spot = (i) => ({ x: ((i % 7) - 3) * 132, y: (Math.floor(i / 7) - 1) * 160, width: 100 });
		const made = after(
			film({ width: 960, height: 540, params: { opacity: 0.25 } }),
			names.map((kind, i) => ({ do: "shapes.add", kind, ...spot(i), duration: 1.5 })),
		);
		const out = await looked("all", made, [0.25, 1.2], false);
		t.check(out.notes.length === 0, `every shape is drawn: ${names.length} at once`, JSON.stringify(out.notes));
	}
	const bad = said.filter((one) => /error|invalid/i.test(one) && !/404/.test(one));
	t.check(bad.length === 0, "the browser complained of nothing", bad.slice(0, 4).join(" | "));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
