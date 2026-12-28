// Runs the scripts in the first editor, seen only from outside, and keeps its project after each action:
//   EDITOR=http://127.0.0.1:3111 DATA=<BOPENCUT_DATA> node old.mjs OUT [names, separated by commas]
// The editor is driven as an agent drives it (docs/agent/mcp.md): a new project, then a draft for each action.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FILES, scripts } from "./scripts.mjs";

const { EDITOR = "http://127.0.0.1:3111", DATA } = process.env;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let calls = 0;

export async function tool(name, args) {
	const answer = await fetch(`${EDITOR}/api/mcp`, {
		method: "POST",
		headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name, arguments: args } }),
	});
	const text = await answer.text();
	const body = JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: ")).slice(6));
	if (body.error) throw Error(`${name}: ${JSON.stringify(body.error)}`);
	const said = body.result.structuredContent ?? { text: body.result.content?.[0]?.text };
	return body.result.isError ? { ...said, isError: true, text: body.result.content?.[0]?.text } : said;
}

/** The project's file once nothing has written to it for a moment, or at once when the draft's answer says it is saved. */
async function settled(file, isSaved) {
	if (isSaved) return JSON.parse(readFileSync(file, "utf8"));
	let [last, since] = [0, Date.now()];
	for (;;) {
		const now = statSync(file).mtimeMs;
		if (now !== last) [last, since] = [now, Date.now()];
		else if (Date.now() - since > 700) return JSON.parse(readFileSync(file, "utf8"));
		await wait(100);
	}
}

/** One draft. Answers what the editor said about each of its ops. */
export async function draft(projectId, label, ops) {
	let said = await tool("submit_draft", { projectId, label, ops, atomic: true, detail: "full" });
	const until = Date.now() + 120_000;
	while (said.answered === false && Date.now() < until)
		said = await tool("get_draft_result", { projectId, rev: said.rev, waitSeconds: 20, detail: "full" });
	return said;
}

/** `asset: "film"` in a script stands for the made-up file, and "@file:film" for the media it became. */
export const withFiles = (ops, files) =>
	JSON.parse(JSON.stringify(ops), (key, value) => {
		if (typeof value !== "string") return value;
		if (key === "asset") return { ...FILES[value], name: value };
		return value.startsWith("@file:") ? files[value.slice(6)] : value;
	});

/** Which media each file became, read from the clips a draft added. */
function noteFiles(ops, project, files) {
	const { overlay, main, audio } = project.scenes.find((s) => s.isMain).tracks;
	const clips = [...overlay, main, ...audio].flatMap((track) => track.elements);
	for (const { element } of ops)
		if (typeof element?.asset === "string") files[element.asset] ??= clips.find((c) => c.agentId === element.agent_id)?.mediaId;
}

/** Why a draft was refused, in one line. */
const why = (said) =>
	(said.result?.results ?? []).filter((r) => r.error).map((r) => `${r.op}: ${r.error}`).join("; ") || JSON.stringify(said).slice(0, 600);

let failed = 0;
async function record(script, out) {
	const made = await tool("create_project", { name: script.name, shape: "wide", fps: 30, mode: "creating", ...script.project });
	if (!made.projectId) throw Error(`no project: ${JSON.stringify(made)}`);
	const file = join(DATA, "projects", made.projectId, "project.json");
	const kept = { script: script.name, files: {}, states: [], said: [] };
	const steps = [{ name: "(start)", old: script.start }, ...script.actions];
	for (const step of steps) {
		const begun = Date.now();
		const said = await draft(made.projectId, step.name, withFiles(step.old, kept.files));
		const state = await settled(file, said.result?.saved === true);
		const ok = said.applied === true || (said.ok ?? 0) > 0;
		if (!ok && !step.no) failed += 1;
		noteFiles(step.old, state, kept.files);
		kept.states.push(state);
		kept.said.push(ok ? null : why(said));
		console.log(`${ok ? "done  " : step.no ? "no    " : "FAILED"} ${script.name} / ${step.name} (${Date.now() - begun} ms)${ok ? "" : ` ${why(said)}`}`);
		if (!ok && step === steps[0]) break;
	}
	writeFileSync(join(out, `${script.name}.json`), `${JSON.stringify(kept)}\n`);
}

async function recordAll(out, names) {
	mkdirSync(out, { recursive: true });
	const picked = names?.split(",");
	// The first one starts the hidden editor that brings files in; then four at a time.
	const waiting = scripts.filter((script) => !picked || picked.some((n) => script.name.includes(n)));
	if (waiting.length) await record(waiting.shift(), out);
	await Promise.all(
		Array.from({ length: 4 }, async () => {
			while (waiting.length) await record(waiting.shift(), out);
		}),
	);
	console.log(failed ? `${failed} action(s) were refused by the first editor` : "every action was done");
	process.exit(failed && !process.env.GO_ON ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await recordAll(...process.argv.slice(2));
