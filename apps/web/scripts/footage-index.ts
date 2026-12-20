// Index a long recording from cheap signals and list the windows worth a closer look (see AGENT.md).
// The signals are read in one ffmpeg pass and kept per file content in AGENT_WORKSPACE/footage-index/,
// so a second run (other options, more windows) reads nothing again.
//
// bun apps/web/scripts/footage-index.ts --file PATH [--words WORDS.json] [--top 12] [--scene 0.35]
//   [--pre 4] [--post 3] [--gap 6] [--max 45] [--keywords a,b] [--sheets] [--keyframes] [--hwaccel cuda] [--json] [--fresh]
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadEnvLocal } from "./retrieval-cli";
import { commandFromSetting } from "../src/retrieval/server";
import { inBackground } from "../src/services/jobs/background";
import { parseSourceWords } from "../src/media/words";
import { fingerprintFile } from "../src/agent/asset-fingerprint";
import { type FootageSignals, footageWindows, formatWindows, parseMomentaryLoudness, parseSceneScores, windowCoverage } from "../src/agent/footage-index";

/** Bumped when the stored signals change shape or meaning. */
const INDEX_VERSION = 1;
/** Scene changes are stored from this score up, so a run with a higher --scene reuses the index. */
const STORED_SCENE_THRESHOLD = 0.2;

export function parseIndexArgs(argv: string[]) {
	const { values } = parseArgs({
		args: argv, allowPositionals: false,
		options: {
			file: { type: "string" }, words: { type: "string" }, top: { type: "string" }, scene: { type: "string" }, pre: { type: "string" },
			post: { type: "string" }, gap: { type: "string" }, max: { type: "string" }, keywords: { type: "string" }, sheets: { type: "boolean" },
			hwaccel: { type: "string" }, json: { type: "boolean" }, fresh: { type: "boolean" }, keyframes: { type: "boolean" },
		},
	});
	if (!values.file?.trim()) throw new Error("Pass --file: the recording to index (a path, or one under AGENT_FILES_ROOT).");
	const number = (flag: "top" | "scene" | "pre" | "post" | "gap" | "max", min: number, max: number) => {
		const raw = values[flag];
		if (raw === undefined) return undefined;
		const value = Number(raw);
		if (!Number.isFinite(value) || value < min || value > max) throw new Error(`--${flag} must be a number from ${min} to ${max}.`);
		return value;
	};
	if (values.hwaccel !== undefined && !/^[a-z0-9_]{1,16}$/.test(values.hwaccel)) throw new Error("--hwaccel takes an ffmpeg hardware decoder name such as cuda.");
	return {
		file: values.file.trim(), words: values.words, top: Math.round(number("top", 1, 200) ?? 12), sheets: values.sheets === true,
		hwaccel: values.hwaccel, json: values.json === true, fresh: values.fresh === true,
		// Frames other frames do not refer to are skipped (half the decoding, the same cuts); --keyframes reads
		// keyframes only, a quick and coarse pass that misses cuts between them.
		decode: (values.keyframes ? "nokey" : "noref") as Decode,
		window: {
			sceneThreshold: Math.max(STORED_SCENE_THRESHOLD, number("scene", 0.05, 1) ?? 0.35), pre: number("pre", 0, 60), post: number("post", 0, 60),
			gap: number("gap", 0.5, 120), maxLength: number("max", 3, 600),
			keywords: values.keywords ? values.keywords.split(",").map((word) => word.trim()).filter(Boolean) : undefined,
		},
	};
}

function run(command: string[]): Promise<{ code: number | null; err: string }> {
	return new Promise((resolve, reject) => {
		const child = inBackground(spawn(command[0], command.slice(1), { stdio: ["ignore", "ignore", "pipe"], windowsHide: true }));
		let err = "";
		child.stderr.on("data", (chunk) => { err += chunk; });
		child.once("error", reject);
		child.once("close", (code) => resolve({ code, err }));
	});
}

/** Duration and which streams the file has, from ffmpeg's own listing. */
export function probeListing(stderr: string): { duration: number; video: boolean; audio: boolean } {
	const time = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
	return {
		duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0,
		video: /Stream #\d+:\d+[^\n]*: Video: (?!mjpeg|png)/.test(stderr),
		audio: /Stream #\d+:\d+[^\n]*: Audio:/.test(stderr),
	};
}

export type Decode = "noref" | "nokey";
type StoredSignals = Omit<FootageSignals, "words"> & { video: boolean; decode: Decode };

