// Facts about media files shared by every project and agent: tags, a note and banned spans, kept per
// file content in AGENT_WORKSPACE/asset-facts.json, and checked against where a series uses each file.
//
// bun apps/web/scripts/assets.ts list  --projects ID1,ID2,... [--unused | --used] [--tag TAG] [--json]
// bun apps/web/scripts/assets.ts check --projects ID1,ID2,...      (exit 1 when a timeline plays a banned span)
// bun apps/web/scripts/assets.ts tag   --project-id ID --media-id M [--add a,b] [--remove c] [--note TEXT | --clear-note]
// bun apps/web/scripts/assets.ts ban   --project-id ID --media-id M --reason TEXT [--start S] [--end E]
// bun apps/web/scripts/assets.ts unban --project-id ID --media-id M (--index N | --all)
//   [--url http://127.0.0.1:3000]
import { createHash } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadEnvLocal } from "./retrieval-cli";
import { type BinMedia, type FactsChange, type MediaUse, type StoredProject, assetRows, changeFacts, formatRows, mediaUses, parseFacts } from "../src/agent/asset-facts";

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const COMMANDS = ["list", "check", "tag", "ban", "unban"] as const;
type Command = (typeof COMMANDS)[number];
/** Bytes read from each end of a file for its fingerprint. */
const EDGE = 1024 * 1024;

const list = (value: unknown) => (typeof value === "string" ? value.split(",").map((item) => item.trim()).filter(Boolean) : []);
const seconds = (value: unknown, flag: string) => {
	if (value === undefined) return undefined;
	const number = Number(value);
	if (!Number.isFinite(number) || number < 0) throw new Error(`--${flag} is seconds of the file`);
	return number;
};

export function parseAssetsArgs(argv: string[]) {
	const [command, ...rest] = argv;
	if (!COMMANDS.includes(command as Command)) throw new Error(`Give a command: ${COMMANDS.join(", ")}.`);
	const { values } = parseArgs({
		args: rest, allowPositionals: false,
		options: {
			projects: { type: "string" }, "project-id": { type: "string" }, "media-id": { type: "string" }, url: { type: "string" },
			unused: { type: "boolean" }, used: { type: "boolean" }, tag: { type: "string" }, json: { type: "boolean" },
			add: { type: "string" }, remove: { type: "string" }, note: { type: "string" }, "clear-note": { type: "boolean" },
			reason: { type: "string" }, start: { type: "string" }, end: { type: "string" }, index: { type: "string" }, all: { type: "boolean" },
		},
	});
	const base = { command: command as Command, url: values.url };
	if (command === "list" || command === "check") {
		const projects = list(values.projects);
		if (!projects.length) throw new Error("Pass the series' project IDs to --projects.");
		const bad = projects.find((id) => !ID.test(id));
		if (bad) throw new Error(`Not a project ID: ${bad}`);
		if (values.unused && values.used) throw new Error("Pass --unused or --used, not both.");
		return { ...base, projects: [...new Set(projects)], unused: values.unused === true, used: values.used === true, tag: values.tag?.trim().toLowerCase(), json: values.json === true };
	}
	const projectId = values["project-id"], mediaId = values["media-id"];
	if (!projectId || !ID.test(projectId) || !mediaId || !ID.test(mediaId)) throw new Error("Pass --project-id and --media-id (a media ID from the project's bin or snapshot).");
	let change: FactsChange;
	if (command === "tag") {
		if (values.note !== undefined && values["clear-note"]) throw new Error("Pass --note or --clear-note, not both.");
		change = { addTags: list(values.add), removeTags: list(values.remove), ...(values["clear-note"] ? { note: null } : values.note !== undefined ? { note: values.note } : {}) };
		if (!change.addTags!.length && !change.removeTags!.length && change.note === undefined) throw new Error("Pass --add, --remove, --note or --clear-note.");
	} else if (command === "ban") {
		if (!values.reason?.trim()) throw new Error("Pass --reason: why this span must not be shown.");
		change = { ban: { start: seconds(values.start, "start"), end: seconds(values.end, "end"), reason: values.reason } };
	} else {
		if (values.all) change = { unban: { all: true } };
		else {
			const index = Number(values.index);
			if (!Number.isInteger(index) || index < 1) throw new Error("Pass --index N (as listed, from 1) or --all.");
			change = { unban: { index: index - 1 } };
		}
	}
	return { ...base, projectId, mediaId, change };
}

/** The file's fingerprint: its size and the first and last megabyte, hashed (the whole file when small). */
export function fingerprintBytes(size: number, head: Uint8Array, tail: Uint8Array): string {
	const hash = createHash("sha256");
	hash.update(String(size));
	hash.update(head);
	hash.update(tail);
	return `fp:${hash.digest("hex").slice(0, 24)}`;
}

