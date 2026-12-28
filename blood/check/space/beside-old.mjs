// The scenes of beside-scenes.mjs in the first editor, seen only from outside: it gets them as an agent gives them
// (docs/agent/mcp.md), and its project and its pictures are kept.
//
//   EDITOR=http://127.0.0.1:3111 DATA=<BOPENCUT_DATA> FILES=<AGENT_FILES_ROOT> node beside-old.mjs OUT

import fs from "node:fs";
import path from "node:path";
import { draft, tool } from "../against/old.mjs";
import { FILES, cases } from "./beside-scenes.mjs";
import { crane, dice, plainBall, png } from "./made-up.mjs";

const { DATA, FILES: folder } = process.env;
const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(folder, { recursive: true });
const corners = Array.from({ length: 90 }, (_, y) => Array.from({ length: 160 }, (__, x) => (y < 45 ? (x < 80 ? [230, 60, 50] : [60, 190, 80]) : x < 80 ? [50, 90, 220] : [240, 210, 60])));
// A place once around: a sky over a brown ground, a white window with a red wall beside it, and a dark door.
const place = Array.from({ length: 256 }, (_, y) =>
	Array.from({ length: 512 }, (__, x) => {
		if (y > 60 && y < 130 && x > 90 && x < 150) return [255, 255, 255];
		if (y > 40 && y < 150 && x > 150 && x < 260) return [200, 60, 40];
		if (y > 80 && y < 150 && x > 380 && x < 420) return [20, 20, 30];
		return y < 128 ? [110 + (y >> 1), 150 + (y >> 1), 235] : [120 - (y >> 3), 95 - (y >> 3), 70 - (y >> 3)];
	}),
);
const where = Array.from({ length: 64 }, (_, y) => Array.from({ length: 64 }, (__, x) => ((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255] : [0, 0, 0]));
for (const [name, bytes] of Object.entries({ "place.png": png(place), "where.png": png(where), "dice.glb": dice(), "ball.glb": plainBall(), "crane.glb": crane(), "corners.png": png(corners) })) {
	fs.writeFileSync(path.join(folder, name), bytes);
	fs.writeFileSync(path.join(out, name), bytes);
}

/** Every clip of a project, in all of its scenes. */
const clipsOf = (project) => project.scenes.flatMap(({ tracks: { overlay, main, audio } }) => [...overlay, main, ...audio].flatMap((track) => track.elements));

async function record({ name, times = [0], ops }) {
	const { projectId } = await tool("create_project", { name, width: 640, height: 360, fps: 30 });
	if (!projectId) throw Error("no project");
	const said = await draft(projectId, name, ops);
	if (said.applied !== true && !(said.ok > 0)) throw Error(`the draft: ${JSON.stringify(said).slice(0, 900)}`);
	let made = await tool("get_frames", { projectId, times, format: "png" });
	const until = Date.now() + 240_000;
	while (made.jobId && !/done|failed|cancelled/.test(made.status ?? "") && Date.now() < until) made = await tool("get_job", { projectId, jobId: made.jobId, waitSeconds: 20 });
	const paths = made.paths ?? [];
	if (paths.length !== times.length) throw Error(`${paths.length} pictures of ${times.length}: ${JSON.stringify(made).slice(0, 900)}`);
	paths.forEach((from, i) => fs.copyFileSync(from, path.join(out, `${name}-${i}.png`)));
	let text = fs.readFileSync(path.join(DATA, "projects", projectId, "project.json"), "utf8");
	// The clips say which media is which file: from here on it is called as the file.
	for (const clip of clipsOf(JSON.parse(text))) {
		const [id, file] = [clip.mediaId ?? clip.params?.mediaId, FILES[clip.name?.split("-")[0]]];
		if (id && file) text = text.replaceAll(id, file);
	}
	fs.writeFileSync(path.join(out, `${name}.json`), text);
}

let failed = 0;
for (const each of cases) {
	const began = Date.now();
	try {
		await record(each);
		console.log(`done   ${each.name} (${Date.now() - began} ms)`);
	} catch (e) {
		failed++;
		console.log(`FAILED ${each.name} (${Date.now() - began} ms) ${String(e.message).slice(0, 1200)}`);
	}
}
process.exit(failed === cases.length ? 1 : 0);
