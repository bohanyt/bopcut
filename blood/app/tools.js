// The programs of others that the editor runs: FFmpeg (stills, sounds, lengths of files) and yt-dlp (links). One that
// the computer has is taken. On Windows a missing one is fetched from its makers, with its checksum, into the
// editor's own data folder; nothing is installed. Elsewhere the system's own packages have them.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const windows = process.platform === "win32";
const run = promisify(execFile);
/** The build of FFmpeg that the present release takes too when it can't ask for a newer one. */
const FFMPEG = {
	url: "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip",
	sum: "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd",
};
const YTDLP = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
/** Sites change: a yt-dlp that was fetched here is fetched again after so many days. */
const OLD = 14;

const ownTools = (data) => join(data, "tools");

/** The first folder of PATH that has the program. */
function whereIs(name, env = process.env) {
	const file = windows ? `${name}.exe` : name;
	return (env.PATH ?? "").split(delimiter).filter(Boolean).map((folder) => join(folder, file)).find((path) => existsSync(path)) ?? null;
}

/**
 * Lets the programs of `data` be found first, and last those the other editor's installer fetched. A program that comes
 * later is found too: the folders are looked through each time one is started.
 */
export function usePaths(data, env = process.env) {
	const last = windows && env.LOCALAPPDATA ? ["ffmpeg\\bin", "yt-dlp"].map((one) => join(env.LOCALAPPDATA, "bopcut", "tools", one)) : [];
	// Windows writes it "Path", and a copy of its variables has both when one is added.
	const now = env.PATH ?? env.Path ?? "";
	env.PATH = [ownTools(data), now, ...last].filter(Boolean).join(delimiter);
}

/** Fetches a file whose SHA-256 is `sum`. Nothing stays of one that is another. */
export async function fetchFile(url, to, sum) {
	const answer = await fetch(url, { signal: AbortSignal.timeout(15 * 60 * 1000) });
	if (!answer.ok) throw Error(`${new URL(url).host} answered ${answer.status}`);
	const hash = createHash("sha256");
	try {
		await pipeline(
			Readable.fromWeb(answer.body),
			async function* count(parts) {
				for await (const part of parts) {
					hash.update(part);
					yield part;
				}
			},
			createWriteStream(to),
		);
		if (hash.digest("hex") !== sum.toLowerCase()) throw Error(`What ${new URL(url).host} sent is not the file it should be`);
	} catch (error) {
		await rm(to, { force: true });
		throw error;
	}
}

async function getFfmpeg(tools) {
	const work = join(tools, ".ffmpeg");
	await rm(work, { recursive: true, force: true });
	await mkdir(work, { recursive: true });
	try {
		await fetchFile(FFMPEG.url, join(work, "ffmpeg.zip"), FFMPEG.sum);
		// Every Windows 10 and 11 has a tar that reads zip files.
		await run(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", "ffmpeg.zip", "--strip-components=2", "*/bin/ffmpeg.exe", "*/bin/ffprobe.exe"], { cwd: work, windowsHide: true });
		for (const name of ["ffprobe.exe", "ffmpeg.exe"]) await rename(join(work, name), join(tools, name));
	} finally {
		await rm(work, { recursive: true, force: true });
	}
}

async function getYtdlp(tools) {
	const sums = await (await fetch(`${YTDLP}/SHA2-256SUMS`, { signal: AbortSignal.timeout(60000) })).text();
	const [, sum] = /^([\da-f]{64})\s+\*?yt-dlp\.exe\s*$/im.exec(sums) ?? [];
	if (!sum) throw Error("There is no checksum for yt-dlp");
	const part = join(tools, "yt-dlp.exe.part");
	await fetchFile(`${YTDLP}/yt-dlp.exe`, part, sum);
	await rename(part, join(tools, "yt-dlp.exe"));
}

/** Fetches what is missing, one after the other. What can't be fetched now is tried again at the next start. */
export async function getTools(data, say = console.log) {
	const missing = ["ffmpeg", "ffprobe", "yt-dlp"].filter((name) => !whereIs(name));
	if (!windows) {
		if (missing.length) say(`Not on this computer: ${missing.join(", ")}. Install them with the system's packages for stills, sounds and links.`);
		return;
	}
	const tools = ownTools(data);
	await mkdir(tools, { recursive: true });
	for (const name of await readdir(tools)) if (name.endsWith(".part")) await rm(join(tools, name), { force: true });
	const own = await stat(join(tools, "yt-dlp.exe")).catch(() => null);
	const jobs = [];
	if (missing.includes("ffmpeg") || missing.includes("ffprobe")) jobs.push(["FFmpeg", getFfmpeg]);
	if (missing.includes("yt-dlp") || (own && Date.now() - own.mtimeMs > OLD * 86400000)) jobs.push(["yt-dlp", getYtdlp]);
	for (const [name, get] of jobs) {
		try {
			say(`Fetching ${name}.`);
			await get(tools);
			say(`${name} is here.`);
		} catch (error) {
			say(`${name} could not be fetched: ${error.message}. The next start tries again.`);
		}
	}
}
