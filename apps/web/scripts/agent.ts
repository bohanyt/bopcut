import { parseArgs as parse } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DenoiseChoice } from "../src/agent/denoise";
import { cannotReach } from "../src/agent/mcp-call";
import type { StabilizeStrength } from "../src/agent/stabilize";
import type { DraftThresholds } from "../src/agent/draft-check";
import type { PictureOptions } from "../src/agent/draft-check-pictures";
import { parseExportRequest } from "../src/agent/export";
import { parseFrameInput } from "../src/agent/render-input";
import { parseRangeInput } from "../src/agent/range-view";
import { launchBrowser } from "../src/agent/hidden-browser";
import { renderFailed, runRender } from "../src/agent/render-client";
import { renderTimeoutMessage, waitingForRender } from "../src/agent/render-timeout";
import { callCommand, type CallInput, callProblem, readCall, readWords } from "../src/agent/call-cli";
import { draftCommand, type DraftInput, draftProblem, guideCommand, projectsCommand, readDraft } from "../src/agent/draft-cli";
import { captionLanguage } from "../src/retrieval/transcript";
import { linkTranscript, type LinkTranscriptRequest, MAX_HEARD_SECONDS } from "../src/transcription/link-transcript";
import { isHttpUrl, parseTime } from "../src/retrieval/time";
import { joinNegativeValues } from "./cli-args";
import { loadEnvLocal } from "./retrieval-cli";

const commands = ["status", "selection", "notes", "projects", "guide", "export", "frames", "transcript", "transcript-view", "words", "narration-plan", "view", "review", "draft-check", "scorecard", "voice", "separate", "denoise", "cutout", "upscale", "remove-area", "reverse", "stabilize", "image-to-3d", "auto-rig", "convert-video", "join-recording", "candidates", "find-media", "look", "silence-plan", "beats", "clean-takes", "save-takes", "editor-timeline", "read-timeline", "apply-ops", "read-changes", "mixes", "angles", "versions", "draft", "call", "assemble", "import", "update-project", "packs", "templates"] as const;
type Command = typeof commands[number];
const usage = `Use: bun run agent <${commands.join("|")}> [--project-id ID] [--timeout SECONDS]`;
const transcriptUsage = "Use: bun run agent transcript <url> [--lang CODE] [--range START-END | --last T] [--chat] [--timeout S] [--project-id ID]";

/** The GIF options of `export --format gif`: only the flags given (the others are the defaults). */
function gifFlags(values: Record<string, unknown>): Record<string, unknown> | undefined {
	const gif = {
		...(typeof values["gif-width"] === "string" && { width: Number(values["gif-width"]) }),
		...(typeof values["gif-fps"] === "string" && { fps: Number(values["gif-fps"]) }),
		...(typeof values["gif-colors"] === "string" && { colors: values["gif-colors"] }),
		...(values["gif-once"] === true && { loop: false }),
	};
	return Object.keys(gif).length ? gif : undefined;
}

/** No command, `--help` or `-h` anywhere, or `help` as the command: the usage is the answer, not an error. */
export function helpText(args: string[]): string | null {
	if (args.length > 0 && args[0] !== "help" && !args.some((arg) => arg === "--help" || arg === "-h")) return null;
	return `${args[0] === "transcript" ? transcriptUsage : usage}\n`;
}

/** What to do when no editor answers. A copy without packages downloads its editor: installing them there would add 2 GB for nothing. */
export function howToStart(port: string, repo = path.resolve(import.meta.dir, "../../..")) {
	const start = existsSync(path.join(repo, "node_modules"))
		? `Start it from apps/web with bunx next dev --turbopack -H 127.0.0.1 -p ${port}`
		: `Start it with the bopcut shortcut or ${process.platform === "win32" ? "script\\bopcut.cmd" : "bun script/start-local.mjs"}`;
	return `${start}, then retry. If it runs at another address, pass --url with it.`;
}

/** Renders report progress at most every two seconds, so a shorter stall limit would stop a working job. */
export const minRenderTimeout = 10;