async function readSignals(ffmpeg: string[], file: string, decode: Decode, hwaccel?: string): Promise<StoredSignals> {
	const listing = probeListing((await run([...ffmpeg, "-hide_banner", "-i", file])).err);
	if (!listing.video && !listing.audio) throw new Error("The file has no picture or sound ffmpeg can read.");
	const chains: string[] = [], maps: string[] = [];
	if (listing.video) {
		chains.push(`[0:v:0]scale=256:-2,select='gt(scene\\,${STORED_SCENE_THRESHOLD})',metadata=print[v]`);
		maps.push("-map", "[v]", "-f", "null", "-");
	}
	if (listing.audio) {
		chains.push("[0:a:0]ebur128=framelog=info[a]");
		maps.push("-map", "[a]", "-f", "null", "-");
	}
	const result = await run([...ffmpeg, "-hide_banner", "-nostats", ...(listing.video ? ["-skip_frame:v", decode, ...(hwaccel ? ["-hwaccel", hwaccel] : [])] : []), "-i", file, "-filter_complex", chains.join(";"), ...maps]);
	if (result.code !== 0) throw new Error(`ffmpeg could not read the file: ${result.err.trim().split(/\r?\n/).slice(-2).join(" ")}`);
	return { duration: listing.duration, video: listing.video, decode, scenes: listing.video ? parseSceneScores(result.err) : [], loudness: listing.audio ? parseMomentaryLoudness(result.err) : null };
}

/**
 * The recording's signals: from the index kept for its content, or read now (one ffmpeg pass over
 * `input`, a path or an http URL) and kept. An index read from every reference frame also serves a
 * keyframes-only request, not the other way round.
 */
export async function indexSignals({ ffmpeg, input, name, fingerprint, workspace, decode, hwaccel, fresh = false }: {
	ffmpeg: string[]; input: string; name: string; fingerprint: string; workspace: string; decode: Decode; hwaccel?: string; fresh?: boolean;
}): Promise<{ signals: StoredSignals; reused: boolean }> {
	const dir = path.join(workspace, "footage-index");
	const cacheFile = path.join(dir, `${fingerprint.replace(/[^a-z0-9]/gi, "-")}.json`);
	const cached = fresh ? null : await fs.readFile(cacheFile, "utf8").then((text) => JSON.parse(text)).catch(() => null) as
		({ version: number } & StoredSignals) | null;
	if (cached?.version === INDEX_VERSION && (cached.decode === decode || cached.decode === "noref")) return { signals: cached, reused: true };
	const signals = await readSignals(ffmpeg, input, decode, hwaccel);
	await fs.mkdir(dir, { recursive: true });
	await fs.writeFile(cacheFile, JSON.stringify({ version: INDEX_VERSION, file: name, fingerprint, ...signals }));
	return { signals, reused: false };
}

async function main() {
	const options = parseIndexArgs(process.argv.slice(2));
	const webDir = path.resolve(import.meta.dir, "..");
	loadEnvLocal(path.join(webDir, ".env.local"));
	const workspace = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(webDir, "..", "..", "workspace"));
	const root = path.resolve(process.env.AGENT_FILES_ROOT ?? workspace);
	const file = path.isAbsolute(options.file) ? options.file : path.resolve(root, options.file);
	await fs.access(file).catch(() => { throw new Error(`No file at ${file}.`); });
	const ffmpeg = commandFromSetting(process.env.BOPENCUT_FFMPEG, "ffmpeg");
	const fingerprint = await fingerprintFile(file);
	const dir = path.join(workspace, "footage-index");
	const started = performance.now();
	const { signals, reused } = await indexSignals({ ffmpeg, input: file, name: path.basename(file), fingerprint, workspace, decode: options.decode, hwaccel: options.hwaccel, fresh: options.fresh });
	let words = null;
	if (options.words) {
		words = parseSourceWords(JSON.parse(await fs.readFile(path.isAbsolute(options.words) ? options.words : path.resolve(root, options.words), "utf8")));
		if (!words) throw new Error("--words must be a JSON list of {text, start, end} in seconds.");
	}
	const all = footageWindows({ duration: signals.duration, scenes: signals.scenes, loudness: signals.loudness, words }, options.window);
	const windows = all.slice(0, options.top);
	// Contact sheets of the top windows for a closer (vision) look: four frames across each window.
	const sheets = new Map<number, string>();
	if (options.sheets && signals.video) {
		const sheetDir = path.join(dir, fingerprint.replace(/[^a-z0-9]/gi, "-"));
		await fs.mkdir(sheetDir, { recursive: true });
		for (const [index, window] of windows.entries()) {
			const out = path.join(sheetDir, `window-${index + 1}.jpg`);
			const length = Math.max(0.5, window.end - window.start);
			const made = await run([...ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-ss", String(window.start), "-t", String(length), "-i", file,
				"-vf", `fps=${(4 / length).toFixed(4)},scale=320:-2,tile=4x1`, "-frames:v", "1", out]);
			if (made.code === 0) sheets.set(index, path.relative(workspace, out).replace(/\\/g, "/"));
		}
	}
	const summary = {
		file: path.basename(file), fingerprint, duration: signals.duration, decode: signals.decode, reusedIndex: reused, seconds: Math.round(performance.now() - started) / 1000,
		signals: { scenes: signals.scenes.length, loudness: signals.loudness ? signals.loudness.values.length : 0, words: words?.length ?? 0 },
		windowsFound: all.length, coverage: windowCoverage(windows, signals.duration), sheetsWritten: sheets.size,
	};
	if (options.json) console.log(JSON.stringify({ ...summary, windows: windows.map((window, index) => ({ ...window, ...(sheets.has(index) ? { sheet: sheets.get(index) } : {}) })) }));
	else {
		console.log(formatWindows(windows));
		console.log(JSON.stringify(summary));
	}
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
}
