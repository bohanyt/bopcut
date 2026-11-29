// A checklist before recording, from a script and its asset plan (see AGENT.md).
//
// bun apps/web/scripts/checklist.ts (--project-id ID | --script PATH) [--plan plan.json] [--voices voice]
//   [--confirm A01,A02] [--name NAME] [--json] [--url http://127.0.0.1:3000]
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadEnvLocal } from "./retrieval-cli";
import { readProject } from "./assets";
import { type ChecklistState, type Plan, buildChecklist, checklistSummary, formatChecklist } from "../src/agent/checklist";
import { scriptLines } from "../src/agent/script-lines";

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const AUDIO = /\.(?:wav|m4a|mp3|ogg|flac)$/i;

export function parseChecklistArgs(argv: string[]) {
	const { values } = parseArgs({
		args: argv, allowPositionals: false,
		options: {
			"project-id": { type: "string" }, script: { type: "string" }, plan: { type: "string" }, voices: { type: "string" }, confirm: { type: "string" },
			name: { type: "string" }, json: { type: "boolean" }, url: { type: "string" },
		},
	});
	const projectId = values["project-id"];
	if (projectId !== undefined && !ID.test(projectId)) throw new Error("--project-id is not a project ID.");
	if (!projectId && !values.script) throw new Error("Pass --project-id (its script is scripts/<projectId>.md in the agent workspace) or --script PATH.");
	const name = (values.name ?? projectId ?? path.basename(values.script!).replace(/\.[^.]+$/, "")).replace(/[^\w.-]+/g, "-").slice(0, 80) || "script";
	return {
		projectId, script: values.script, plan: values.plan, voices: values.voices ?? "voice", name, json: values.json === true, url: values.url,
		confirm: (values.confirm ?? "").split(",").map((code) => code.trim()).filter(Boolean),
	};
}

async function main() {
	const options = parseChecklistArgs(process.argv.slice(2));
	const webDir = path.resolve(import.meta.dir, "..");
	loadEnvLocal(path.join(webDir, ".env.local"));
	const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
	const root = path.resolve(process.env.AGENT_FILES_ROOT ?? workspace);
	const inRoot = (file: string) => (path.isAbsolute(file) ? file : path.resolve(root, file));
	const scriptFile = options.script ? inRoot(options.script)
		: [".md", ".txt"].map((ext) => path.join(workspace, "scripts", `${options.projectId}${ext}`)).find((file) => existsSync(file));
	if (!scriptFile) throw new Error(`No script for project ${options.projectId}: write scripts/${options.projectId}.md in the agent workspace, or pass --script.`);
	const lines = scriptLines(await fs.readFile(scriptFile, "utf8"));
	if (!lines.some((line) => line.code)) throw new Error("The script has no coded lines (A01. Text): a checklist needs them to track each line.");
	const plan = options.plan ? JSON.parse(await fs.readFile(inRoot(options.plan), "utf8")) as Plan : {};
	const voiceDir = inRoot(options.voices);
	const voiceFiles = new Set((await fs.readdir(voiceDir).catch(() => [] as string[])).filter((file) => AUDIO.test(file)).map((file) => file.replace(/\.[^.]+$/, "").toUpperCase()));
	// Takes recorded in the editor carry the lines they cover in their names; media of the project count as at hand.
	let takeNames: string[] = [];
	let mediaIds = new Set<string>();
	let projectNote: string | undefined;
	if (options.projectId) {
		const origin = new URL(options.url ?? process.env.BOPENCUT_URL ?? "http://127.0.0.1:3000").origin;
		try {
			const { project, media } = await readProject(origin, options.projectId);
			const scenes = (project as { scenes?: { tracks?: { audio?: { elements?: { name?: string }[] }[] } }[] }).scenes ?? [];
			takeNames = [...scenes.flatMap((scene) => (scene.tracks?.audio ?? []).flatMap((track) => (track.elements ?? []).map((element) => element.name ?? ""))), ...media.map((item) => item.name)];
			mediaIds = new Set(media.map((item) => item.id));
		} catch (error) {
			projectNote = `The project could not be read (${error instanceof Error ? error.message : String(error)}); takes recorded in the editor are not counted.`;
		}
	}
	const dir = path.join(workspace, "checklists");
	const stateFile = path.join(dir, `${options.name}.json`);
	const previous = await fs.readFile(stateFile, "utf8").then((text) => JSON.parse(text) as ChecklistState).catch(() => null);
	const { items, state } = buildChecklist({
		lines, plan, voiceFiles, takeNames, previous: previous?.version === 1 ? previous : null, confirm: options.confirm,
		has: { file: (file) => existsSync(inRoot(file)), media: (id) => mediaIds.has(id) },
	});
	await fs.mkdir(dir, { recursive: true });
	await fs.writeFile(stateFile, JSON.stringify(state, null, 1));
	const markdown = path.join(dir, `${options.name}.md`);
	await fs.writeFile(markdown, formatChecklist(items, options.name));
	const summary = { file: path.relative(workspace, markdown).replace(/\\/g, "/"), ...checklistSummary(items), ...(projectNote ? { note: projectNote } : {}) };
	console.log(options.json ? JSON.stringify({ ...summary, items }) : `${formatChecklist(items, options.name)}\n${JSON.stringify(summary)}`);
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
}
