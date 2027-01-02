// Cutting people out with a program the person installed, for the pages of this same server on this computer.
//
//   POST {prefix}/{project}/{file}   {"kind":"video","from":4.5,"until":9.5,"rate":30}, or {"kind":"image"}
//                                    200 with the matte as a video, or 202 { ok: true, working: true } after some
//                                    seconds: the same message again waits on. Who does not ask again within half a
//                                    minute has left, and the program is ended
//
// The setting BLOOD_CUTOUT names the program, a path or a command line with quoted parts; BOPENCUT_CUTOUT, the name the
// editor before this one gave it, counts too. It is called as
//
//   PROGRAM --in IN.mp4 --matte MATTE.mp4
//
// and writes a video as long as the first, white where a person is and black elsewhere, with grey for soft edges, of any
// size. IN.mp4 is upright, no larger than 1920 on its longer side and has `rate` pictures a second, the first of them at
// second 0. A picture is sent as a second of video.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { notLocal } from "./agent-http.js";
import { ffprobe } from "./files.js";
import { foreign } from "./http.js";
import { stop } from "./links.js";
import { messageOf, refuse, say } from "./media-http.js";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";

/** The most seconds at once, with two to spare for the edges, and how long the program may take. */
const LONGEST = 1800;
const PATIENCE = 1_800_000;
/** One request waits so long; and so long after the last one nobody waits any more. */
const HOLD = 15_000;
const LEFT = 30_000;
/** How much longer or shorter than the video a matte can be, in seconds. */
const OFF = 0.1;

/** The words of a command line; what stands in quotes is one. A path with spaces that is there is one too. */
export function commandOf(written = "") {
	const line = written.trim();
	if (!line || existsSync(line)) return line ? [line] : [];
	return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, a, b, c]) => a ?? b ?? c);
}

export const ownCutout = (env = process.env) => commandOf(env.BLOOD_CUTOUT || env.BOPENCUT_CUTOUT);

/** What FFmpeg is started with to write IN.mp4. */
export function inputFor(path, to, { kind, from, until, rate }) {
	const less = "min(1,1920/max(iw*sar,ih))";
	const upright = `scale='trunc(iw*sar*${less}/2)*2':'trunc(ih*${less}/2)*2',setsar=1`;
	const written = ["-an", "-sn", "-dn", "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p", to];
	if (kind === "image") return ["-v", "error", "-nostdin", "-y", "-loop", "1", "-framerate", "25", "-t", "1", ...ONLY_MEDIA, "-i", path, "-map", "0:v:0", "-vf", upright, ...written];
	// `from` is a second of the file's own clock, which may begin at another one than 0.
	return ["-v", "error", "-nostdin", "-y", "-seek_timestamp", "1", "-ss", from.toFixed(6), "-t", (until - from).toFixed(6), ...ONLY_MEDIA, "-i", path, "-map", "0:v:0", "-vf", `${upright},fps=${rate}:start_time=0`, ...written];
}

export function run([command, ...words], { signal, missing, patience = PATIENCE }) {
	return new Promise((done, fail) => {
		const child = spawn(command, words, { windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "ignore", "pipe"] });
		let said = "";
		let late = false;
		const end = () => stop(child);
		const timer = setTimeout(() => ((late = true), end()), patience);
		signal.addEventListener("abort", end, { once: true });
		if (signal.aborted) end();
		child.stderr.setEncoding("utf8").on("data", (text) => {
			said = (said + text).slice(-4000);
		});
		const over = (next) => {
			clearTimeout(timer);
			signal.removeEventListener("abort", end);
			next();
		};
		child.on("error", (error) => over(() => fail(new Refusal("call", error.code === "ENOENT" ? missing : `${missing} (${error.code})`))));
		child.on("close", (code) =>
			over(() => {
				if (signal.aborted) fail(new Refusal("call", "It was stopped."));
				else if (late) fail(new Refusal("call", `The program took longer than ${Math.round(patience / 60000)} minutes.`));
				else if (code !== 0) fail(new Refusal("call", `${said.trim().split(/\r?\n/).at(-1)?.slice(0, 300) || `it ended with ${code}`}`));
				else done();
			}),
		);
	});
}

/** Has the program make the matte in `folder`. Answers its path. */
async function matteOf(path, folder, asked, { command, ffmpeg, signal, patience }) {
	const [input, matte] = [join(folder, "in.mp4"), join(folder, "matte.mp4")];
	await run([ffmpeg, ...inputFor(path, input, asked)], { signal, missing: "FFmpeg is not installed." }).catch((error) => {
		throw new Refusal("call", `The clip can't be handed to the program: ${error.message}`);
	});
	await run([...command, "--in", input, "--matte", matte], { signal, patience, missing: `The program for cutouts is not there: ${command[0]}` }).catch((error) => {
		throw new Refusal("call", `The program for cutouts failed: ${error.message}`);
	});
	if (!(await stat(matte).catch(() => null))?.size) throw new Refusal("call", "The program for cutouts wrote no matte.");
	const [given, made] = await Promise.all([ffprobe(input), ffprobe(matte)]);
	if (given && made && Math.abs(given.duration - made.duration) > OFF) throw new Refusal("call", `The matte is ${made.duration} s long and the video ${given.duration} s, so it would not line up.`);
	return matte;
}

