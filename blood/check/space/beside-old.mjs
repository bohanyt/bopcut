// The scenes of beside-scenes.mjs in the first editor, seen only from outside: it gets them as an agent gives them
// (docs/agent/mcp.md), and its project and its pictures are kept.
//
//   EDITOR=http://127.0.0.1:3111 DATA=<BOPENCUT_DATA> WORK=<AGENT_WORKSPACE> FILES=<AGENT_FILES_ROOT> node beside-old.mjs OUT

import fs from "node:fs";
import path from "node:path";
import { draft, tool } from "../against/old.mjs";
import { FILES, cases } from "./beside-scenes.mjs";
import { crane, dice, plainBall, png } from "./made-up.mjs";

const { DATA, WORK, FILES: folder } = process.env;
const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(folder, { recursive: true });
const corners = Array.from({ length: 90 }, (_, y) => Array.from({ length: 160 }, (__, x) => (y < 45 ? (x < 80 ? [230, 60, 50] : [60, 190, 80]) : x < 80 ? [50, 90, 220] : [240, 210, 60])));
for (const [name, bytes] of Object.entries({ "dice.glb": dice(), "ball.glb": plainBall(), "crane.glb": crane(), "corners.png": png(corners) })) {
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
	const paths = [...new Set(JSON.stringify(made).match(/[^"\s]+\.png/g) ?? [])].map((each) => [each, path.join(WORK, each), path.join(WORK, "frames", each)].find((one) => fs.existsSync(one))).filter(Boolean);
	if (paths.length !== times.length) throw Error(`${paths.length} pictures of ${times.length}: ${JSON.stringify(made).slice(0, 900)}`);
	paths.forEach((from, i) => fs.copyFileSync(from, path.join(out, `${name}-${i}.png`)));
	let text = fs.readFileSync(path.join(DATA, "projects", projectId, "project.json"), "utf8");
	// The clips say which media is which file: from here on it is called as the file.
	for (const clip of clipsOf(JSON.parse(text))) if (clip.mediaId && FILES[clip.name?.split("-")[0]]) text = text.replaceAll(clip.mediaId, FILES[clip.name.split("-")[0]]);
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
