// Export several projects as one video: each part through `agent export` (the editor's render queue),
// then joined with ffmpeg without encoding again, with the loudness of each part, a check for black
// frames at the seams, and YouTube chapters from the projects' names and their chapter notes.
//
// bun apps/web/scripts/series.ts --projects ID1,ID2,... [--name NAME] [--quality Q] [--size N] [--bitrate MBPS] [--loudness LUFS]
//   [--fps N] [--url http://127.0.0.1:3000] [--timeout SECONDS]
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { joinNegativeValues } from "./cli-args";
import { loadEnvLocal } from "./retrieval-cli";
import { commandFromSetting } from "../src/retrieval/server";
import { chapterLines, concatList, loudnessSpread, noteChapters, parseBlackSpans, parseIntegratedLoudness, partStarts, type SeriesPart } from "../src/agent/series";

const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export function parseSeriesArgs(argv: string[]) {
	const { values } = parseArgs({
		args: joinNegativeValues(argv), allowPositionals: false,
		options: {
			projects: { type: "string" }, name: { type: "string" }, quality: { type: "string" }, size: { type: "string" },
			bitrate: { type: "string" }, loudness: { type: "string" }, fps: { type: "string" }, url: { type: "string" }, timeout: { type: "string" },
		},
	});
	const projects = (values.projects ?? "").split(",").map((id) => id.trim()).filter(Boolean);
	if (projects.length < 2) throw new Error("Pass at least two project IDs to --projects, in order.");
	const bad = projects.find((id) => !PROJECT_ID.test(id));
	if (bad) throw new Error(`Not a project ID: ${bad}`);
	if (new Set(projects).size !== projects.length) throw new Error("A project appears twice in --projects.");
	const forward = (["quality", "size", "bitrate", "loudness", "fps", "timeout"] as const).flatMap((flag) => values[flag] === undefined ? [] : [`--${flag}=${values[flag]}`]);
	return { projects, name: values.name ?? "series", url: values.url, forward };
}

function run(command: string[], { stdout = false }: { stdout?: boolean } = {}): Promise<{ code: number | null; out: string; err: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn(command[0], command.slice(1), { stdio: ["ignore", "pipe", stdout ? "inherit" : "pipe"], windowsHide: true });
		let out = "";
		let err = "";
		child.stdout?.on("data", (chunk) => { out += chunk; });
		child.stderr?.on("data", (chunk) => { err += chunk; });
		child.once("error", reject);
		child.once("close", (code) => resolve({ code, out, err }));
	});
}

async function freeName(dir: string, name: string): Promise<string> {
	for (let n = 1; n < 1000; n++) {
		const file = `${name}${n > 1 ? ` (${n})` : ""}.mp4`;
		try { await fs.access(path.join(dir, file)); } catch { return file; }
	}
	throw new Error("Too many files with this name.");
}

