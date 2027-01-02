// Makes the file of a project while no person is there, for an agent's `export.video` (agents.js). A film is drawn and
// written by a page, as when a person exports it. So the project is opened in a browser nobody sees, Chrome or Edge as
// they are on the computer, and the page makes the file, looks through it and sends both here (web/unattended.js).
// Where there is no such browser, a page that has the project open is asked.
//
//   GET  {prefix}/JOB    what to make: { ok: true, project, scene, plan, text }. `plan` is the answer of `export.plan`
//                        and `text` the project as it was when the agent asked. The first page that asks gets it
//   POST {prefix}/JOB    { "part": 0.35 } every few seconds, { "done": { found, notes } } after the file, or
//                        { "failed": "…" }. 410 when nobody waits for it any more: the page stops
//   PUT  {prefix}/JOB    the bytes of the file. They go into the project's folder `exports`, and the subtitles that the
//                        agent wanted beside them
//
// Moments of the film for an agent to look at (`view` with "at") come the same way: `plan` is { as: "shots", at, width,
// height } then, and "done" has `pictures`, each a PNG in base64. No file is kept.
//
// The setting BLOOD_BROWSER names another browser, a path or a command line with quoted parts; BOPENCUT_BROWSER, the
// name the editor before this one gave it, counts too.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, mkdtemp, readdir, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { notLocal } from "./agent-http.js";
import { whyNotWritten } from "./disk.js";
import { ffprobe } from "./files.js";
import { openHidden } from "./hidden.js";
import { foreign } from "./http.js";
import { lookAt, wantedIn } from "./look.js";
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

const UNSEEN = "No Chrome or Edge was found on this computer, and the project is open in no page, so nobody can draw the film. Ask the person to open the project in the editor, then send this again.";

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

export class Films {
	#jobs = new Map();
	/** One film at a time: each takes all of the graphics card. Moments to look at are few, and don't wait for a film. */
	#line = Promise.resolve();
	#looks = Promise.resolve();

	/** `tell(project, head)` tells the pages of a project something (room.js). */
	constructor({ root, tell = () => {}, browser = ownBrowser(), open = openHidden, opens = OPENS, quiet = QUIET, takes = TAKES }) {
		Object.assign(this, { root, tell, browser, open, opens, quiet, takes });
		/** Where this server has its pages, as "http://127.0.0.1:3127". Who serves them says so. */
		this.at = "";
	}

