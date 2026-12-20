// Review highlights of a long recording on the timeline, then cut them (see AGENT.md).
//
// bun apps/web/scripts/highlights.ts propose --project-id ID --clip AGENT_ID_OR_ID [--top 8] [--pre 4] [--post 3] [--gap 6] [--max 45]
//   [--scene 0.35] [--keyframes] [--hwaccel cuda] [--fresh] [--url http://127.0.0.1:3000]
// bun apps/web/scripts/highlights.ts propose --project-id ID --media NAME_OR_ID [the same options]
//   (moments of a recording in Media, shown in Find moments: no clip needed)
// bun apps/web/scripts/highlights.ts cut --project-id ID --clip AGENT_ID_OR_ID [--track Highlights] [--url ...]
import path from "node:path";
import { parseArgs } from "node:util";
import { loadEnvLocal } from "./retrieval-cli";
import { commandFromSetting } from "../src/retrieval/server";
import { fingerprint, readProject, ticksPerSecond } from "./assets";
import { indexSignals } from "./footage-index";
import { footageWindows } from "../src/agent/footage-index";
import { type HighlightClip, highlightCuts, highlightMoments, highlightNotes } from "../src/agent/highlights";
import { MAX_PROPOSED } from "../src/candidates/moments";
import { parseSourceWords } from "../src/media/words";

const ID = /^[a-zA-Z0-9_-]{1,128}$/;

export function parseHighlightArgs(argv: string[]) {
	const [command, ...rest] = argv;
	if (command !== "propose" && command !== "cut") throw new Error("Give a command: propose or cut.");
	const { values } = parseArgs({
		args: rest, allowPositionals: false,
		options: {
			"project-id": { type: "string" }, clip: { type: "string" }, media: { type: "string" }, url: { type: "string" }, top: { type: "string" }, pre: { type: "string" },
			post: { type: "string" }, gap: { type: "string" }, max: { type: "string" }, scene: { type: "string" }, keyframes: { type: "boolean" },
			hwaccel: { type: "string" }, fresh: { type: "boolean" }, track: { type: "string" },
		},
	});
	const projectId = values["project-id"];
	if (!projectId || !ID.test(projectId)) throw new Error("Pass --project-id.");
	const clip = values.clip?.trim(), recording = values.media?.trim();
	if (command === "cut" ? !clip : !clip === !recording) throw new Error(`Pass --clip: the agentId or id of the recording's clip on the timeline${command === "propose" ? "; or --media: the name or ID of a recording in the project" : ""}.`);
	const number = (flag: "top" | "pre" | "post" | "gap" | "max" | "scene", min: number, max: number) => {
		if (values[flag] === undefined) return undefined;
		const value = Number(values[flag]);
		if (!Number.isFinite(value) || value < min || value > max) throw new Error(`--${flag} must be a number from ${min} to ${max}.`);
		return value;
	};
	if (values.hwaccel !== undefined && !/^[a-z0-9_]{1,16}$/.test(values.hwaccel)) throw new Error("--hwaccel takes an ffmpeg hardware decoder name such as cuda.");
	return {
		command, projectId, clip, media: command === "propose" ? recording : undefined, url: values.url, top: Math.round(number("top", 1, recording ? MAX_PROPOSED : 50) ?? 8),
		track: values.track?.trim() || "Highlights", decode: (values.keyframes ? "nokey" : "noref") as "noref" | "nokey",
		hwaccel: values.hwaccel, fresh: values.fresh === true,
		window: { pre: number("pre", 0, 60), post: number("post", 0, 60), gap: number("gap", 0.5, 120), maxLength: number("max", 3, 600), sceneThreshold: number("scene", 0.2, 1) },
	};
}

type Element = { id: string; agentId?: string; name?: string; type: string; mediaId?: string; startTime: number; duration: number; trimStart?: number; retime?: HighlightClip["retime"] };
type Scene = { id: string; isMain?: boolean; bookmarks?: { time: number; duration?: number; note?: string }[]; tracks: { main: { elements: Element[] }; overlay: { elements: Element[] }[]; audio: { elements: Element[] }[] } };

async function callTool(origin: string, name: string, args: object) {
	const response = await fetch(new URL("/api/mcp", origin), {
		method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
	});
	const answer = await response.json().catch(() => null);
	return answer?.result?.structuredContent ?? { error: answer?.error?.message ?? answer?.result?.content?.[0]?.text ?? `HTTP ${response.status}` };
}
const submit = (origin: string, projectId: string, label: string, ops: unknown[]) => callTool(origin, "submit_draft", { projectId, label, atomic: true, ops });

