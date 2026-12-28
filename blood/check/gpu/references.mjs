// Makes the reference pictures: every case of cases.mjs, drawn by the editor before this one. That editor is
// used as a box that turns a project into pictures; nothing of its code is read.
//
//   OLD_EDITOR=<its checkout> BOPENCUT_URL=<where it runs> SCRATCH=<a folder outside the repository> \
//     node references.mjs pictures | import | transitions | frames [how many] | next [how many] | list
//
// SCRATCH/files/made must be inside the folder the old editor reads media from (its AGENT_FILES_ROOT), and
// SCRATCH/ws must be its AGENT_WORKSPACE. The pictures end up in SCRATCH/ref/<case>.png. They stay out of the
// repository. `frames` fetches the next ones that are missing, so it can be run until it says there are none.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CANVAS, CASES, picturesOf } from "./cases.mjs";
import { cubeText, NAMES, picture } from "./pictures.mjs";
import { encode } from "./png.mjs";

const scratch = process.env.SCRATCH;
const editor = process.env.OLD_EDITOR;
if (!scratch || !editor) {
	console.error("Set SCRATCH and OLD_EDITOR.");
	process.exit(2);
}
const statePath = path.join(scratch, "state.json");
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};
const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 1));

const FPS = 30;

/** Where each case is on the timeline: its start, and the moment its picture is taken. */
function plan() {
	const slots = new Map();
	let at = 0;
	for (const c of CASES) {
		if (c.own) continue;
		if (c.mix) {
			const key = c.name.replace(/-\d+$/, "");
			if (!slots.has(key)) {
				slots.set(key, at);
				at += 3;
			}
			c.start = slots.get(key);
			c.time = c.start + 1 + c.mix.frames / FPS;
			c.slot = key;
		} else {
			c.start = at;
			c.time = at + 0.5;
			at += 1;
		}
	}
	return at;
}

function element(id, l, start, duration) {
	const k = l.looks[0];
	const params = {
		"transform.positionX": k.x,
		"transform.positionY": k.y,
		"transform.rotate": k.turn,
		"transform.scaleX": k.scaleX,
		"transform.scaleY": k.scaleY,
		opacity: k.opacity,
	};
	if (l.blend !== "normal") params.blendMode = l.blend;
	const out = { agent_id: id, name: id, asset: l.source, start, duration, params };
	if (k.effects.length)
		out.effects = k.effects.map((e) => {
			if (e.kind !== "lut") return { type: e.kind, params: e.settings };
			return { type: "lut", asset: e.settings.mediaId, params: { strength: e.settings.strength } };
		});
	if (k.masks.some((m) => m.kind !== "freeform"))
		out.masks = k.masks.map((m) => {
			// A free shape is set in a later step: how its points are written is not in the documents.
			if (m.kind === "freeform") return null;
			const params = {};
			for (const [key, value] of Object.entries(m.settings)) if (key !== "strokeAlign" || value !== "center") params[key] = value;
			return { type: m.kind, mode: m.mode, params };
		}).filter(Boolean);
	return out;
}

function bundle() {
	plan();
	const main = [];
	const tracks = new Map();
	const used = new Set();
	const done = new Set();
	for (const c of CASES) {
		if (c.own) continue;
		for (const name of picturesOf(c)) used.add(name);
		if (c.mix) {
			if (done.has(c.slot)) continue;
			done.add(c.slot);
			const t = c.frame.items[0].transition;
			main.push(element(`${c.slot}-a`, t.from, c.start, 1));
			main.push(element(`${c.slot}-b`, t.to, c.start + 1, 2));
			continue;
		}
		c.frame.items.forEach((item, j) => {
			const id = `${c.name}-${j}`;
			if (j === 0) {
				main.push(element(id, item.layer, c.start, 1));
				return;
			}
			const type = item.adjust ? "effect" : "video";
			const key = `${String(j).padStart(2, "0")}-${type}`;
			if (!tracks.has(key)) tracks.set(key, { name: `L${key}`, type, elements: [] });
			const list = tracks.get(key).elements;
			if (item.adjust) list.push({ agent_id: id, name: id, effect: item.adjust.kind, effectParams: item.adjust.settings, start: c.start, duration: 1 });
			else list.push(element(id, item.layer, c.start, 1));
		});
	}
	const overlay = [...tracks.keys()].sort().reverse().map((key) => tracks.get(key));
	const assets = [...used].map((name) => ({ key: name, path: `made/${name}.png`, type: "image", name }));
	assets.push({ key: "turn", path: "made/turn.cube", type: "lut", name: "turn" });
	return { name: "drawing references", ...CANVAS, fps: FPS, assets, main, audio: [], overlay };
}

