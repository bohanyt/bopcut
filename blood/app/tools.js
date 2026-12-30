// The programs of others that the editor runs: FFmpeg (stills, sounds, lengths of files) and yt-dlp (links). One that
// the computer has is taken, and nobody is asked. On Windows a missing one is fetched from its makers, with its
// checksum, into the editor's own data folder, but only when the person agreed; nothing is installed. Elsewhere the
// system's own packages have them.
//
// What the person said is in `tools-wanted.json` in the data folder, for the editor and for what installs it:
//   {"ffmpeg": true, "yt-dlp": false}
// true: fetch it, and newer ones later, without asking again. false: they said later, so ask when something needs it.
// A name that is missing, or no file: not asked yet. Nothing is fetched for a name that is not true.
//
//   GET  /tools                   {"ok":true,"tools":[{"id","name","from","bytes","here","can","asked","part","why","needed"}]}
//   POST /tools {"ffmpeg":true}   what the person said; answers the same

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { notLocal } from "../server/agent-http.js";
import { foreign } from "../server/http.js";
import { refuse, say as answer } from "../server/media-http.js";
import { toolIn } from "../web/tool-in.js";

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

/** The first folder of PATH that has the program, or what a variable names in its place. */
function whereIs(name, env) {
	const named = env[`BLOOD_${name.replaceAll("-", "").toUpperCase()}`];
	if (named) return existsSync(named) ? named : null;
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

/** Fetches a file whose SHA-256 is `sum`. Nothing stays of one that is another. `far` hears which part of it is here. */
export async function fetchFile(url, to, sum, far = () => {}) {
	const answer = await fetch(url, { signal: AbortSignal.timeout(15 * 60 * 1000) });
	if (!answer.ok) throw Error(`${new URL(url).host} answered ${answer.status}`);
	const hash = createHash("sha256");
	const all = Number(answer.headers.get("content-length"));
	let here = 0;
	try {
		await pipeline(
			Readable.fromWeb(answer.body),
			async function* count(parts) {
				for await (const part of parts) {
					hash.update(part);
					here += part.length;
					if (all > 0) far(Math.min(1, here / all));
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

async function getFfmpeg(tools, far) {
	const work = join(tools, ".ffmpeg");
	await rm(work, { recursive: true, force: true });
	await mkdir(work, { recursive: true });
	try {
		await fetchFile(FFMPEG.url, join(work, "ffmpeg.zip"), FFMPEG.sum, far);
		// Every Windows 10 and 11 has a tar that reads zip files.
		await run(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", "ffmpeg.zip", "--strip-components=2", "*/bin/ffmpeg.exe", "*/bin/ffprobe.exe"], { cwd: work, windowsHide: true });
		for (const name of ["ffprobe.exe", "ffmpeg.exe"]) await rename(join(work, name), join(tools, name));
	} finally {
		await rm(work, { recursive: true, force: true });
	}
}

async function getYtdlp(tools, far) {
	const sums = await (await fetch(`${YTDLP}/SHA2-256SUMS`, { signal: AbortSignal.timeout(60000) })).text();
	const [, sum] = /^([\da-f]{64})\s+\*?yt-dlp\.exe\s*$/im.exec(sums) ?? [];
	if (!sum) throw Error("There is no checksum for yt-dlp");
	const part = join(tools, "yt-dlp.exe.part");
	await fetchFile(`${YTDLP}/yt-dlp.exe`, part, sum, far);
	await rename(part, join(tools, "yt-dlp.exe"));
}

/** Each tool: whose it is, how much is fetched, and how much room it takes, in bytes. */
const KNOWN = {
	ffmpeg: { name: "FFmpeg", from: "github.com/GyanD", bytes: 105e6, room: 220e6, programs: ["ffmpeg", "ffprobe"], get: getFfmpeg },
	"yt-dlp": { name: "yt-dlp", from: "github.com/yt-dlp", bytes: 24e6, room: 24e6, programs: ["yt-dlp"], get: getYtdlp },
};

/** The tools of one start of the editor. `get` are the functions that fetch, none where nothing can be fetched. */
export class Tools {
	#data;
	#env;
	#get;
	#say;
	/** What is being fetched: `{ part, done }` for each. */
	#coming = new Map();
	/** Why the last try failed. */
	#why = new Map();
	/** What an agent asked for and nobody agreed to yet. */
	#needed = new Set();
	#writing = Promise.resolve();

	constructor({ data, env = process.env, get = windows ? Object.fromEntries(Object.entries(KNOWN).map(([id, tool]) => [id, tool.get])) : {}, say = console.log }) {
		this.#data = data;
		this.#env = env;
		this.#get = get;
		this.#say = say;
	}

	/** Where the page is that asks the person, for what an agent is told. */
	at = "";

	isHere(id) {
		return KNOWN[id].programs.every((name) => whereIs(name, this.#env));
	}

	/** Whether one is being fetched. */
	get busy() {
		return this.#coming.size > 0;
	}

	/** What the person said about each. The file may be written by something else at any time. */
	async #said() {
		try {
			const said = JSON.parse(await readFile(this.#file, "utf8"));
			return said && typeof said === "object" && !Array.isArray(said) ? said : {};
		} catch {
			return {};
		}
	}

	get #file() {
		return join(this.#data, "tools-wanted.json");
	}

	async list() {
		const said = await this.#said();
		return Object.entries(KNOWN).map(([id, { name, from, bytes, room }]) => ({
			id,
			name,
			from,
			bytes,
			room,
			here: this.isHere(id),
			can: !!this.#get[id],
			...(typeof said[id] === "boolean" && { asked: said[id] }),
			...(this.#coming.has(id) && { part: this.#coming.get(id).part }),
			...(this.#why.has(id) && { why: this.#why.get(id) }),
			...(this.#needed.has(id) && !this.isHere(id) && { needed: true }),
		}));
	}

	/** Keeps what the person said, and fetches what they agreed to. `answers` as in the file. */
	async answer(answers) {
		const mine = Object.entries(answers).filter(([id, yes]) => KNOWN[id] && typeof yes === "boolean");
		const write = async () => {
			await mkdir(this.#data, { recursive: true });
			await writeFile(`${this.#file}.part`, `${JSON.stringify({ ...(await this.#said()), ...Object.fromEntries(mine) })}\n`);
			await rename(`${this.#file}.part`, this.#file);
		};
		await (this.#writing = this.#writing.then(write, write));
		for (const [id, yes] of mine) {
			this.#needed.delete(id);
			if (yes && !this.isHere(id)) this.fetch(id);
		}
	}

	/** At the start of the editor: what was agreed to and is not here, and a newer yt-dlp in place of an old one of ours. */
	async start() {
		const folder = ownTools(this.#data);
		for (const name of await readdir(folder).catch(() => [])) if (name.endsWith(".part")) await rm(join(folder, name), { force: true });
		const said = await this.#said();
		const own = await stat(join(folder, "yt-dlp.exe")).catch(() => null);
		for (const id of Object.keys(KNOWN)) if (said[id] === true && (!this.isHere(id) || (id === "yt-dlp" && own && Date.now() - own.mtimeMs > OLD * 86400000))) await this.fetch(id);
	}

	/** Fetches one, once at a time. Answers whether it is here then. */
	fetch(id) {
		if (this.#coming.has(id)) return this.#coming.get(id).done;
		if (!this.#get[id]) return Promise.resolve(false);
		const { name } = KNOWN[id];
		const now = { part: 0 };
		this.#why.delete(id);
		now.done = (async () => {
			try {
				this.#say(`Fetching ${name}.`);
				await mkdir(ownTools(this.#data), { recursive: true });
				await this.#get[id](ownTools(this.#data), (part) => (now.part = part));
				this.#say(`${name} is here.`);
			} catch (error) {
				this.#why.set(id, error.message);
				this.#say(`${name} could not be fetched: ${error.message}.`);
			}
			this.#coming.delete(id);
			return this.isHere(id);
		})();
		this.#coming.set(id, now);
		return now.done;
	}

	/** What a refusal says to an agent when a tool is missing that the person can agree to: who has to do what. */
	async explain(why) {
		const id = toolIn(why);
		if (!id || !this.#get[id] || this.isHere(id)) return why;
		const { name } = KNOWN[id];
		const coming = this.#coming.get(id);
		if (coming) return `${why} ${name} is being fetched, ${Math.floor(coming.part * 100)}% is here: send this again in a minute.`;
		this.#needed.add(id);
		return `${why} The person has to agree to ${name} first: ask them to open ${this.at}/ in the browser and press the button there, then send this again.`;
	}
}

/** The addresses of the tools. Only the editor's own pages may say what the person said. */
export function toolsHandler(tools) {
	return async function handle(request, response) {
		if (new URL(request.url, "http://server").pathname !== "/tools") return false;
		if (notLocal(request)) refuse(response, 403, "call", "Only this computer may ask for this.");
		else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
		else if (request.method === "GET") answer(response, 200, { ok: true, tools: await tools.list() });
		else if (request.method !== "POST") refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" });
		// A browser always says which page it is. An agent does not answer for the person.
		else if (!request.headers.origin) refuse(response, 403, "call", "Only the person can say this, in the editor's own page.");
		else {
			let text = "";
			for await (const part of request) if ((text += part).length > 1000) break;
			let said = null;
			try {
				said = JSON.parse(text);
			} catch {}
			if (!said || typeof said !== "object" || !Object.keys(said).length || !Object.entries(said).every(([id, yes]) => KNOWN[id] && typeof yes === "boolean")) refuse(response, 400, "call", `Send what the person said, as {"ffmpeg":true,"yt-dlp":false}.`);
			else {
				await tools.answer(said);
				answer(response, 200, { ok: true, tools: await tools.list() });
			}
		}
		return true;
	};
}
