// Runs the scripts in the first editor, seen only from outside, and keeps its project after each action:
//   EDITOR=http://127.0.0.1:3111 DATA=<BOPENCUT_DATA> node old.mjs OUT [names, separated by commas]
// The editor is driven as an agent drives it (docs/agent/mcp.md): a new project, then a draft for each action.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openPage } from "./person.mjs";
import { FILES } from "./kit.mjs";
import { scripts } from "./scripts.mjs";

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

/** The project's file after something that writes it at its own time, as a person's step does. */
async function changed(file, before) {
	const until = Date.now() + 30_000;
	while (statSync(file).mtimeMs === before && Date.now() < until) await wait(100);
	return settled(file, false);
}

/** The keyframes that lower music under speech, asked of the server as docs/agent/audio.md says ("Ducking"). */
async function duck({ music, voices, ...more }) {
	const answer = await fetch(`${EDITOR}/api/agent/duck`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ music, voices, ...more }) });
	const said = await answer.json();
	if (!said.keyframes) throw Error(`duck: ${JSON.stringify(said).slice(0, 300)}`);
	return said;
}

/** A question to the editor (an export, a check): its answer once the job is done, with the text of the files it wrote. */
async function question(projectId, { tool: name, ...args }) {
	let said = await tool(name, { projectId, ...args });
	const { jobId } = said;
	const until = Date.now() + 240_000;
	while (jobId && !/done|failed|cancelled/.test(said.status ?? "") && Date.now() < until) said = await tool("get_job", { projectId, jobId, waitSeconds: 20 });
	const subtitles = said.subtitles ?? said.result?.subtitles;
	const at = typeof subtitles === "string" && [subtitles, join(process.env.WORK ?? "", subtitles), join(process.env.WORK ?? "", "exports", subtitles)].find((path) => existsSync(path));
	if (at) said.subtitleText = readFileSync(at, "utf8");
	// A timeline for another editor is a file of text too.
	const file = said.file ?? said.result?.file;
	const written = /\.xml$/.test(file ?? "") && [file, join(process.env.WORK ?? "", file), join(process.env.WORK ?? "", "exports", file)].find((path) => existsSync(path));
	if (written) said.fileText = readFileSync(written, "utf8");
	return JSON.parse(JSON.stringify(said).replaceAll(process.env.WORK ?? "\0", "WORK"));
}

/** One draft. Answers what the editor said about each of its ops. */
export async function draft(projectId, label, ops) {
	let said = await tool("submit_draft", { projectId, label, ops, atomic: true, detail: "full" });
	const until = Date.now() + 120_000;
	while (said.answered === false && Date.now() < until)
		said = await tool("get_draft_result", { projectId, rev: said.rev, waitSeconds: 20, detail: "full" });
	return said;
}

/** The id of the note that begins with these words, wherever it is. */
export const noteId = (project, words) => project?.scenes.flatMap((s) => s.bookmarks ?? []).find((n) => (n.note ?? n.text ?? "").startsWith(words))?.id ?? `no note ${words}`;

/** `asset: "film"` in a script stands for the made-up file, "@file:film" for the media it became, "@note:words" for a note. */
export const withFiles = (ops, files, project) =>
	JSON.parse(JSON.stringify(ops), (key, value) => {
		if (typeof value !== "string") return value;
		if (key === "asset") return { ...FILES[value], name: value };
		if (value.startsWith("@note:")) return noteId(project, value.slice(6));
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

/** What the page shows when a step doesn't go: a picture, and the names on it. */
async function shown(opened, path) {
	await opened?.page.screenshot({ path: `${path}.png` }).catch(() => {});
	const names = await opened?.page.locator("body").ariaSnapshot().catch(() => null);
	if (names) writeFileSync(`${path}.txt`, names);
}

let failed = 0;
async function record(script, out) {
	const made = await tool("create_project", { name: script.name, shape: "wide", fps: 30, mode: "creating", ...script.project });
	if (!made.projectId) throw Error(`no project: ${JSON.stringify(made)}`);
	const file = join(DATA, "projects", made.projectId, "project.json");
	const kept = { script: script.name, files: {}, states: [], said: [], answers: {} };
	let opened = null;
	const steps = [{ name: "(start)", old: script.start }, ...script.actions];
	for (const step of steps) {
		const begun = Date.now();
		// A file that the page gives to a person, kept beside the recorded projects.
		if (step.keep) {
			let wrong = null;
			try {
				opened ??= await openPage(made.projectId);
				const [given] = await Promise.all([opened.page.waitForEvent("download", { timeout: 60_000 }), step.keep.steps(opened)]);
				copyFileSync(await given.path(), join(out, step.keep.name));
			} catch (error) {
				wrong = error.message.split("\n").slice(0, 4).join(" ").slice(0, 500);
				failed += 1;
				await shown(opened, join(out, `${script.name}-${kept.states.length}`));
			}
			kept.states.push(JSON.parse(readFileSync(file, "utf8")));
			kept.said.push(wrong);
			console.log(`${wrong ? "FAILED" : "done  "} ${script.name} / ${step.name} (${Date.now() - begun} ms) ${wrong ?? ""}`);
			continue;
		}
		if (step.person || step.ask) {
			const before = statSync(file).mtimeMs;
			let wrong = null;
			try {
				if (step.ask) kept.answers[kept.states.length] = await question(made.projectId, withFiles(step.ask, kept.files));
				else {
					opened ??= await openPage(made.projectId);
					await step.person(opened);
				}
			} catch (error) {
				wrong = error.message.split("\n").slice(0, 4).join(" ").slice(0, 500);
				failed += 1;
				await shown(opened, join(out, `${script.name}-${kept.states.length}`));
			}
			kept.states.push(step.ask || wrong ? JSON.parse(readFileSync(file, "utf8")) : await changed(file, before));
			kept.said.push(wrong);
			if (opened && !wrong) await opened.rest();
			console.log(`${wrong ? "FAILED" : "done  "} ${script.name} / ${step.name} (${Date.now() - begun} ms) ${wrong ?? ""}`);
			continue;
		}
		if (step.duck) {
			const answer = await duck(step.duck);
			kept.answers[kept.states.length] = answer;
			step.old = [{ op: "set", match: { agentId: step.clip }, keyframes: answer.keyframes, keyframesMode: "replace" }];
		}
		const said = await draft(made.projectId, step.name, withFiles(step.old, kept.files, kept.states.at(-1)));
		const state = await settled(file, said.result?.saved === true);
		const ok = said.applied === true || (said.ok ?? 0) > 0;
		if (!ok && !step.no) failed += 1;
		noteFiles(step.old, state, kept.files);
		kept.states.push(state);
		kept.said.push(ok ? null : why(said));
		console.log(`${ok ? "done  " : step.no ? "no    " : "FAILED"} ${script.name} / ${step.name} (${Date.now() - begun} ms)${ok ? "" : ` ${why(said)}`}`);
		if (!ok && step === steps[0]) break;
	}
	await opened?.close();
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