	/** Whether a film is made. Moments to look at are none: nobody waits for a file of theirs. */
	get busy() {
		return [...this.#jobs.values()].some(({ plan }) => plan.as !== "shots");
	}

	/**
	 * Makes the file `plan` tells of, from the project `text`. Answers `{ path, bytes, found, notes }`; `found` is what is
	 * in the file and not as on the timeline (web/sources/look.js). `words` is the file of its subtitles, `{ as, text }`:
	 * then there is `beside` too, where that is. `signal` stops it, `told({ part, left })` is how far it is.
	 */
	make({ project, scene, plan, text, words = null }, { signal = null, told = () => {} } = {}) {
		if (!this.at) throw new Refusal("call", "No page can be opened from here, and a page makes the film. Start the editor itself, or ask the person to press Export, at the top.");
		const turn = this.#line.then(() => this.#made({ project, scene, plan, text, words, signal, told }));
		this.#line = turn.catch(() => {});
		return turn;
	}

	/** The pictures of some seconds of a film, as `{ pictures, notes }`: each picture the bytes of a PNG, `width` wide. */
	shots({ project, scene, text, at, width, height }, { signal = null } = {}) {
		if (!this.at) throw new Refusal("call", "No page can be opened from here, and a page draws the film. Start the editor itself.");
		const turn = this.#looks.then(() => this.#made({ project, scene, plan: { as: "shots", at, width, height }, text, words: null, signal, told: () => {} }));
		this.#looks = turn.catch(() => {});
		return turn;
	}

	async #made({ signal, told, ...asked }) {
		if (signal?.aborted) throw signal.reason;
		const id = randomUUID();
		// `still`: how long nothing was heard, in milliseconds. Only while this program runs: a laptop that slept wakes with the
		// page in the middle of its work.
		const job = { ...asked, id, told, began: Date.now(), still: 0, taken: false, file: null };
		const over = new Promise((done, fail) => Object.assign(job, { done, fail }));
		// It may fail before anybody waits for it.
		over.catch(() => {});
		const halt = () => job.fail(signal.reason);
		signal?.addEventListener("abort", halt, { once: true });
		let looked = performance.now();
		const watch = setInterval(() => {
			const now = performance.now();
			const still = (job.still += Math.min(now - looked, 2000));
			looked = now;
			if (!job.taken && !this.browser.length && still > this.takes) job.fail(new Refusal("call", job.plan.as === "shots" ? UNSEEN : NOWHERE));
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
		// A project that was deleted meanwhile does not come again as a folder with a film.
		await mkdir(folder).catch((error) => {
			if (error.code === "ENOENT") throw new Refusal("gone", "The project was deleted while its film was made.");
			if (error.code !== "EEXIST") throw error;
		});
		// What a film left that was cut off a day ago, when the editor ended hard.
		for (const name of (await readdir(folder)).filter((one) => /^\.film-.*\.part$/.test(one))) if (Date.now() - ((await stat(`${folder}/${name}`).catch(() => null))?.mtimeMs ?? Infinity) > 86400000) await rm(`${folder}/${name}`, { force: true }).catch(() => {});
		const { bavail, bsize } = await statfs(folder);
		if (Number(request.headers["content-length"] ?? 0) > bavail * bsize - SPARE) throw new Refusal("call", "There is not enough room on the disk for this file.");
		job.part = `${folder}/.film-${job.id}.part`;
		await store(request, job.part);
		const path = await this.#name(job, `${folder}/${job.plan.file}`);
		if (job.words) {
			job.part = `${folder}/.film-${job.id}.part`;
			await writeFile(job.part, job.words.text);
			job.beside = await this.#name(job, `${path.slice(0, path.lastIndexOf("."))}.${job.words.as}`);
		}
		return path;
	}

	/** Gives the finished part this path, or the next one with a number that is free. Answers which. */
	async #name(job, wanted) {
		const at = wanted.lastIndexOf(".");
		for (let count = 1; ; count += 1) {
			const path = `${wanted.slice(0, at)}${count > 1 ? ` ${count}` : ""}${wanted.slice(at)}`;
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
			Object.assign(job, { taken: true, still: 0 });
			const { project, scene, plan, text } = job;
			return say(response, 200, { ok: true, project, scene, plan, text: Buffer.from(text).toString("utf8") });
		}
		job.still = 0;
		if (request.method === "PUT") {
			// A large file says nothing else while it comes.
			const beat = setInterval(() => (job.still = 0), 5000);
			try {
				job.file = await this.#take(request, job);
			} finally {
				clearInterval(beat);
			}
			return say(response, 200, { ok: true });
		}
		const { part, failed, done } = await messageOf(request, response);
		if (typeof failed === "string") job.fail(new Refusal("call", `The film could not be made: ${failed.trim().replace(/\.$/, "")}.`));
		else if (done && job.plan.as === "shots") {
			const pictures = Array.isArray(done.pictures) ? done.pictures.map((one) => Buffer.from(String(one), "base64")) : [];
			if (pictures.length === job.plan.at.length) job.done({ pictures, notes: Array.isArray(done.notes) ? done.notes.map(String) : [] });
			else job.fail(new Refusal("call", "The film could not be drawn. Send it again."));
		}
		else if (done && job.file) job.done({ path: job.file, bytes: (await stat(job.file)).size, ...(job.beside && { beside: job.beside }), found: Array.isArray(done.found) ? done.found : [], notes: Array.isArray(done.notes) ? done.notes : [] });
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
export async function shownFilm({ path, bytes, found, notes, beside = "" }, { plan, text: of, words = null }, { probe = ffprobe, look = lookAt } = {}) {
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
		...(beside ? [`Its subtitles are at ${beside}.`] : []),
		...(words?.why ? [words.why] : []),
		`${facts.join(", ")}.`,
		...(wrong.length ? ["In the finished file, and not so on the timeline:", ...listed(wrong), "Send export.video again. What is there again comes from the clips at that time: read names them."] : ["Looked through from start to end: nothing in it is black, frozen or silent that is not so on the timeline."]),
		...(meant.length ? ["So on the timeline too. Was it meant?", ...listed(meant)] : []),
		...notes.slice(0, MOST_LINES).map(String),
		...(seen?.image ? [`The picture shows second ${seen.shown.map(({ name }) => name).join(", ")} of it.`] : []),
	].join("\n");
	return { of, answer: { file: path, seconds: Math.round(seconds * 100) / 100, bytes, problems: wrong.length, ...(beside && { subtitles: beside }), ...(seen?.image && { image: seen.image }), text } };
}

/** How wide a moment is drawn of which `area` is looked at: the part is as sharp as it can be shown, and no larger than the film. */
const drawnWide = ({ width, height }, area, count) => {
	const side = count > 1 ? 700 : 1200;
	const part = Math.max(width * (area?.[2] ?? 1), height * (area?.[3] ?? 1));
	return Math.max(64, Math.round(width * Math.min(1, side / part)));
};

/**
 * Moments of a film on one sheet, for an agent: `{ image, notes }`. `shots` is `{ width, height, at }`, the frame and the
 * seconds, `area` the part of it to see and `grid` whether lines lie over it, both as look.js takes them.
 */
export async function shownShots(films, { project, scene, text, shots, area, grid }, how = {}, { look = lookAt } = {}) {
	if (area !== undefined) await wantedIn([{ media: "film", area }], () => ({}));
	const width = drawnWide(shots, area, shots.at.length);
	const { pictures, notes } = await films.shots({ project, scene, text, at: shots.at, width, height: Math.round((width * shots.height) / shots.width) }, how);
	const folder = await mkdtemp(join(tmpdir(), "shots-"));
	try {
		const items = [];
		for (const [i, bytes] of pictures.entries()) {
			const path = join(folder, `${i}.png`);
			await writeFile(path, bytes);
			items.push({ name: plain(shots.at[i]), path, ...(area && { area }) });
		}
		const seen = await look(items, { grid });
		if (!seen) throw new Refusal("call", "The pictures can't be put together: FFmpeg is not installed.");
		if (!seen.image) throw new Refusal("call", "The film could not be drawn. Send it again.");
		return { image: seen.image, notes };
	} finally {
		await rm(folder, { recursive: true, force: true }).catch(() => {});
	}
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