async function main() {
	const options = parseSeriesArgs(process.argv.slice(2));
	const webDir = path.resolve(import.meta.dir, "..");
	loadEnvLocal(path.join(webDir, ".env.local"));
	const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
	const origin = new URL(options.url ?? process.env.BOPENCUT_URL ?? "http://127.0.0.1:3000").origin;
	const parts: (SeriesPart & { loudness?: number | null })[] = [];
	const noteWarnings: string[] = [];
	for (const [index, projectId] of options.projects.entries()) {
		const project = await fetch(`${origin}/api/storage/projects/${projectId}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as
			({ metadata?: { name?: string } } & Parameters<typeof noteChapters>[0]) | null;
		if (!project) throw new Error(`Project ${projectId} was not found at ${origin}.`);
		const name = project.metadata?.name?.trim() || projectId;
		console.error(`part ${index + 1}/${options.projects.length}: ${name}`);
		const exported = await run([process.execPath, path.join(import.meta.dir, "agent.ts"), "export", "--project-id", projectId,
			"--name", `${options.name} part ${index + 1}`, "--url", origin, ...options.forward], { stdout: false });
		process.stderr.write(exported.err);
		const result = JSON.parse(exported.out.trim().split(/\r?\n/).pop() || "null") as { status?: string; file?: string; duration?: number; sceneId?: string; error?: string } | null;
		if (exported.code !== 0 || result?.status !== "done" || !result.file) throw new Error(`Part ${index + 1} (${name}) did not export: ${result?.error ?? exported.err.trim().split(/\r?\n/).pop() ?? "unknown error"}`);
		// Chapter notes as they are now, from the scene the export rendered.
		const rendered = await fetch(`${origin}/api/storage/projects/${projectId}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Parameters<typeof noteChapters>[0] | null;
		const notes = noteChapters(rendered ?? project, result.sceneId);
		if (!notes) noteWarnings.push(`The chapter notes of ${name} could not be read: its project did not answer with the scene the export rendered`);
		parts.push({ projectId, name, file: path.join(workspace, result.file), duration: result.duration ?? 0, chapters: notes ?? [] });
	}
	const ffmpeg = commandFromSetting(process.env.BOPENCUT_FFMPEG, "ffmpeg");
	const exports = path.join(workspace, "exports");
	const file = await freeName(exports, options.name);
	const list = path.join(exports, `.${file}.txt`);
	await fs.writeFile(list, concatList(parts.map((part) => part.file)));
	let joined: Awaited<ReturnType<typeof run>>;
	try {
		joined = await run([...ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", path.join(exports, file)]);
	} catch (error) {
		joined = { code: null, out: "", err: (error as NodeJS.ErrnoException).code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : String(error) };
	} finally {
		await fs.rm(list, { force: true });
	}
	const starts = partStarts(parts);
	const lines = chapterLines(parts);
	const chapters = { text: lines.text, warnings: [...noteWarnings, ...lines.warnings] };
	if (joined.code !== 0) {
		console.log(JSON.stringify({ status: "parts-only", error: `The parts were exported but not joined: ${joined.err.trim()}`, parts: parts.map((part, i) => ({ ...part, start: starts[i] })), chapters: chapters.text,
			...(chapters.warnings.length && { chapterWarnings: chapters.warnings }) }));
		process.exitCode = 1;
		return;
	}
	for (const part of parts) {
		const measured = await run([...ffmpeg, "-hide_banner", "-nostats", "-i", part.file, "-map", "0:a:0?", "-af", "ebur128", "-f", "null", "-"]);
		part.loudness = parseIntegratedLoudness(measured.err);
	}
	const seams = [];
	for (const at of starts.slice(1)) {
		const from = Math.max(0, at - 0.5);
		const checked = await run([...ffmpeg, "-hide_banner", "-nostats", "-ss", String(from), "-t", "1", "-i", path.join(exports, file), "-an", "-vf", "blackdetect=d=0.04:pix_th=0.10", "-f", "null", "-"]);
		const black = parseBlackSpans(checked.err).map(({ start, end }) => ({ start: Math.round((from + start) * 1000) / 1000, end: Math.round((from + end) * 1000) / 1000 }));
		seams.push({ at: Math.round(at * 1000) / 1000, black });
	}
	const duration = parts.reduce((sum, part) => sum + part.duration, 0);
	console.log(JSON.stringify({
		status: "done", file: `exports/${file}`, duration: Math.round(duration * 1000) / 1000,
		parts: parts.map((part, i) => ({ projectId: part.projectId, name: part.name, file: path.relative(workspace, part.file).replace(/\\/g, "/"), start: Math.round(starts[i] * 1000) / 1000, duration: part.duration, loudness: part.loudness ?? null,
			...(part.chapters?.length && { chapters: part.chapters.map(({ at, title }) => ({ at: Math.round(at * 1000) / 1000, title })) }) })),
		loudnessSpread: loudnessSpread(parts.map((part) => part.loudness ?? null)),
		seams, chapters: chapters.text, ...(chapters.warnings.length && { chapterWarnings: chapters.warnings }),
	}));
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
}