export function parseArgs(args: string[], minRenderSeconds = minRenderTimeout) {
	const [command, ...rest] = args;
	if (!commands.some((supported) => supported === command)) throw new Error(usage);
	if (command === "frames" && rest.some((arg) => /^--(?:state|compare)(?:=|$)/.test(arg))) {
		throw new Error("For historical or comparison frames, open the editor and use frames-request.json.");
	}
	const render = command === "export" || command === "frames" || command === "view";
	const transcript = command === "transcript";
	const { values, positionals } = parse({
		args: joinNegativeValues(rest), allowPositionals: transcript || command === "guide" || command === "look" || command === "call",
		options: {
			"project-id": { type: "string" }, timeout: { type: "string" },
			...(transcript && { lang: { type: "string" }, range: { type: "string" }, last: { type: "string" }, chat: { type: "boolean" } }),
			...(!transcript && command !== "draft-check" && command !== "scorecard" && command !== "voice" && command !== "separate" && command !== "denoise" && command !== "cutout" && command !== "upscale" && command !== "remove-area" && command !== "reverse" && command !== "stabilize" && command !== "image-to-3d" && command !== "auto-rig" && command !== "convert-video" && command !== "join-recording" && command !== "candidates" && command !== "find-media" && command !== "look" && { url: { type: "string" } }),
			...(command === "voice" && { name: { type: "string" }, text: { type: "string" }, "text-file": { type: "string" }, replace: { type: "boolean" }, voice: { type: "string" }, style: { type: "string" }, speed: { type: "string" } }),
			...((command === "separate" || command === "denoise" || command === "cutout" || command === "upscale" || command === "remove-area" || command === "reverse" || command === "stabilize") && { name: { type: "string" }, file: { type: "string" }, media: { type: "string" }, start: { type: "string" }, end: { type: "string" }, replace: { type: "boolean" } }),
			...(command === "denoise" && { strength: { type: "string" }, "noise-start": { type: "string" }, "noise-end": { type: "string" } }),
			...(command === "upscale" && { scale: { type: "string" } }),
			...(command === "remove-area" && { area: { type: "string" }, fill: { type: "string" }, preview: { type: "boolean" }, follow: { type: "string" } }),
			...(command === "reverse" && { mute: { type: "boolean" } }),
			...(command === "stabilize" && { strength: { type: "string" }, "keep-edges": { type: "boolean" } }),
			...(command === "image-to-3d" && { name: { type: "string" }, file: { type: "string" }, media: { type: "string" }, at: { type: "string" }, replace: { type: "boolean" } }),
			...(command === "auto-rig" && { name: { type: "string" }, file: { type: "string" }, media: { type: "string" }, replace: { type: "boolean" } }),
			...(command === "convert-video" && { file: { type: "string" }, replace: { type: "boolean" } }),
			...(command === "join-recording" && { folder: { type: "string" }, file: { type: "string", multiple: true }, "in-order": { type: "boolean" }, plan: { type: "boolean" }, replace: { type: "boolean" } }),
			...(command === "candidates" && { propose: { type: "string" }, media: { type: "string" } }),
			...(command === "find-media" && { query: { type: "string" }, type: { type: "string" }, folder: { type: "string" }, limit: { type: "string" } }),
			...(command === "look" && { at: { type: "string" }, grid: { type: "boolean" }, area: { type: "string" } }),
			...(command === "assemble" && { script: { type: "string" }, plan: { type: "string" }, voices: { type: "string" }, gap: { type: "string" },
				start: { type: "string" }, "caption-preset": { type: "string" }, name: { type: "string" }, submit: { type: "boolean" } }),
			...(render && command !== "view" && { "allow-missing": { type: "boolean" } }),
			...(command === "view" && { from: { type: "string" }, to: { type: "string" }, rows: { type: "string" }, file: { type: "string" } }),
			...(command === "review" && { file: { type: "string" }, pictures: { type: "string" } }),
			...(command === "import" && { file: { type: "string" } }),
			...(command === "call" && { file: { type: "string" }, about: { type: "boolean" } }),
			...(command === "draft" && { file: { type: "string" }, rev: { type: "string" }, label: { type: "string" }, "scene-id": { type: "string" }, "based-on": { type: "string" },
				atomic: { type: "boolean" }, "on-conflict": { type: "string" }, detail: { type: "string" }, json: { type: "boolean" } }),
			...(command === "update-project" && { folder: { type: "string" }, check: { type: "boolean" }, json: { type: "boolean" } }),
			...(command === "draft-check" && {
				from: { type: "string" }, to: { type: "string" }, json: { type: "boolean" }, all: { type: "boolean" },
				position: { type: "string" }, scale: { type: "string" }, rotation: { type: "string" }, opacity: { type: "string" },
				pictures: { type: "boolean" }, "picture-limit": { type: "string" }, "picture-distance": { type: "string" },
				"freeze-seconds": { type: "string" }, "outlier-distance": { type: "string" }, "cut-distance": { type: "string" },
				"text-height": { type: "string" }, "blank-seconds": { type: "string" },
				"close-gaps": { type: "boolean" },
			}),
			...(command === "scorecard" && { against: { type: "string" }, pictures: { type: "boolean" }, usage: { type: "string" }, json: { type: "boolean" } }),
			...(command === "transcript-view" && { media: { type: "string" }, timeline: { type: "boolean" }, from: { type: "string" }, to: { type: "string" }, find: { type: "string" }, "scene-id": { type: "string" }, sounds: { type: "boolean" } }),
			...(command === "words" && { media: { type: "string" }, language: { type: "string" }, again: { type: "boolean" }, json: { type: "boolean" } }),
			...(command === "silence-plan" && { "min-gap": { type: "string" }, pad: { type: "string" }, "keep-fillers": { type: "boolean" },
				"keep-lead": { type: "boolean" }, tail: { type: "boolean" }, "ignore-media": { type: "string" }, "no-audio-check": { type: "boolean" },
				from: { type: "string" }, to: { type: "string" }, "scene-id": { type: "string" },
				// The answer is always JSON; the flag is accepted like on the commands that also print text.
				json: { type: "boolean" } }),
			...(command === "beats" && { media: { type: "string" }, "scene-id": { type: "string" }, json: { type: "boolean" } }),
			...(command === "editor-timeline" && { for: { type: "string" }, "scene-id": { type: "string" } }),
			...(command === "read-timeline" && { "scene-id": { type: "string" }, "track-ids": { type: "string" }, "element-ids": { type: "string" }, json: { type: "boolean" } }),
			...(command === "apply-ops" && { file: { type: "string" }, force: { type: "boolean" }, json: { type: "boolean" } }),
			...(command === "read-changes" && { after: { type: "string" }, json: { type: "boolean" } }),
			...(command === "versions" && { save: { type: "string" }, json: { type: "boolean" } }),
			...(command === "templates" && { group: { type: "string" }, json: { type: "boolean" } }),
			...(command === "clean-takes" && { gap: { type: "string" }, track: { type: "string" }, media: { type: "string" }, take: { type: "string" }, "no-captions": { type: "boolean" }, loudness: { type: "string" }, breath: { type: "string" }, verify: { type: "boolean" }, "no-notes": { type: "boolean" }, json: { type: "boolean" } }),
			...(command === "narration-plan" && { clip: { type: "string" }, "new-media": { type: "string" },
				json: { type: "boolean" }, from: { type: "string" }, to: { type: "string" }, all: { type: "boolean" } }),
			...(command === "export" && { name: { type: "string" }, format: { type: "string" }, start: { type: "string" }, end: { type: "string" }, quality: { type: "string" }, fps: { type: "string" },
				size: { type: "string" }, bitrate: { type: "string" }, loudness: { type: "string" }, preview: { type: "boolean" }, "no-audio": { type: "boolean" }, "scene-id": { type: "string" },
				"gif-width": { type: "string" }, "gif-fps": { type: "string" }, "gif-colors": { type: "string" }, "gif-once": { type: "boolean" }, subtitles: { type: "string" }, pace: { type: "string" } }),
			...(command === "frames" && { times: { type: "string" }, width: { type: "string" }, element: { type: "string", multiple: true }, elements: { type: "string" }, note: { type: "string" }, "scene-id": { type: "string" }, angles: { type: "boolean" }, png: { type: "boolean" }, transparent: { type: "boolean" } }),
		},
	});
	// A conversion stops itself after BOPENCUT_CONVERT_MAX_MINUTES of encoding, counted once it has its turn.
	const seconds = Number(values.timeout ?? (command === "convert-video" || command === "join-recording" ? 86400 : command === "upscale" || command === "remove-area" || command === "reverse" || command === "stabilize" ? 3600 : command === "import" || command === "update-project" || command === "words" || command === "separate" || command === "denoise" || command === "cutout" || command === "image-to-3d" || command === "auto-rig" || command === "call" ? 1800 : render || command === "voice" ? 600 : command === "review" ? 180 : command === "silence-plan" || command === "beats" || command === "draft" ? 120 : command === "transcript" ? 300 : command === "draft-check" && (values.pictures === true || values["close-gaps"] === true) ? 55 :
		command === "scorecard" && values.pictures === true ? 300 : 30));
	if (!Number.isFinite(seconds) || seconds < 0.001 || seconds > 86400) throw new Error("Set --timeout to a positive number of seconds, up to 86400.");
	if (render && !values.file && seconds < minRenderSeconds) throw new Error(`Set --timeout to at least ${minRenderSeconds} seconds for a render.`);
	if (command === "import" && seconds < 1) throw new Error("Set --timeout to at least 1 second for an import.");
	const projectId = values["project-id"];
	const validId = (id: string) => /^[a-zA-Z0-9_-]{1,128}$/.test(id);
	const timeoutMs = Math.round(seconds * 1000);
	if (command === "scorecard") {
		const list = (value: unknown) => typeof value === "string" ? value.split(",").map((id) => id.trim()) : undefined;
		const projects = list(projectId), against = list(values.against);
		if (!projects || !projects.every(validId) || (against && (!against.every(validId) || against.length !== projects.length))) {
			throw new Error("Use scorecard --project-id ID[,ID...] [--against ID[,ID...]] [--pictures] [--usage FILE] [--json]: --against lists one project per --project-id.");
		}
		return { command: "scorecard" as const, projects, ...(against && { against }), pictures: values.pictures === true,
			...(typeof values.usage === "string" && { usage: values.usage }), json: values.json === true, timeoutMs };
	}
	if (projectId !== undefined && !validId(projectId)) throw new Error("Pass a valid project ID to --project-id.");
	if (command === "voice") {
		const text = typeof values.text === "string" ? values.text : undefined;
		const textFile = typeof values["text-file"] === "string" ? values["text-file"] : undefined;
		if (typeof values.name !== "string" || (text === undefined) === (textFile === undefined)) {
			throw new Error("Use voice --name NAME (--text TEXT | --text-file PATH) [--voice VOICE] [--style WORDS] [--speed NUMBER] [--replace] [--timeout SECONDS].");
		}
		return { command: "voice" as const, input: { name: values.name, text, textFile, replace: values.replace === true,
			...(typeof values.voice === "string" && { voice: values.voice }), ...(typeof values.style === "string" && { style: values.style }),
			...(typeof values.speed === "string" && { speed: Number(values.speed) }) }, timeoutMs };
	}
	if (command === "image-to-3d") {
		const file = typeof values.file === "string" ? values.file : undefined;
		const media = typeof values.media === "string" ? values.media : undefined;
		const at = typeof values.at === "string" ? Number(values.at) : undefined;
		if (typeof values.name !== "string" || (file === undefined) === (media === undefined) || (media !== undefined && projectId === undefined) || (at !== undefined && !(at >= 0))) {
			throw new Error("Use image-to-3d --name NAME (--file PATH | --project-id ID --media NAME) [--at SECONDS] [--replace] [--timeout SECONDS].");
		}
		return { command: "image-to-3d" as const, input: { name: values.name, file, projectId, media, at, replace: values.replace === true }, timeoutMs };
	}
	if (command === "auto-rig") {
		const file = typeof values.file === "string" ? values.file : undefined;
		const media = typeof values.media === "string" ? values.media : undefined;
		if (typeof values.name !== "string" || (file === undefined) === (media === undefined) || (media !== undefined && projectId === undefined)) {
			throw new Error("Use auto-rig --name NAME (--file PATH | --project-id ID --media NAME) [--replace] [--timeout SECONDS].");
		}
		return { command: "auto-rig" as const, input: { name: values.name, file, projectId, media, replace: values.replace === true }, timeoutMs };
	}
	if (command === "separate" || command === "denoise" || command === "cutout" || command === "upscale" || command === "remove-area" || command === "reverse" || command === "stabilize") {
		const file = typeof values.file === "string" ? values.file : undefined;
		const media = typeof values.media === "string" ? values.media : undefined;
		const time = (key: "start" | "end" | "noise-start" | "noise-end") => typeof values[key] === "string" ? Number(values[key]) : undefined;
		const start = time("start"), end = time("end");
		const area = typeof values.area === "string" ? values.area.split(",").map((part) => part.trim() === "" ? NaN : Number(part)) : [];
		if (typeof values.name !== "string" || (file === undefined) === (media === undefined) || (media !== undefined && projectId === undefined) ||
			(start !== undefined && !(start >= 0)) || (end !== undefined && !(end > (start ?? 0))) ||
			(command === "remove-area" && !(area.length === 4 && area.every(Number.isFinite)))) {
			throw new Error(`Use ${command} --name NAME (--file PATH | --project-id ID --media NAME)${command === "remove-area" ? " --area X,Y,WIDTH,HEIGHT" : ""} [--start SECONDS] [--end SECONDS]` +
				`${command === "denoise" ? " [--strength light|medium|strong|ai] [--noise-start SECONDS --noise-end SECONDS]" : command === "upscale" ? " [--scale 2|4]" : command === "remove-area" ? " [--fill delogo|background|blur|pixelate] [--preview] [--follow SECONDS]" : command === "reverse" ? " [--mute]" : command === "stabilize" ? " [--strength light|medium|strong] [--keep-edges]" : ""} [--replace] [--timeout SECONDS].`);
		}
		const input = { name: values.name, file, projectId, media, start, end, replace: values.replace === true };
		if (command === "denoise") {
			// The strength and the noise sample are checked by the command itself, with the rest of the input.
			const strength = typeof values.strength === "string" ? values.strength as DenoiseChoice : undefined;
			const noiseStart = time("noise-start"), noiseEnd = time("noise-end");
			return { command: "denoise" as const, input: { ...input, strength, noiseStart, noiseEnd }, timeoutMs };
		}
		// The scale is checked by the command itself.
		if (command === "upscale") return { command: "upscale" as const, input: { ...input, scale: typeof values.scale === "string" ? Number(values.scale) : undefined }, timeoutMs };
		// The area in pixels of the shown picture; the fill is checked by the command itself.
		if (command === "remove-area") {
			const [x, y, width, height] = area;
			return { command: "remove-area" as const, input: { ...input, area: { x, y, width, height }, fill: typeof values.fill === "string" ? values.fill : undefined, ...(values.preview === true && { preview: true }), ...(typeof values.follow === "string" && { follow: Number(values.follow) }) }, timeoutMs };
		}
		// The strength is checked by the command itself.
		if (command === "stabilize") {
			return { command: "stabilize" as const, input: { ...input, strength: typeof values.strength === "string" ? values.strength as StabilizeStrength : undefined, ...(values["keep-edges"] === true && { crop: false }) }, timeoutMs };
		}
		if (command === "reverse") return { command: "reverse" as const, input: { ...input, ...(values.mute === true && { sound: false }) }, timeoutMs };
		return command === "separate" ? { command: "separate" as const, input, timeoutMs } : { command: "cutout" as const, input, timeoutMs };
	}
	if (command === "convert-video") {
		if (typeof values.file !== "string" || !values.file.trim()) {
			throw new Error("Use convert-video --file PATH [--replace] [--timeout SECONDS]: PATH is a video under AGENT_FILES_ROOT.");
		}
		return { command: "convert-video" as const, input: { file: values.file, replace: values.replace === true }, timeoutMs };
	}
	if (command === "join-recording") {
		const folder = typeof values.folder === "string" && values.folder.trim() ? values.folder : undefined;
		const files = Array.isArray(values.file) ? values.file.filter((file): file is string => typeof file === "string") : [];
		if (!folder === !files.length || (values["in-order"] === true && !files.length)) {
			throw new Error("Use join-recording --folder DIR | --file PATH --file PATH... [--in-order] [--plan] [--replace] [--timeout SECONDS]: " +
				"videos under AGENT_FILES_ROOT; --in-order joins the files given, in that order.");
		}
		return {
			command: "join-recording" as const,
			input: { ...(folder ? { folder } : { files }), inOrder: values["in-order"] === true, plan: values.plan === true, replace: values.replace === true },
			timeoutMs,
		};
	}
	if (command === "candidates") {
		if (!projectId) throw new Error("Use candidates --project-id ID [--media NAME] [--propose FILE|-]: without --propose, the candidates and the person's choices; with --media, the moments of that recording.");
		return { command: "candidates" as const, projectId, ...(typeof values.media === "string" && { media: values.media }), ...(typeof values.propose === "string" && { propose: values.propose }), timeoutMs };
	}
	if (command === "find-media") {
		const use = "Use find-media [--query WORDS] [--type video|image|audio|model|building|lut] [--folder PATH] [--limit N]: media files under AGENT_FILES_ROOT, best match first.";
		const text = (value: unknown) => typeof value === "string" ? value : undefined;
		const type = text(values.type);
		if (type !== undefined && type !== "video" && type !== "image" && type !== "audio" && type !== "model" && type !== "building" && type !== "lut") throw new Error(use);
		const limit = values.limit === undefined ? undefined : Number(values.limit);
		if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) throw new Error(use);
		const search: import("../src/candidates/find-media").FindMediaInput = { query: text(values.query), type, folder: text(values.folder), limit };
		return { command: "find-media" as const, search, timeoutMs };
	}
	if (command === "look") {
		const use = "Use look FILE [FILE...] [--at SECOND[,SECOND...]] [--grid] [--area X,Y,WIDTH,HEIGHT] [--project-id ID]: up to 12 pictures and videos (paths under AGENT_FILES_ROOT, or media names with --project-id) in one picture; --at is for the videos.";
		const numbers = (value: unknown) => {
			if (value === undefined) return undefined;
			const list = String(value).split(",").map((each) => (each.trim() ? Number(each) : Number.NaN));
			if (!list.every(Number.isFinite)) throw new Error(use);
			return list;
		};
		if (!positionals.length) throw new Error(use);
		return { command: "look" as const, look: { files: positionals, at: numbers(values.at), grid: values.grid === true, area: numbers(values.area), projectId }, timeoutMs };
	}
	if (command === "draft-check") {
		if (!projectId) throw new Error("Use draft-check --project-id ID [--from SECONDS] [--to SECONDS] [--json] [--all] [--pictures] [--close-gaps].");
		const number = (flag: "from" | "to" | keyof DraftThresholds | "picture-limit" | "picture-distance" | "freeze-seconds" | "outlier-distance" |
			"cut-distance" | "text-height" | "blank-seconds") => {
			const value = values[flag];
			if (value === undefined) return;
			const parsed = Number(value);
			if (!String(value).trim() || !Number.isFinite(parsed) || parsed < 0 || (parsed === 0 && flag !== "from")) {
				throw new Error(`Set --${flag} to ${flag === "from" ? "a nonnegative" : "a positive"} number.`);
			}
			return parsed;
		};
		const from = number("from") ?? 0, to = number("to");
		if (to !== undefined && to <= from) throw new Error("--to must be later than --from.");
		const thresholds: Partial<DraftThresholds> = {};
		for (const property of ["position", "scale", "rotation", "opacity"] as const) {
			const value = number(property);
			if (value !== undefined) thresholds[property] = value;
		}
		const options: Partial<PictureOptions> = {};
		for (const [flag, key] of [["picture-limit", "limit"], ["picture-distance", "distance"],
			["freeze-seconds", "freezeSeconds"], ["outlier-distance", "outlierDistance"], ["cut-distance", "cutDistance"],
			["text-height", "textHeight"], ["blank-seconds", "blankSeconds"]] as const) {
			const value = number(flag);
			if (value === undefined) continue;
			if (values.pictures !== true && !(key === "cutDistance" && values["close-gaps"] === true)) {
				throw new Error(`--${flag} requires --pictures${key === "cutDistance" ? " or --close-gaps" : ""}.`);
			}
			if (key === "limit" && (!Number.isInteger(value) || value > 300)) throw new Error("Set --picture-limit to an integer from 1 to 300.");
			if ((key === "distance" || key === "outlierDistance" || key === "cutDistance" || key === "textHeight") && value > 1) {
				throw new Error(`Set --${flag} to a value at most 1.`);
			}
			options[key] = value;
		}
		const pictures = values.pictures === true ? options : undefined;
		const closeGaps = values["close-gaps"] === true ? { ...(options.cutDistance !== undefined && { cutDistance: options.cutDistance }) } : undefined;
		return { command: "draft-check" as const, projectId, from, to, thresholds, json: values.json === true, all: values.all === true, timeoutMs, pictures,
			...(closeGaps && { closeGaps }) };
	}
	const media = typeof values.media === "string" ? values.media : undefined;
	const part = command === "transcript-view" ? { ...(typeof values.from === "string" && { from: values.from }), ...(typeof values.to === "string" && { to: values.to }),
		...(typeof values.find === "string" && { find: values.find }), ...(typeof values["scene-id"] === "string" && { sceneId: values["scene-id"] }), ...(values.sounds === true && { sounds: "true" }) } : undefined;
	if (part && (!projectId || (media !== undefined && (!media.trim() || values.timeline)) || (part.find !== undefined && media === undefined) || (part.sceneId !== undefined && media !== undefined) || (part.sounds !== undefined && part.find !== undefined) ||
		[part.from, part.to].some((value) => value !== undefined && !(value.trim() && Number(value) >= 0)))) {
		throw new Error("Use transcript-view --project-id ID [--media NAME [--find WORDS] | --timeline [--scene-id ID]] [--from SECONDS] [--to SECONDS] [--sounds].");
	}
	const file = typeof values.file === "string" ? values.file : undefined;
	const rangeView = command === "view" ? parseRangeInput({
		from: typeof values.from === "string" && values.from.trim() ? Number(values.from) : undefined,
		to: typeof values.to === "string" && values.to.trim() ? Number(values.to) : undefined,
		rows: values.rows === undefined ? undefined : Number(values.rows),
	}) : undefined;
	if (rangeView && ((file !== undefined) === !!projectId || file === "")) {
		throw new Error("Use view with either --project-id ID or --file PATH.");
	}
	if (rangeView && file) return { command: "file-view" as const, file, rangeView, timeoutMs };
	if (transcript) {
		const [url] = positionals;
		if (positionals.length !== 1) throw new Error(transcriptUsage);
		if (!isHttpUrl(url)) throw new Error("Pass an http(s) video link.");
		const language = typeof values.lang === "string" ? values.lang : undefined;
		if (language !== undefined && !captionLanguage.test(language)) throw new Error("Pass a caption language code to --lang.");
		let range;
		if (typeof values.range === "string") {
			const parts = values.range.split("-");
			const [start, end] = parts.map(parseTime);
			if (parts.length !== 2 || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
				throw new Error("Pass --range START-END with increasing source times.");
			}
			range = { start, end };
		}
		const last = typeof values.last === "string" ? parseTime(values.last) : undefined;
		if (last !== undefined && (range || !(last >= 1 && last <= MAX_HEARD_SECONDS))) throw new Error("Pass --last T, up to an hour, for the last part of a running live stream, in place of --range.");
		const chat = values.chat === true;
		if (chat && last !== undefined) throw new Error("--last is for what is said. With --chat, pass --range or neither.");
		const request: LinkTranscriptRequest = { url, language, range, last, projectId, ...(chat && { chat }) };
		return { command: "transcript" as const, projectId, timeoutMs, request };
	}
	const server = typeof values.url === "string" ? values.url : process.env.BOPENCUT_URL;
	const url = URL.parse(server ?? "http://127.0.0.1:3000");
	if (!url || !["localhost", "127.0.0.1"].includes(url.hostname) || url.protocol !== "http:" ||
		url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
		throw new Error("Set --url to the local editor origin, for example http://127.0.0.1:3000.");
	}
	if (command === "projects") return { command: "projects" as const, origin: url.origin, timeoutMs };
	if (command === "guide") {
		if (positionals.length > 1) throw new Error("Use guide [TOPIC]: one op, job or list, such as guide cut. Without a topic, it lists them.");
		return { command: "guide" as const, topic: positionals[0], origin: url.origin, timeoutMs };
	}
	if (command === "call") {
		const [tool, ...words] = positionals;
		const { file } = values;
		if (!tool || values.about === true) {
			if (words.length || file !== undefined || (!tool && projectId)) throw new Error("Use call TOOL [--file ARGS.json | --file -] [name=value ...] [--project-id ID] [--timeout SECONDS], call TOOL --about for what one takes, or call for the list.");
			return { command: "call" as const, input: { origin: url.origin, tool, about: true as const }, timeoutMs };
		}
		let text: string | undefined;
		try {
			if (typeof file === "string") text = readFileSync(file === "-" ? 0 : file, "utf8");
		} catch (error) {
			throw new Error(`Could not read ${file === "-" ? "stdin" : String(file)}: ${error instanceof Error ? error.message : String(error)}`);
		}
		readWords(words); // One that is no name=value is told before anything is asked.
		return { command: "call" as const, input: { origin: url.origin, tool, args: text === undefined ? {} : readCall(text), words, given: projectId ? { projectId } : {} }, timeoutMs };
	}
	if (command === "draft") {
		const { file, rev, detail } = values;
		if (!projectId || (typeof file === "string") === (typeof rev === "string") || (detail !== undefined && detail !== "short" && detail !== "full")) {
			throw new Error("Use draft --project-id ID (--file OPS.json | --file - | --rev REV) [--label TEXT] [--based-on SYNCED_AT] [--scene-id ID] [--atomic] [--on-conflict keep|refuse] [--detail full] [--timeout SECONDS]: - reads the ops from stdin; --rev reads the answer to a draft sent before.");
		}
		const at = { origin: url.origin, projectId, ...(detail === "full" && { detail: "full" as const }) };
		if (typeof rev === "string") return { command: "draft" as const, input: { ...at, rev }, timeoutMs };
		let text: string;
		try {
			text = readFileSync(file === "-" ? 0 : String(file), "utf8");
		} catch (error) {
			throw new Error(`Could not read the ops in ${file === "-" ? "stdin" : String(file)}: ${error instanceof Error ? error.message : String(error)}`);
		}
		const draft = readDraft(text, projectId, {
			...(typeof values.label === "string" && { label: values.label }), ...(typeof values["scene-id"] === "string" && { sceneId: values["scene-id"] }),
			...(typeof values["based-on"] === "string" && { basedOn: values["based-on"] }), ...(values.atomic === true && { atomic: true }),
			...(typeof values["on-conflict"] === "string" && { onConflict: values["on-conflict"] }),
		});
		return { command: "draft" as const, input: { ...at, draft }, timeoutMs };
	}
	if (command === "import") {
		// Read here, like apply-ops: the bundle's asset paths stay relative to AGENT_FILES_ROOT.
		if (typeof values.file !== "string" || !values.file.trim()) throw new Error("Use import --file BUNDLE.json [--timeout SECONDS]: a bundle in bundle.json's format.");
		let bundle: unknown;
		try {
			bundle = JSON.parse(readFileSync(values.file, "utf8"));
		} catch (error) {
			throw new Error(`Could not read the bundle in ${values.file}: ${error instanceof Error ? error.message : String(error)}`);
		}
		return { command: "import" as const, bundle, timeoutMs, origin: url.origin };
	}
	if (command === "update-project") {
		if (!projectId || typeof values.folder !== "string" || !values.folder.trim()) throw new Error("Use update-project --project-id ID --folder DIR [--check] [--timeout SECONDS]: replaces the project's files that are newer in DIR (under AGENT_FILES_ROOT); --check only says which.");
		return { command: "update-project" as const, input: { origin: url.origin, projectId, folder: values.folder, check: values.check === true }, timeoutMs };
	}
	if (command === "assemble") {
		const number = (flag: "gap" | "start") => {
			const value = values[flag];
			if (value === undefined) return undefined;
			const parsed = Number(value);
			if (!Number.isFinite(parsed) || parsed < 0 || parsed > 86400) throw new Error(`Set --${flag} to seconds from 0.`);
			return parsed;
		};
		if (typeof values.script !== "string") {
			throw new Error("Use assemble --script FILE [--plan FILE] [--voices FOLDER] [--gap S] [--start S] [--caption-preset NAME] [--name NAME] [--submit --project-id ID].");
		}
		if (values.submit === true && !projectId) throw new Error("Pass --project-id with --submit.");
		return { command: "assemble" as const, timeoutMs, input: {
			script: values.script, gap: number("gap"), start: number("start"),
			...(typeof values.plan === "string" && { plan: values.plan }), ...(typeof values.voices === "string" && { voices: values.voices }),
			...(typeof values["caption-preset"] === "string" && { captionPreset: values["caption-preset"] }), ...(typeof values.name === "string" && { name: values.name }),
			...(values.submit === true && projectId && { submit: { origin: url.origin, projectId } }),
		} };
	}
	if (command === "beats" && (!projectId || (media !== undefined && !media.split(",").some((name) => name.trim())))) {
		throw new Error("Use beats --project-id ID [--media NAME,...] [--scene-id ID]: beats, bars and energy sections of the music on the timeline, or of the named files.");
	}
	if (command === "silence-plan" && !projectId) {
		throw new Error("Use silence-plan --project-id ID [--min-gap SECONDS] [--pad SECONDS] [--keep-fillers] [--keep-lead] [--tail] [--ignore-media NAME,...] [--no-audio-check] [--from SECONDS] [--to SECONDS] [--scene-id ID].");
	}
	if ((command === "mixes" || command === "angles") && !projectId) throw new Error(`Use ${command} --project-id ID.`);
	if (command === "versions" && !projectId) throw new Error("Use versions --project-id ID [--save NAME]: the project's earlier versions; --save keeps it as it is now.");
	// The timeline's small ops, as over MCP (read_timeline, apply_ops, read_changes): needs live sync on the server.
	if ((command === "read-timeline" || command === "apply-ops" || command === "read-changes") && !projectId) {
		throw new Error(`Use ${command} --project-id ID${command === "apply-ops" ? " --file OPS.json [--force]" : command === "read-changes" ? " --after SEQ" : " [--scene-id ID] [--track-ids A,B] [--element-ids A,B]"}.`);
	}
	const timelineQuery = command === "read-timeline" ? {
		...(typeof values["scene-id"] === "string" && { sceneId: values["scene-id"] }),
		...(typeof values["track-ids"] === "string" && { trackIds: values["track-ids"] }),
		...(typeof values["element-ids"] === "string" && { elementIds: values["element-ids"] }),
	} : command === "read-changes" ? (() => {
		if (typeof values.after !== "string" || !/^\d+$/.test(values.after)) throw new Error("Use read-changes --project-id ID --after SEQ (the seq from read-timeline or apply-ops).");
		return { after: values.after };
	})() : undefined;
	let post: { ops: unknown[]; force: boolean } | { name: string } | { media: string; language?: string; again: boolean } | { target: string; sceneId?: string } | Record<string, never> | undefined;
	if (command === "words") {
		if (!projectId || typeof values.media !== "string" || !values.media.trim()) throw new Error("Use words --project-id ID --media NAME [--language CODE] [--again] [--timeout SECONDS].");
		post = { media: values.media, ...(typeof values.language === "string" && { language: values.language }), again: values.again === true };
	}
	if (command === "versions" && typeof values.save === "string") post = { name: values.save };
	if (command === "save-takes") {
		if (!projectId) throw new Error("Use save-takes --project-id ID.");
		post = {};
	}
	if (command === "editor-timeline") {
		if (!projectId || (values.for !== "premiere" && values.for !== "resolve")) throw new Error("Use editor-timeline --project-id ID --for premiere|resolve [--scene-id ID].");
		post = { target: values.for, ...(typeof values["scene-id"] === "string" && { sceneId: values["scene-id"] }) };
	}
	if (command === "apply-ops") {
		if (typeof values.file !== "string" || !values.file.trim()) throw new Error("Use apply-ops --project-id ID --file OPS.json [--force]: a JSON list of ops, or {ops}.");
		let parsed: unknown;
		try {
			parsed = JSON.parse(readFileSync(values.file, "utf8"));
		} catch (error) {
			throw new Error(`Could not read the ops in ${values.file}: ${error instanceof Error ? error.message : String(error)}`);
		}
		const ops = Array.isArray(parsed) ? parsed : (parsed as { ops?: unknown })?.ops;
		if (!Array.isArray(ops) || !ops.length) throw new Error("The ops file holds no ops: a JSON list of ops, or {ops}.");
		post = { ops, force: values.force === true };
	}
	if (command === "clean-takes" && !projectId) {
		throw new Error("Use clean-takes --project-id ID [--gap SECONDS] [--track NAME] [--media NAME,...] [--take LINE=N,...] [--no-captions] [--loudness LUFS|off] [--breath keep|cut] [--verify] [--no-notes].");
	}
	const cleanTakes = command === "clean-takes" ? {
		...(typeof values.gap === "string" && { gap: values.gap }),
		...(typeof values.track === "string" && { track: values.track }),
		...(typeof values.take === "string" && { take: values.take }),
		...(values["no-captions"] === true && { captions: "0" }),
		...(typeof values.loudness === "string" && { loudness: values.loudness }),
		...(typeof values.breath === "string" && { breath: values.breath }),
		...(values.verify === true && { verify: "1" }),
		...(values["no-notes"] === true && { notes: "0" }),
	} : undefined;
	const silence = command === "silence-plan" ? {
		...(typeof values["min-gap"] === "string" && { minGap: values["min-gap"] }),
		...(command === "silence-plan" && typeof values.from === "string" && { from: values.from }),
		...(command === "silence-plan" && typeof values.to === "string" && { to: values.to }),
		...(typeof values["scene-id"] === "string" && { sceneId: values["scene-id"] }),
		...(typeof values.pad === "string" && { pad: values.pad }),
		...(values["keep-fillers"] === true && { fillers: "0" }),
		...(values["keep-lead"] === true && { lead: "0" }),
		...(values.tail === true && { tail: "1" }),
		...(typeof values["ignore-media"] === "string" && { ignore: values["ignore-media"] }),
		...(values["no-audio-check"] === true && { audio: "0" }),
	} : undefined;
	const narration = command === "narration-plan" ? { clip: values.clip, newMedia: values["new-media"],
		json: values.json === true, from: values.from, to: values.to, all: values.all === true } : undefined;
	if (narration && (!projectId || typeof narration.clip !== "string" || !/^[\w-]{1,128}$/.test(narration.clip) ||
		typeof narration.newMedia !== "string" || !/^[\w-]{1,128}$/.test(narration.newMedia))) {
		throw new Error("Use narration-plan --project-id ID --clip CLIP_ID --new-media MEDIA_ID [--json].");
	}
	if (command === "review") {
		if (!projectId || !file?.trim() || (values.pictures !== undefined && values.pictures !== "none")) {
			throw new Error("Use review --project-id ID --file PATH [--pictures none].");
		}
		return { command: "review" as const, projectId, file, pictures: values.pictures !== "none", origin: url.origin,
			timeoutMs: values.timeout === undefined ? undefined : timeoutMs };
	}
	let request: Record<string, unknown> | undefined;
	if (rangeView) request = rangeView;
	const allowMissing = values["allow-missing"] === true;
	if (command === "export") {
		const parsed = parseExportRequest({ rev: "cli", name: values.name, format: values.format, quality: values.quality, fps: values.fps === undefined ? undefined : Number(values.fps), allowMissing,
			size: values.size === undefined ? undefined : Number(values.size), bitrate: values.bitrate === undefined ? undefined : Number(values.bitrate),
			loudness: values.loudness === undefined ? undefined : Number(values.loudness),
			preview: values.preview === true ? true : undefined,
			// --no-audio: a video-only file, like the export panel's audio switch and includeAudio:false.
			includeAudio: values["no-audio"] === true ? false : undefined,
			// --scene-id: another Mix than the one open in the editor (list it with mixes).
			sceneId: values["scene-id"],
			// --start and --end SECONDS: only that part of the timeline.
			start: values.start === undefined ? undefined : Number(values.start), end: values.end === undefined ? undefined : Number(values.end),
			// --format gif: --gif-width, --gif-fps, --gif-colors smaller|better and --gif-once (plays once).
			gif: gifFlags(values),
			// --subtitles srt|vtt: the captions as a subtitle file beside the video.
			subtitles: values.subtitles,
			// --pace gentle|fast: pause after each frame so the computer stays usable, or never.
			pace: values.pace });
		if (!parsed || typeof parsed === "string") throw new Error(parsed ?? "Invalid export.");
		const { rev: _rev, ...options } = parsed;
		request = options;
	}
	if (command === "frames") {
		const times = typeof values.times === "string" ? values.times.split(",").map((time) => time.trim() ? Number(time) : NaN) : undefined;
		const elements = Array.isArray(values.element) || typeof values.elements === "string"
			? [...(Array.isArray(values.element) ? values.element : []), ...(typeof values.elements === "string" ? values.elements.split(",") : [])] : undefined;
		request = parseFrameInput({ times, elements, noteId: values.note, sceneId: values["scene-id"], width: values.width === undefined ? undefined : Number(values.width), angles: values.angles,
			// --png: a picture to keep, at full size; --transparent: a PNG without the canvas background.
			format: values.png || values.transparent ? "png" : undefined, transparent: values.transparent, allowMissing });
	}
	return { command: command as Exclude<Command, "transcript" | "review" | "draft-check" | "scorecard" | "voice" | "separate" | "denoise" | "cutout" | "upscale" | "remove-area" | "reverse" | "stabilize" | "image-to-3d" | "auto-rig" | "convert-video" | "join-recording" | "candidates" | "find-media" | "look">, projectId, timeoutMs, origin: url.origin,
		...(media !== undefined && { media }), ...(request && { request }), ...(narration && { narration }), ...(silence && { silence }), ...(part && { silence: part }), ...(cleanTakes && { silence: cleanTakes }), ...(timelineQuery && { silence: timelineQuery }), ...(command === "templates" && typeof values.group === "string" && { silence: { group: values.group } }), ...(command === "beats" && typeof values["scene-id"] === "string" && { silence: { sceneId: values["scene-id"] } }), ...(post && { post }) }; // silence: query parameters
}