/** Answers a function `(request, response)` that answers true when the request was for a matte, with `close()`. */
export function matteHandler(agents, { prefix = "/matte", command = ownCutout(), ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", hold = HOLD, left = LEFT, patience = PATIENCE } = {}) {
	const { files, outside = files.outside } = agents;
	const base = prefix.replace(/\/+$/, "");
	/** What runs or waits to be fetched, by what was asked. */
	const jobs = new Map();
	/** One program at a time: it fills a graphics card. */
	let line = Promise.resolve();

	function begin(key, path, asked) {
		const job = { ending: new AbortController(), waits: 0, timer: null };
		jobs.set(key, job);
		const { signal } = job.ending;
		job.done = (line = line.then(async () => {
			const folder = (job.folder = await mkdtemp(join(tmpdir(), "matte-")));
			try {
				if (signal.aborted) throw new Refusal("call", "It was stopped.");
				return { matte: await matteOf(path, folder, asked, { command, ffmpeg, signal, patience }) };
			} catch (error) {
				return { error };
			}
		}));
		return job;
	}
	async function drop(key, job) {
		clearTimeout(job.timer);
		if (jobs.get(key) === job) jobs.delete(key);
		job.ending.abort();
		await job.done;
		await rm(job.folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
	}

	async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
		const no = (...why) => {
			refuse(response, ...why);
			return true;
		};
		try {
			if (notLocal(request)) return no(403, "call", "Only programs on this computer may ask for this.");
			if (foreign(request)) return no(403, "call", "Only this editor's own pages may ask for this.");
			if (request.method !== "POST") return no(405, "call", "Send POST.", { allow: "POST" });
			if (!command.length) return no(422, "call", "No program that finds people is installed here. The setting BLOOD_CUTOUT names it.");
			const [project, id, ...more] = pathname.slice(base.length + 1).split("/").map(decodeURIComponent);
			if (!project || !id || more.length) return no(404, "gone", `There is nothing at this address. It is ${base}/PROJECT/FILE.`);
			const { kind = "video", from = 0, until = 0, rate = 30 } = await messageOf(request, response);
			if (kind !== "image" && !([from, until, rate].every(Number.isFinite) && from >= 0 && until > from && until - from <= LONGEST + 2 && rate >= 1 && rate <= 60)) return no(400, "call", `"from" and "until" are seconds of the file, at most ${LONGEST} apart, and "rate" the pictures a second, 60 at most.`);
			const bin = outside.kept(project, "media");
			const file = (Array.isArray(bin?.files) ? bin.files : []).find((one) => one.id === id);
			if (!file) return no(404, "missing", "There is no such file in this project.");
			if (files.gone({ files: [file] }).length) return no(404, "missing", `"${file.name}" is not where it was.`);
			const path = await files.find(project, file.path).catch((error) => {
				if (error?.name !== "Refusal") throw error;
				return null;
			});
			if (!path) return no(403, "closed", `"${file.name}" lies outside the folders that are opened.`);
			const asked = kind === "image" ? { kind } : { kind: "video", from, until, rate };
			const key = createHash("sha256").update(JSON.stringify([path, asked])).digest("hex");
			const job = jobs.get(key) ?? begin(key, path, asked);
			clearTimeout(job.timer);
			job.waits += 1;
			let timer;
			const over = await Promise.race([job.done, new Promise((late) => (timer = setTimeout(late, hold))), new Promise((gone) => response.once("close", gone))]);
			clearTimeout(timer);
			job.waits -= 1;
			if (over?.matte && !response.destroyed) {
				response.writeHead(200, { "content-type": "video/mp4", "content-length": (await stat(over.matte)).size, "cache-control": "no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" });
				await pipeline(createReadStream(over.matte), response);
				await drop(key, job);
			} else if (over?.error) {
				await drop(key, job);
				if (over.error.name !== "Refusal") throw over.error;
				return no(422, "call", over.error.message);
			} else {
				if (!job.waits) (job.timer = setTimeout(() => void drop(key, job), left)).unref?.();
				if (!response.destroyed) say(response, 202, { ok: true, working: true });
			}
		} catch (error) {
			if (response.headersSent) response.destroy();
			else if (error instanceof URIError) refuse(response, 400, "call", "The address can't be read.");
			else if (error?.name === "Refusal") refuse(response, error.status ?? 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `The cutout can't be made now (${error?.code ?? "unknown"}).`);
		}
		return true;
	}
	/** Whether a matte is being made, or waits to be fetched. */
	handle.busy = () => jobs.size > 0;
	handle.close = () => Promise.all([...jobs].map(([key, job]) => drop(key, job)));
	return handle;
}
