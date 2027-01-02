// The projects of cases.mjs in the editor before this one, seen only from outside: it gets them as an agent gives them,
// and its project, its pictures, its film and its sound are kept in OUT.
//
//   EDITOR=http://127.0.0.1:3111 DATA=<BOPENCUT_DATA> WORK=<AGENT_WORKSPACE> node old.mjs OUT [project …]
//
// CASES names another file with `projects` in it, for a closer look at one thing.

import fs from "node:fs";
import path from "node:path";
import { draft, tool } from "../against/old.mjs";
import { laidOut } from "./cases.mjs";

const { projects, settings = {} } = await import(process.env.CASES ?? "./cases.mjs");
const { DATA, WORK } = process.env;
const [out, ...names] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });

/** The answer of a job, once it is there. */
async function done(said) {
	const until = Date.now() + 900_000;
	let now = said;
	while (now.jobId && !/done|failed|cancelled/.test(now.status ?? "") && Date.now() < until) now = await tool("get_job", { jobId: now.jobId, waitSeconds: 20 });
	if (now.isError || now.status === "failed") throw Error(JSON.stringify(now).slice(0, 900));
	return now.result ?? now;
}

/** The ops of a slot at its place. Its clips get names of their own, and what names them goes along. */
function placed({ name, from, ops }) {
	const called = (id) => `${name}/${id}`;
	return ops.map((op) => ({
		...op,
		...(op.element && { element: { ...op.element, agent_id: called(op.element.agent_id), start: op.element.start + from, ...(op.element.attachTo && { attachTo: called(op.element.attachTo) }) } }),
		...(op.op === "compound" && { agent_id: called(op.agent_id), start: op.start + from }),
		...(op.match && { match: { agentId: called(op.match.agentId) } }),
	}));
}

async function record(name) {
	const slots = laidOut(projects[name]);
	const { projectId } = await tool("create_project", { name, width: 1080, height: 1920, fps: 30 });
	const file = path.join(DATA, "projects", projectId, "project.json");
	if (settings[name]) {
		const project = JSON.parse(fs.readFileSync(file, "utf8"));
		Object.assign(project.settings, settings[name]);
		fs.writeFileSync(file, JSON.stringify(project));
	}
	const problems = [];
	// Slot by slot, so that one it refuses takes no other along.
	const said = await tool("submit_draft", { projectId, label: name, ops: slots.flatMap(placed), detail: "full" });
	let answer = said;
	while (answer.answered === false) answer = await tool("get_draft_result", { projectId, rev: said.rev, waitSeconds: 20, detail: "full" });
	for (const one of answer.result?.results ?? []) if (one.error || one.warnings?.length) problems.push(one.error ?? one.warnings.join("; "));
	if (!(answer.ok > 0 || answer.applied)) throw Error(JSON.stringify(answer).slice(0, 900));
	for (const problem of problems) console.log(`   ${name}: ${problem}`);
	const times = slots.flatMap((slot) => slot.times.map((time) => slot.from + time));
	const folder = path.join(out, name);
	fs.rmSync(folder, { recursive: true, force: true });
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(path.join(folder, "id.txt"), projectId);
	for (let i = 0; i < times.length; i += 40) {
		const some = times.slice(i, i + 40);
		const made = await done(await tool("get_frames", { projectId, times: some, format: "png" }));
		const paths = made.paths ?? made.files?.map((file) => path.join(WORK, file)) ?? [];
		if (paths.length !== some.length) throw Error(`${paths.length} pictures of ${some.length}: ${JSON.stringify(made).slice(0, 600)}`);
		paths.forEach((from, k) => fs.copyFileSync(from, path.join(folder, `old-${i + k}.png`)));
	}
	for (const [format, file] of slots.some((slot) => slot.heard) || name === "together" ? [["wav", "old.wav"], ...(name === "together" ? [["mp4", "old.mp4"]] : [])] : process.env.FILMS ? [["mp4", "old.mp4"]] : []) {
		const made = await done(await tool("export_video", { projectId, name: `${name}-${format}`, format }));
		const at = [made.file, path.join(WORK, made.file ?? ""), path.join(WORK, "exports", made.file ?? "")].find((one) => one && fs.existsSync(one));
		if (!at) throw Error(`no file: ${JSON.stringify(made).slice(0, 600)}`);
		fs.copyFileSync(at, path.join(folder, file));
	}
	fs.copyFileSync(file, path.join(folder, "project.json"));
}

let failed = 0;
for (const name of names.length ? names : Object.keys(projects)) {
	const began = Date.now();
	try {
		await record(name);
		console.log(`done   ${name} (${Math.round((Date.now() - began) / 1000)} s)`);
	} catch (error) {
		failed += 1;
		console.log(`FAILED ${name}: ${error.message}`);
	}
}
process.exit(failed ? 1 : 0);
