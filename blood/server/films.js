// Makes the file of a project while no person is there, for an agent's `export.video` (agents.js). A film is drawn and
// written by a page, as when a person exports it. So the project is opened in a browser nobody sees, Chrome or Edge as
// they are on the computer, and the page makes the file, looks through it and sends both here (web/unattended.js).
// Where there is no such browser, a page that has the project open is asked.
//
//   GET  {prefix}/JOB    what to make: { ok: true, project, scene, plan, text }. `plan` is the answer of `export.plan`
//                        and `text` the project as it was when the agent asked. The first page that asks gets it
//   POST {prefix}/JOB    { "part": 0.35 } every few seconds, { "done": { found, notes } } after the file, or
//                        { "failed": "…" }. 410 when nobody waits for it any more: the page stops
//   PUT  {prefix}/JOB    the bytes of the file. They go into the project's folder `exports`
//
// The setting BLOOD_BROWSER names another browser, a path or a command line with quoted parts; BOPENCUT_BROWSER, the
// name the editor before this one gave it, counts too.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, mkdtemp, rename, rm, stat, statfs } from "node:fs/promises";
import { constants, setPriority, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { notLocal } from "./agent-http.js";
import { whyNotWritten } from "./disk.js";
import { ffprobe } from "./files.js";
import { foreign } from "./http.js";
import { stop } from "./links.js";
import { lookAt } from "./look.js";
import { commandOf } from "./matte-http.js";
import { messageOf, refuse, say, store } from "./media-http.js";
import { Refusal } from "./refusal.js";

/** How long a browser may take to open the project, and how long a page may say nothing. Milliseconds. */
const OPENS = 120_000;
const QUIET = 180_000;
/** An open page that can make a film takes it at once. */
const TAKES = 8_000;
/** What stays free on the disk. */
const SPARE = 256 * 1024 * 1024;
const NOWHERE = "No Chrome or Edge was found on this computer, and the project is open in no page. Ask the person to open it and press Export, at the top, or to install Chrome.";

/** The browser of this computer as a command line, or an empty one. */
export function ownBrowser(env = process.env, { platform = process.platform, isThere = existsSync } = {}) {
	const named = commandOf(env.BLOOD_BROWSER || env.BOPENCUT_BROWSER);
	if (named.length) return named;
	let places;
	if (platform === "win32") {
		const kinds = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "Chromium\\Application\\chrome.exe"];
		const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean);
		places = kinds.flatMap((kind) => roots.map((root) => `${root}\\${kind}`));
	} else if (platform === "darwin") places = ["Google Chrome", "Microsoft Edge", "Chromium"].map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`);
	else {
		const names = ["google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable", "chromium", "chromium-browser"];
		places = names.flatMap((name) => (env.PATH ?? "").split(delimiter).filter(Boolean).map((folder) => join(folder, name)));
	}
	const found = places.find((place) => isThere(place));
	return found ? [found] : [];
}

/**
 * Opens `address` in a browser without a window, with a folder of its own that goes with it: the person's own browser,
 * its pages and its sign-ins are not touched. Answers `{ over, end() }`; `over` resolves with why it ended by itself.
 */
async function openHidden([program, ...words], address) {
	const folder = await mkdtemp(join(tmpdir(), "film-"));
	const quiet = ["--headless=new", "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--disable-component-update"];
	// Nobody looks at the page, and it has to go on all the same.
	const awake = ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"];
	const draws = ["--enable-unsafe-webgpu", "--enable-unsafe-swiftshader", "--force_high_performance_gpu"];
	const child = spawn(program, [...words, ...quiet, ...awake, ...draws, "--window-size=1100,720", `--user-data-dir=${folder}`, address], { windowsHide: true, detached: process.platform !== "win32", stdio: "ignore" });
	try {
		// The person's own work comes first.
		if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
	} catch {
		// Then it runs as any other program.
	}
	const gone = new Promise((done) => {
		child.once("error", (error) => done(error.code ?? error.message));
		child.once("exit", (code, signal) => done(code ?? signal));
	});
	return {
		over: gone,
		async end() {
			stop(child);
			await Promise.race([gone, new Promise((late) => setTimeout(late, 5000))]);
			await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
		},
	};
}

export class Films {
	#jobs = new Map();
	/** One film at a time: each takes all of the graphics card. */
	#line = Promise.resolve();

	/** `tell(project, head)` tells the pages of a project something (room.js). */
	constructor({ root, tell = () => {}, browser = ownBrowser(), open = openHidden, opens = OPENS, quiet = QUIET, takes = TAKES }) {
		Object.assign(this, { root, tell, browser, open, opens, quiet, takes });
		/** Where this server has its pages, as "http://127.0.0.1:3127". Who serves them says so. */
		this.at = "";
	}

	get busy() {
		return this.#jobs.size > 0;
	}

	/**
	 * Makes the file `plan` tells of, from the project `text`. Answers `{ path, bytes, found, notes }`; `found` is what is
	 * in the file and not as on the timeline (web/sources/look.js). `signal` stops it, `told({ part, left })` is how far it is.
	 */
	make({ project, scene, plan, text }, { signal = null, told = () => {} } = {}) {
		if (!this.at) throw new Refusal("call", "No page can be opened from here, and a page makes the film. Start the editor itself, or ask the person to press Export, at the top.");
		const turn = this.#line.then(() => this.#made({ project, scene, plan, text, signal, told }));
		this.#line = turn.catch(() => {});
		return turn;
	}

	async #made({ signal, told, ...asked }) {
		if (signal?.aborted) throw signal.reason;
		const id = randomUUID();
		const job = { ...asked, id, told, began: Date.now(), heard: Date.now(), taken: false, file: null };
		const over = new Promise((done, fail) => Object.assign(job, { done, fail }));
		// It may fail before anybody waits for it.
		over.catch(() => {});
		const halt = () => job.fail(signal.reason);
		signal?.addEventListener("abort", halt, { once: true });
		const watch = setInterval(() => {
			const still = Date.now() - job.heard;
			if (!job.taken && !this.browser.length && still > this.takes) job.fail(new Refusal("call", NOWHERE));
			else if (!job.taken && still > this.opens) job.fail(new Refusal("call", "The browser did not open the project in time. Send it again, or ask the person to press Export, at the top."));
			else if (job.taken && still > this.quiet) job.fail(new Refusal("call", "The page that made the film stopped answering. Send it again, or ask the person to press Export, at the top."));
		}, 1000);
		watch.unref?.();
		this.#jobs.set(id, job);
		let page = null;
		try {
			if (this.browser.length) {
				page = await this.open(this.browser, `${this.at}/web/?${new URLSearchParams({ shared: job.project, film: id })}`);
				page.over.then((why) => job.fail(new Refusal("call", `The browser that made the film ended by itself (${why}). Send it again, or ask the person to press Export, at the top.`)));
			} else this.tell(job.project, { e: "asks", got: { film: id } });
			return await over;
		} finally {
			clearInterval(watch);
			signal?.removeEventListener("abort", halt);
			this.#jobs.delete(id);
			await page?.end();
			if (job.part) await rm(job.part, { force: true }).catch(() => {});
		}
	}

	/** Takes the bytes of a film to a file of its own. One of the same name stays, and this one gets a number. */
	async #take(request, job) {
		const folder = `${this.root}/${job.project}/exports`;
		await mkdir(folder, { recursive: true });
		const { bavail, bsize } = await statfs(folder);
		if (Number(request.headers["content-length"] ?? 0) > bavail * bsize - SPARE) throw new Refusal("call", "There is not enough room on the disk for this file.");
		job.part = `${folder}/.film-${job.id}.part`;
		await store(request, job.part);
		const name = job.plan.file;
		const at = name.lastIndexOf(".");
		for (let count = 1; ; count += 1) {
			const path = `${folder}/${name.slice(0, at)}${count > 1 ? ` ${count}` : ""}${name.slice(at)}`;
			try {
				// A second name fails where there is one already, which a change of the name doesn't.
				await link(job.part, path);
			} catch (error) {
				if (error.code === "EEXIST") continue;
				// Some drives have no second names.
				if (existsSync(path)) continue;
				await rename(job.part, path);
			}
			await rm(job.part, { force: true }).catch(() => {});
			job.part = null;
			return path;
		}
	}

	async answer(request, response, id) {
		const job = this.#jobs.get(id);
		if (!job) return refuse(response, 410, "gone", "Nobody waits for this film any more.");
		if (request.method === "GET") {
			if (job.taken) return refuse(response, 409, "call", "Another page makes this film.");
			Object.assign(job, { taken: true, heard: Date.now() });
			const { project, scene, plan, text } = job;
			return say(response, 200, { ok: true, project, scene, plan, text: Buffer.from(text).toString("utf8") });
		}
		job.heard = Date.now();
		if (request.method === "PUT") {
			// A large file says nothing else while it comes.
			const beat = setInterval(() => (job.heard = Date.now()), 5000);
			try {
				job.file = await this.#take(request, job);
			} finally {
				clearInterval(beat);
			}
			return say(response, 200, { ok: true });
		}
		const { part, failed, done } = await messageOf(request, response);
		if (typeof failed === "string") job.fail(new Refusal("call", `The film could not be made: ${failed.trim().replace(/\.$/, "")}.`));
		else if (done && job.file) job.done({ path: job.file, bytes: (await stat(job.file)).size, found: Array.isArray(done.found) ? done.found : [], notes: Array.isArray(done.notes) ? done.notes : [] });
		else if (part >= 0 && part <= 1) {
			const gone = (Date.now() - job.began) / 1000;
			job.told({ part, ...(part > 0.05 && { left: (gone * (1 - part)) / part }) });
		}
		say(response, 200, { ok: true });
	}
}

const plain = (x) => String(Math.round(x * 100) / 100);
/** What the look through a film finds that the timeline has too: black, and nothing to hear. */
const MEANT = new Set(["dark", "quiet"]);
const MOST_LINES = 12;

/**
 * What an agent is told of a film that was made: `{ of, answer }`, `of` the project it is of. `answer` has where the
 * file is, its facts as the file itself has them, a picture of six moments of it, and the lines in `text`.
 */
export async function shownFilm({ path, bytes, found, notes }, { plan, text: of }, { probe = ffprobe, look = lookAt } = {}) {
	const real = await probe(path).catch(() => null);
	const { duration: seconds = plan.to - plan.from, width, height, fps, audio } = real ?? {};
	const facts = [width && height && `${width} x ${height}`, width && fps && `${plain(fps)} pictures a second`, `${plain(seconds)} s`, `${plain(bytes / 1048576)} MB`, real && plan.as !== "gif" && !audio && "without sound"].filter(Boolean);
	const moments = plan.as === "mp4" || plan.as === "webm" ? [0, 0.2, 0.4, 0.6, 0.8].map((part) => part * seconds).concat(Math.max(0, seconds - 0.15)).map((at) => Math.round(at * 100) / 100) : [];
	const seen = moments.length ? await look(moments.map((at) => ({ name: plain(at), path, at }))).catch(() => null) : null;
	const wrong = found.filter(({ kind }) => !MEANT.has(kind));
	const meant = found.filter(({ kind }) => MEANT.has(kind));
	const listed = (list) => [...list.slice(0, MOST_LINES).map(({ text }) => text), ...(list.length > MOST_LINES ? [`and ${list.length - MOST_LINES} more.`] : [])];
	const text = [
		`The file is at ${path}. Tell the person where.`,
		`${facts.join(", ")}.`,
		...(wrong.length ? ["In the finished file, and not so on the timeline:", ...listed(wrong), "Send export.video again. What is there again comes from the clips at that time: read names them."] : ["Looked through from start to end: nothing in it is black, frozen or silent that is not so on the timeline."]),
		...(meant.length ? ["So on the timeline too. Was it meant?", ...listed(meant)] : []),
		...notes.slice(0, MOST_LINES).map(String),
		...(seen?.image ? [`The picture shows second ${seen.shown.map(({ name }) => name).join(", ")} of it.`] : []),
	].join("\n");
	return { of, answer: { file: path, seconds: Math.round(seconds * 100) / 100, bytes, problems: wrong.length, ...(seen?.image && { image: seen.image }), text } };
}

/** Answers a function `(request, response)` that answers true when the request was of a page that makes a film. */
export function filmsHandler({ films }, { prefix = "/films" } = {}) {
	const base = prefix.replace(/\/+$/, "");
	return async function handle(request, response) {
		const { pathname } = new URL(request.url, "http://server");
		if (!pathname.startsWith(`${base}/`)) return false;
		try {
			if (notLocal(request)) refuse(response, 403, "call", "Only programs on this computer may ask for this.");
			else if (foreign(request)) refuse(response, 403, "call", "Only this editor's own pages may ask for this.");
			else if (!["GET", "POST", "PUT"].includes(request.method)) refuse(response, 405, "call", "Send GET, POST or PUT.", { allow: "GET, POST, PUT" });
			else await films.answer(request, response, pathname.slice(base.length + 1));
		} catch (error) {
			if (response.headersSent || error?.left) response.destroy();
			else if (error?.name === "Refusal") refuse(response, error.status ?? 422, error.kind, error.message);
			else refuse(response, error?.code === "ENOSPC" ? 507 : 503, "trouble", whyNotWritten(error));
		}
		return true;
	};
}