function agent(...args) {
	// Through the shell: on Windows `bun` is a script, which only a shell starts.
	const line = ["bun", "run", "agent", ...args].map((word) => (/^[\w.:/\\-]+$/.test(word) ? word : `"${word}"`)).join(" ");
	const result = spawnSync(line, { cwd: editor, encoding: "utf8", env: process.env, maxBuffer: 1 << 26, shell: true });
	if (result.error) {
		console.error(String(result.error));
		process.exit(1);
	}
	const text = `${result.stdout ?? ""}`;
	const at = text.lastIndexOf("\n{");
	const json = text.slice(at < 0 ? text.indexOf("{") : at + 1).trim();
	try {
		return JSON.parse(json);
	} catch {
		console.error(text.slice(-3000), result.stderr?.slice(-3000));
		process.exit(1);
	}
}

function run(command) {
if (command === "pictures") {
	const folder = path.join(scratch, "files", "made");
	fs.mkdirSync(folder, { recursive: true });
	for (const name of NAMES) fs.writeFileSync(path.join(folder, `${name}.png`), encode(picture(name)));
	fs.writeFileSync(path.join(folder, "turn.cube"), cubeText(17));
	console.log(`${NAMES.length} pictures and a colour table in ${folder}`);
} else if (command === "import") {
	const file = path.join(scratch, "bundle.json");
	fs.writeFileSync(file, JSON.stringify(bundle()));
	const answer = agent("import", "--file", file);
	if (!answer.projectId) {
		console.error(JSON.stringify(answer).slice(0, 3000));
		process.exit(1);
	}
	state.projectId = answer.projectId;
	state.transitions = false;
	save();
	console.log(answer);
} else if (command === "transitions") {
	plan();
	const ops = [];
	const done = new Set();
	for (const c of CASES) {
		if (!c.mix || done.has(c.slot)) continue;
		done.add(c.slot);
		ops.push({ op: "transition", match: { agentId: `${c.slot}-b` }, type: c.mix.kind, duration: 1, params: c.mix.params });
	}
	// A free shape, written three ways: the answer says which of them the editor takes.
	const free = CASES.find((c) => c.name === "mask-freeform").frame.items[1].layer.looks[0].masks[0].settings.path;
	const ways = [free.map((p) => [p.x, p.y]), "M " + free.map((p) => `${p.x} ${p.y}`).join(" L ") + " Z", free];
	for (const way of ways) ops.push({ op: "set", match: { agentId: "mask-freeform-1" }, masks: [{ type: "freeform", params: { path: way, closed: true } }] });
	const file = path.join(scratch, "ops.json");
	fs.writeFileSync(file, JSON.stringify(ops));
	const answer = agent("draft", "--project-id", state.projectId, "--file", file);
	state.transitions = true;
	save();
	fs.writeFileSync(path.join(scratch, "transitions-answer.json"), JSON.stringify(answer, null, 1));
	console.log(JSON.stringify(answer.result?.failed ?? answer).slice(0, 3000));
} else if (command === "frames") {
	plan();
	const folder = path.join(scratch, "ref");
	fs.mkdirSync(folder, { recursive: true });
	const only = process.argv[4];
	const missing = CASES.filter((c) => !c.own && !fs.existsSync(path.join(folder, `${c.name}.png`)) && (!only || c.name.startsWith(only)) && (!c.mix || state.transitions));
	const batch = missing.slice(0, Number(process.argv[3] ?? 20));
	if (!batch.length) {
		console.log("none missing");
		process.exit(0);
	}
	const file = path.join(scratch, "frames.json");
	const times = batch.map((c) => Number(c.time.toFixed(5)));
	fs.writeFileSync(file, JSON.stringify({ projectId: state.projectId, times, format: "png" }));
	const answer = agent("call", "get_frames", "--file", file);
	const files = answer.paths ?? answer.result?.files ?? [];
	if (files.length !== batch.length) {
		console.error(JSON.stringify(answer).slice(0, 3000));
		process.exit(1);
	}
	batch.forEach((c, i) => {
		const from = path.isAbsolute(files[i]) ? files[i] : path.join(scratch, "ws", files[i]);
		fs.copyFileSync(from, path.join(folder, `${c.name}.png`));
		fs.rmSync(from);
	});
	console.log(`${batch.length} fetched, ${missing.length - batch.length} to go`);
} else if (command === "list") {
	plan();
	for (const c of CASES) if (!c.own) console.log(c.name, c.time);
} else {
	console.error("pictures | import | transitions | frames [how many] [name starts with] | next [how many] | list");
	process.exit(2);
}
}

if (process.argv[2] === "next") {
	// The steps that come now, one after the other while they fit in 80 seconds: the import, the transitions, frames.
	const began = Date.now();
	for (;;) {
		const from = Date.now();
		run(!state.projectId ? "import" : !state.transitions ? "transitions" : "frames");
		if (Date.now() - began + Math.max(Date.now() - from, 10000) > 80000) break;
	}
} else run(process.argv[2]);