async function transcriptCommand(request: LinkTranscriptRequest, timeoutMs: number) {
	const webDir = path.resolve(import.meta.dir, "..");
	loadEnvLocal(path.join(webDir, ".env.local"));
	const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
	const controller = new AbortController();
	const interrupt = () => controller.abort();
	const deadline = AbortSignal.timeout(timeoutMs);
	const signal = AbortSignal.any([deadline, controller.signal]);
	let stage = "preparing transcript";
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", interrupt);
	try {
		return await linkTranscript(request, { workspace, filesRoot: path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), signal, progress: (next) => {
			stage = next;
			console.error(JSON.stringify({ stage }));
		} });
	} catch (error) {
		if (deadline.aborted) throw new Error(`Timed out while ${stage}. Increase --timeout and retry.`);
		if (controller.signal.aborted) throw new Error(`Interrupted while ${stage}. Retry the command to start again.`);
		throw error;
	} finally {
		process.removeListener("SIGINT", interrupt);
		process.removeListener("SIGTERM", interrupt);
	}
}

export async function main(args: string[], minRenderSeconds = minRenderTimeout) {
	const help = helpText(args);
	if (help) return help;
	const options = parseArgs(args, minRenderSeconds);
	if (options.command === "transcript") return transcriptCommand(options.request, options.timeoutMs);
	if (options.command === "draft-check") {
		const { draftCheckCommand } = await import("./agent-draft-check");
		return draftCheckCommand(options);
	}
	if (options.command === "scorecard") {
		const { scorecardCommand } = await import("./agent-scorecard");
		return scorecardCommand(options);
	}
	if (options.command === "review") {
		const target = new URL("/api/agent/cli/review", options.origin);
		target.searchParams.set("projectId", options.projectId);
		const stop = new AbortController();
		const cancel = () => stop.abort(new Error("Review interrupted."));
		process.on("SIGINT", cancel);
		process.on("SIGTERM", cancel);
		try {
			const response = await fetch(target, { method: "POST", redirect: "error",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ file: options.file, pictures: options.pictures, timeoutMs: options.timeoutMs }),
				signal: options.timeoutMs === undefined ? stop.signal : AbortSignal.any([stop.signal, AbortSignal.timeout(options.timeoutMs + 2000)]) });
			const result = await response.json();
			if (!response.ok) throw new Error(result?.error ?? "Could not review the export.");
			return result;
		} finally {
			process.removeListener("SIGINT", cancel);
			process.removeListener("SIGTERM", cancel);
		}
	}
	if (options.command === "projects") return projectsCommand(options.origin, AbortSignal.timeout(options.timeoutMs));
	if (options.command === "guide") return guideCommand(options.origin, options.topic, AbortSignal.timeout(options.timeoutMs));
	if (options.command === "call") return callCommand(options.input as CallInput, { timeoutMs: options.timeoutMs });
	if (options.command === "draft") return draftCommand(options.input as DraftInput, { timeoutMs: options.timeoutMs });
	if (options.command === "import") {
		// The server waits for the hidden browser's import; Ctrl+C stops it there too.
		const stop = new AbortController();
		const cancel = () => stop.abort(new Error("Import interrupted."));
		process.on("SIGINT", cancel);
		process.on("SIGTERM", cancel);
		try {
			const target = new URL("/api/agent/cli/import", options.origin);
			const response = await fetch(target, { method: "POST", redirect: "error",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ bundle: options.bundle, timeoutMs: options.timeoutMs }),
				signal: AbortSignal.any([stop.signal, AbortSignal.timeout(options.timeoutMs + 10_000)]) }).catch((error) => {
				if (stop.signal.aborted) throw stop.signal.reason;
				throw cannotReach(options.origin, error);
			});
			const result = await response.json().catch(() => null);
			if (!response.ok || !result) throw new Error(result?.error ?? "The server did not answer the import. Start this version of the editor and retry.");
			return result;
		} finally {
			process.removeListener("SIGINT", cancel);
			process.removeListener("SIGTERM", cancel);
		}
	}
	if (options.command === "update-project") {
		const { updateFolderCommand } = await import("../src/agent/update-folder-command");
		const deadline = AbortSignal.timeout(options.timeoutMs);
		return await updateFolderCommand(options.input!, { signal: deadline, onStage: (stage) => console.error(JSON.stringify({ stage })) }).catch((error) => {
			if (deadline.aborted) throw new Error("The update is still running in the editor's server. Run the same command again with a longer --timeout: files already replaced are left alone.");
			throw error;
		});
	}
	if (options.command === "assemble") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		const { assembleCommand } = await import("../src/agent/assemble-command");
		return await assembleCommand(options.input as import("../src/agent/assemble-command").AssembleInput, path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), workspace,
			AbortSignal.timeout(options.timeoutMs));
	}
	if (options.command === "voice") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		const interrupt = new AbortController();
		const deadline = AbortSignal.timeout(options.timeoutMs);
		const stop = () => interrupt.abort(new Error("Interrupted by Ctrl+C."));
		process.on("SIGINT", stop);
		process.on("SIGTERM", stop);
		try {
			const { voiceCommand } = await import("../src/agent/voice");
			return await voiceCommand(options.input, path.resolve(process.env.AGENT_FILES_ROOT ?? workspace),
				AbortSignal.any([interrupt.signal, deadline]));
		} catch (error) {
			if (deadline.aborted) throw new Error("Timed out while making the voice. Increase --timeout and retry; the previous file is unchanged.");
			if (interrupt.signal.aborted) throw new Error("Interrupted while making the voice; the previous file is unchanged.");
			throw error;
		} finally {
			process.removeListener("SIGINT", stop);
			process.removeListener("SIGTERM", stop);
		}
	}
	if (options.command === "separate" || options.command === "denoise" || options.command === "cutout" || options.command === "upscale" || options.command === "remove-area" || options.command === "reverse" || options.command === "stabilize" || options.command === "image-to-3d" || options.command === "auto-rig") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		// Project media are where the editor server keeps them: BOPENCUT_DATA, or workspace/ beside apps/web.
		process.env.BOPENCUT_DATA ??= path.join(webDir, "..", "..", "workspace");
		const interrupt = new AbortController();
		const deadline = AbortSignal.timeout(options.timeoutMs);
		const stop = () => interrupt.abort(new Error("Interrupted by Ctrl+C."));
		process.on("SIGINT", stop);
		process.on("SIGTERM", stop);
		try {
			const filesRoot = path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), signal = AbortSignal.any([interrupt.signal, deadline]);
			if (options.command === "denoise") return await (await import("../src/agent/denoise")).denoiseCommand(options.input, filesRoot, signal);
			if (options.command === "upscale") return await (await import("../src/agent/upscale")).upscaleCommand(options.input, filesRoot, signal);
			if (options.command === "remove-area") return await (await import("../src/agent/remove-area")).removeAreaCommand(options.input, filesRoot, signal);
			if (options.command === "reverse") return await (await import("../src/agent/reverse")).reverseCommand(options.input, filesRoot, signal);
			if (options.command === "stabilize") return await (await import("../src/agent/stabilize")).stabilizeCommand(options.input, filesRoot, signal);
			if (options.command === "image-to-3d") return await (await import("../src/agent/image-to-3d")).imageTo3dCommand(options.input, filesRoot, signal);
			if (options.command === "auto-rig") return await (await import("../src/agent/auto-rig")).autoRigCommand(options.input, filesRoot, signal);
			return options.command === "separate"
				? await (await import("../src/agent/separate")).separateCommand(options.input, filesRoot, signal)
				: await (await import("../src/agent/cutout")).cutoutCommand(options.input, filesRoot, signal);
		} catch (error) {
			const doing = options.command === "separate" ? "separating the voice" : options.command === "denoise" ? "reducing the noise"
				: options.command === "upscale" ? "upscaling" : options.command === "remove-area" ? "removing the area" : options.command === "reverse" ? "reversing the clip" : options.command === "stabilize" ? "steadying the clip" : options.command === "image-to-3d" ? "making the 3D model" : options.command === "auto-rig" ? "adding the skeleton" : "cutting out the subject";
			if (deadline.aborted) throw new Error(`Timed out while ${doing}. Increase --timeout and retry; earlier files are unchanged.`);
			if (interrupt.signal.aborted) throw new Error(`Interrupted while ${doing}; earlier files are unchanged.`);
			throw error;
		} finally {
			process.removeListener("SIGINT", stop);
			process.removeListener("SIGTERM", stop);
		}
	}
	if (options.command === "convert-video") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		const interrupt = new AbortController();
		const deadline = AbortSignal.timeout(options.timeoutMs);
		const stop = () => interrupt.abort(new Error("Interrupted by Ctrl+C."));
		process.on("SIGINT", stop);
		process.on("SIGTERM", stop);
		try {
			const { convertVideoCommand } = await import("../src/agent/convert-video");
			return await convertVideoCommand(options.input, path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), AbortSignal.any([interrupt.signal, deadline]));
		} catch (error) {
			if (deadline.aborted) throw new Error("Timed out while converting the video. Increase --timeout and retry; an earlier conversion is unchanged.");
			if (interrupt.signal.aborted) throw new Error("Interrupted while converting the video; an earlier conversion is unchanged.");
			throw error;
		} finally {
			process.removeListener("SIGINT", stop);
			process.removeListener("SIGTERM", stop);
		}
	}
	if (options.command === "join-recording") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		const interrupt = new AbortController();
		const deadline = AbortSignal.timeout(options.timeoutMs);
		const stop = () => interrupt.abort(new Error("Interrupted by Ctrl+C."));
		process.on("SIGINT", stop);
		process.on("SIGTERM", stop);
		try {
			const { joinRecordingCommand } = await import("../src/agent/join-recording");
			return await joinRecordingCommand(options.input, path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), AbortSignal.any([interrupt.signal, deadline]), {
				onStage: (next) => console.error(JSON.stringify({
					stage: next.doing === "joining" ? `joining recording ${next.index} of ${next.count}` : next.doing === "waiting" ? "waiting for another conversion" : "reading the videos",
				})),
			});
		} catch (error) {
			if (deadline.aborted) throw new Error("Timed out while joining. Recordings joined before it are saved, and an earlier join of the one in progress is unchanged; increase --timeout and retry.");
			if (interrupt.signal.aborted) throw new Error("Interrupted while joining. Recordings joined before it are saved, and an earlier join of the one in progress is unchanged.");
			throw error;
		} finally {
			process.removeListener("SIGINT", stop);
			process.removeListener("SIGTERM", stop);
		}
	}
	if (options.command === "candidates") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		process.env.BOPENCUT_DATA ??= path.join(webDir, "..", "..", "workspace");
		const { candidatesCommand } = await import("../src/candidates/candidates-command");
		return candidatesCommand({ projectId: options.projectId, media: options.media, propose: options.propose }, workspace, path.resolve(process.env.AGENT_FILES_ROOT ?? workspace));
	}
	if (options.command === "find-media") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		const { findMedia } = await import("../src/candidates/find-media");
		return findMedia({ filesRoot: path.resolve(process.env.AGENT_FILES_ROOT ?? workspace), workspace, input: options.search });
	}
	if (options.command === "look") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		process.env.BOPENCUT_DATA ??= path.join(webDir, "..", "..", "workspace");
		const { lookAtMedia, parseLook } = await import("../src/agent/look-media-server");
		const filesRoot = path.resolve(process.env.AGENT_FILES_ROOT ?? workspace);
		const { value } = await lookAtMedia({ input: parseLook(options.look), filesRoot, workspace, signal: AbortSignal.timeout(options.timeoutMs) });
		return { ...value, file: path.join(workspace, value.file) };
	}
	if (options.command === "file-view") {
		const webDir = path.resolve(import.meta.dir, "..");
		loadEnvLocal(path.join(webDir, ".env.local"));
		const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
		const interrupt = new AbortController();
		const deadline = AbortSignal.timeout(options.timeoutMs);
		const stop = () => interrupt.abort(new Error("Interrupted by Ctrl+C."));
		process.on("SIGINT", stop);
		process.on("SIGTERM", stop);
		try {
			const { fileRangeView } = await import("./agent-file-view");
			return await fileRangeView(options.file, options.rangeView, workspace, path.resolve(process.env.AGENT_FILES_ROOT ?? workspace),
				AbortSignal.any([interrupt.signal, deadline]));
		} catch (error) {
			if (deadline.aborted) throw new Error("Timed out while making the file range view. Increase --timeout and retry.");
			interrupt.signal.throwIfAborted();
			if (error instanceof Error && "stderr" in error && typeof error.stderr === "string") {
				throw new Error(`FFmpeg could not read the range: ${error.stderr.trim().split(/\r?\n/).slice(0, 2).join(" ")}`, { cause: error });
			}
			throw error;
		} finally {
			process.removeListener("SIGINT", stop);
			process.removeListener("SIGTERM", stop);
		}
	}
	const { command, projectId, timeoutMs, origin, request } = options;
	const target = new URL(`/api/agent/cli/${request ? "render" : command}`, origin);
	if (projectId) target.searchParams.set("projectId", projectId);
	if (options.media !== undefined) target.searchParams.set("media", options.media);
	for (const [key, value] of Object.entries(options.silence ?? {})) target.searchParams.set(key, value);
	if (options.narration) {
		target.searchParams.set("clip", String(options.narration.clip));
		target.searchParams.set("newMedia", String(options.narration.newMedia));
		target.searchParams.set("format", options.narration.json ? "json" : "text");
		target.searchParams.set("timeoutMs", String(timeoutMs));
		if (options.narration.from !== undefined) target.searchParams.set("from", String(options.narration.from));
		if (options.narration.to !== undefined) target.searchParams.set("to", String(options.narration.to));
		if (options.narration.all) target.searchParams.set("all", "1");
	}
	const interrupt = new AbortController();
	const stop = () => interrupt.abort(new Error("Interrupted by Ctrl+C."));
	if (request) process.on("SIGINT", stop);
	const connection = new AbortController();
	const deadline = request && setTimeout(() => connection.abort(new Error(renderTimeoutMessage(timeoutMs, waitingForRender))), timeoutMs);
	const signal = request ? AbortSignal.any([connection.signal, interrupt.signal]) : AbortSignal.timeout(timeoutMs);
	try {
		const response = await fetch(target, {
			signal, redirect: "error",
			...(request && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ command, request, timeoutMs }) }),
			...(options.post && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.post) }),
		}).catch(() => {
			signal.throwIfAborted();
			throw new Error(`Cannot reach the editor at ${origin}. ${howToStart(target.port || "80")}`);
		});
		if (deadline && response.ok) {
			clearTimeout(deadline);
			const envFile = path.resolve(import.meta.dir, "../.env.local");
			return await runRender(response, { signal: interrupt.signal, timeoutMs,
				launch: (url, profile) => launchBrowser(url, profile, { envFile }) });
		}
		if (response.ok && (command === "transcript-view" || (options.narration && !options.narration.json))) return await response.text();
		const body = await response.json().catch(() => null);
		signal.throwIfAborted();
		if (!response.ok || !body) throw new Error(body?.error ?? "The server did not answer the agent CLI. Start this version of the editor and retry.");
		return body;
	} catch (error) {
		if (signal.aborted && !request) throw new Error("Timed out while reading from the editor. Check the server or increase --timeout.");
		throw error;
	} finally {
		if (deadline) clearTimeout(deadline);
		process.removeListener("SIGINT", stop);
	}
}

export { renderFailed };

if (import.meta.main) {
	try {
		const result = await main(process.argv.slice(2));
		if (typeof result === "string") process.stdout.write(result);
		else console.log(JSON.stringify(result));
		if (typeof result !== "string" && renderFailed(process.argv[2], result)) {
			console.error(String(result.error ?? "No requested frame could be rendered.").replace(/\s+/g, " "));
			process.exitCode = 1;
		}
		const problem = typeof result === "string" ? null : process.argv[2] === "draft" ? draftProblem(result) : process.argv[2] === "call" ? callProblem(result) : null;
		if (problem) {
			console.error(problem);
			process.exitCode = 1;
		}
	} catch (error) {
		const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
		console.error(message);
		if (!["export", "frames", "transcript", "transcript-view", "view", "guide"].includes(process.argv[2])) console.log(JSON.stringify({ error: message }));
		process.exitCode = 1;
	}
}