async function main() {
	const options = parseHighlightArgs(process.argv.slice(2));
	const webDir = path.resolve(import.meta.dir, "..");
	loadEnvLocal(path.join(webDir, ".env.local"));
	const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
	const origin = new URL(options.url ?? process.env.BOPENCUT_URL ?? "http://127.0.0.1:3000").origin;
	const { project, media } = await readProject(origin, options.projectId);
	/** The windows of a recording worth a look, best first. ffmpeg reads the stored file through the editor's server (ranges), so nothing is copied. */
	const windowsOf = async (file: (typeof media)[number], words: ReturnType<typeof parseSourceWords>) => {
		const { signals, reused } = await indexSignals({
			ffmpeg: commandFromSetting(process.env.BOPENCUT_FFMPEG, "ffmpeg"), input: `${origin}/api/storage/projects/${options.projectId}/media/${file.id}`, name: file.name,
			fingerprint: await fingerprint(origin, options.projectId, file), workspace, decode: options.decode, hwaccel: options.hwaccel, fresh: options.fresh,
		});
		return { reused, windows: footageWindows({ ...signals, words }, Object.fromEntries(Object.entries(options.window).filter(([, value]) => value !== undefined))) };
	};
	if (options.media) {
		const named = media.filter((item) => item.id === options.media || item.name === options.media);
		if (named.length !== 1) throw new Error(named.length ? `More than one file is called ${options.media}. Pass its ID: ${named.map(({ id }) => id).join(", ")}.` : `No file ${options.media} in the project's media.`);
		const words = parseSourceWords((named[0] as { words?: unknown }).words);
		const { windows, reused } = await windowsOf(named[0], words);
		const items = highlightMoments(windows.slice(0, options.top), words ?? []);
		const proposed = items.length ? await callTool(origin, "propose_candidates", { projectId: options.projectId, media: named[0].id, items }) : null;
		console.log(JSON.stringify({ media: named[0].id, reusedIndex: reused, words: words?.length ?? 0, windowsFound: windows.length, ...(proposed ? { proposed } : { note: "No window found in this recording." }) }));
		return;
	}
	const scenes = ((project as { scenes?: Scene[] }).scenes ?? []);
	const root = scenes.find((scene) => scene.isMain) ?? scenes[0];
	if (!root) throw new Error("The project has no timeline yet.");
	const element = [root.tracks.main, ...root.tracks.overlay, ...root.tracks.audio].flatMap((track) => track.elements)
		.find((item) => item.agentId === options.clip || item.id === options.clip);
	if (!element || (element.type !== "video" && element.type !== "audio") || !element.mediaId) throw new Error(`No video or audio clip ${options.clip} on the project's main timeline.`);
	const file = media.find((item) => item.id === element.mediaId);
	if (!file) throw new Error(`The clip's media ${element.mediaId} is not in the project.`);
	const ticks = await ticksPerSecond();
	const clip: HighlightClip = { start: element.startTime / ticks, duration: element.duration / ticks, trimStart: (element.trimStart ?? 0) / ticks, retime: element.retime };
	const name = element.agentId ?? element.name ?? element.id;

	if (options.command === "propose") {
		const { windows, reused } = await windowsOf(file, null);
		const notes = highlightNotes(windows, clip).slice(0, options.top);
		if (!notes.length) {
			console.log(JSON.stringify({ clip: name, reusedIndex: reused, windowsFound: windows.length, notes: 0, note: "No window found in the part of the recording this clip plays." }));
			return;
		}
		const submitted = await submit(origin, options.projectId, `Highlights of ${name}`, notes.map((note) => ({ op: "note", text: note.text, start: note.start, end: note.end })));
		console.log(JSON.stringify({ clip: name, reusedIndex: reused, windowsFound: windows.length, notes: notes.length, spans: notes.map(({ start, end }) => [start, end]), submitted }));
		return;
	}

	const cuts = highlightCuts((root.bookmarks ?? []).map((bookmark) => ({ time: bookmark.time / ticks, duration: bookmark.duration === undefined ? undefined : bookmark.duration / ticks, note: bookmark.note })), clip);
	if (!cuts.length) throw new Error(`No highlight notes are left over ${name}; run propose first, or keep at least one note.`);
	// The rough cut goes after everything on the timeline, back to back, each part with the recording's
	// sound and its source handles (trim it longer or shorter in the editor).
	const end = Math.max(0, ...[root.tracks.main, ...root.tracks.overlay, ...root.tracks.audio].flatMap((track) => track.elements).map((item) => (item.startTime + item.duration) / ticks));
	let at = Math.ceil(end + 1);
	const ops = cuts.map((cut, index) => {
		const length = Math.round((cut.end - cut.start) * 1000) / 1000;
		const op = { op: "add", track: { name: options.track }, element: {
			agent_id: `${name}~highlight-${index + 1}`, name: `${name} highlight ${index + 1}`, mediaId: element.mediaId, start: at, duration: length,
			trimStart: cut.start, ...(element.type === "video" ? { sourceAudio: true } : {}),
		} };
		at = Math.round((at + length) * 1000) / 1000;
		return op;
	});
	const submitted = await submit(origin, options.projectId, `Rough cut of ${name}`, ops);
	console.log(JSON.stringify({ clip: name, parts: cuts.length, starts: Math.ceil(end + 1), duration: Math.round((at - Math.ceil(end + 1)) * 1000) / 1000, cuts, submitted }));
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
}