/** The timeline's ticks per second, from the WASM package (its browser entry needs a bundler, so it is loaded by hand). */
async function ticksPerSecond(): Promise<number> {
	const entry = import.meta.resolve("opencut-wasm");
	const glue = await import(new URL("./opencut_wasm_bg.js", entry).href);
	const module = new WebAssembly.Module(readFileSync(new URL("./opencut_wasm_bg.wasm", entry)));
	const instance = new WebAssembly.Instance(module, { "./opencut_wasm_bg.js": glue });
	glue.__wbg_set_wasm(instance.exports);
	(instance.exports.__wbindgen_start as () => void)();
	return Number(glue.TICKS_PER_SECOND());
}

type Metadata = { id: string; name: string; type: string; size?: number; staged?: boolean };

async function bytes(url: string, range?: string): Promise<Uint8Array> {
	const response = await fetch(url, range ? { headers: { range } } : {});
	if (!response.ok) throw new Error(`${response.status} for ${url}`);
	return new Uint8Array(await response.arrayBuffer());
}

async function fingerprint(origin: string, projectId: string, media: Metadata): Promise<string> {
	const url = `${origin}/api/storage/projects/${projectId}/media/${media.id}`;
	const size = media.size ?? 0;
	if (size <= 2 * EDGE) {
		const whole = await bytes(url);
		return fingerprintBytes(whole.length, whole, new Uint8Array());
	}
	const [head, tail] = await Promise.all([bytes(url, `bytes=0-${EDGE - 1}`), bytes(url, `bytes=${size - EDGE}-${size - 1}`)]);
	// A server that ignores the range sends the whole file: keep the ends only.
	return fingerprintBytes(size, head.subarray(0, EDGE), tail.length > EDGE ? tail.subarray(tail.length - EDGE) : tail);
}

async function readProject(origin: string, projectId: string) {
	const project = await fetch(`${origin}/api/storage/projects/${projectId}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as (StoredProject & { metadata?: { name?: string } }) | null;
	if (!project) throw new Error(`Project ${projectId} was not found at ${origin}.`);
	const manifest = await fetch(`${origin}/api/storage/projects/${projectId}/media`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Metadata[] | null;
	if (!Array.isArray(manifest)) throw new Error(`The media of project ${projectId} could not be read.`);
	return { project, name: project.metadata?.name?.trim() || projectId, media: manifest.filter((media) => !media.staged) };
}

async function writeAtomic(file: string, text: string) {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temporary = `${file}.${process.pid}.tmp`;
	await fs.writeFile(temporary, text);
	await fs.rename(temporary, file);
}

async function main() {
	const options = parseAssetsArgs(process.argv.slice(2));
	const webDir = path.resolve(import.meta.dir, "..");
	loadEnvLocal(path.join(webDir, ".env.local"));
	const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
	const origin = new URL(options.url ?? process.env.BOPENCUT_URL ?? "http://127.0.0.1:3000").origin;
	const factsFile = path.join(workspace, "asset-facts.json");
	const facts = parseFacts(await fs.readFile(factsFile, "utf8").catch(() => null));

	if ("change" in options) {
		const { media } = await readProject(origin, options.projectId);
		const target = media.find((item) => item.id === options.mediaId);
		if (!target) throw new Error(`Media ${options.mediaId} is not in project ${options.projectId}.`);
		const key = await fingerprint(origin, options.projectId, target);
		const next = changeFacts(facts, key, { ...options.change, name: target.name });
		await writeAtomic(factsFile, JSON.stringify(next, null, 1));
		console.log(JSON.stringify({ fingerprint: key, name: target.name, facts: next.assets[key] }));
		return;
	}

	const ticks = await ticksPerSecond();
	const media: BinMedia[] = [];
	const uses = new Map<string, MediaUse[]>();
	const names = new Map<string, string>();
	for (const projectId of options.projects) {
		const read = await readProject(origin, projectId);
		names.set(projectId, read.name);
		for (const [mediaId, list] of mediaUses(projectId, read.project, ticks)) uses.set(`${projectId}/${mediaId}`, list);
		for (let index = 0; index < read.media.length; index += 8) {
			media.push(...await Promise.all(read.media.slice(index, index + 8).map(async (item) => ({
				projectId, id: item.id, name: item.name, type: item.type, fingerprint: await fingerprint(origin, projectId, item),
			}))));
		}
	}
	let rows = assetRows({ media, uses, facts });
	if (options.command === "check") {
		const bad = rows.filter((row) => row.violations.length);
		if (options.json) console.log(JSON.stringify({ ok: bad.length === 0, violations: bad.flatMap((row) => row.violations.map((v) => ({ fingerprint: row.fingerprint, name: row.name, ...v }))) }));
		else console.log(bad.length ? formatRows(bad, (id) => names.get(id) ?? id) : `No banned span is used in ${options.projects.length} project(s).`);
		process.exitCode = bad.length ? 1 : 0;
		return;
	}
	if (options.unused) rows = rows.filter((row) => row.uses.length === 0);
	if (options.used) rows = rows.filter((row) => row.uses.length > 0);
	if (options.tag) rows = rows.filter((row) => row.facts?.tags?.includes(options.tag!));
	if (options.json) console.log(JSON.stringify({ projects: options.projects.map((id) => ({ id, name: names.get(id) })), assets: rows }));
	else console.log(rows.length ? formatRows(rows, (id) => names.get(id) ?? id) : "No media match.");
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
}
