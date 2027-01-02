// Sounds and music found by name: in the person's own folders, on Myinstants, on Openverse, and songs by
// a search of yt-dlp. Which of them a kind of sound has, what fits and which licences are allowed are the
// rules of the package `sound`; here is only the asking and the fetching.
//
// What was fetched stays in the person's library, with who made it in a file beside it, so that it is
// fetched once and found again without the site:
//
//   <root>/.library/effects/openverse/Movie boom.flac
//   <root>/.library/effects/openverse/Movie boom.flac.json    { source, ref, credit }
//
// Folders of the person's own: BLOOD_SOUND_DIRS and BLOOD_MUSIC_DIRS, more than one as in PATH. Files in
// them are taken as they are, and so are the sounds of packs (packs.js); a fetched effect gets its peak at -1 dB, a fetched song -16 LUFS.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { basename, delimiter, extname, resolve, sep } from "node:path";
import { renameSoon } from "./disk.js";
import { ONLY_MEDIA } from "./only-media.js";
import { fetchPublic } from "./public.js";
import { Refusal } from "./refusal.js";

const cant = (why) => new Refusal("call", why);
const MOST = 30;
const LONGEST_TEXT = 200;
const HEARD = /\.(mp3|m4a|aac|wav|ogg|opus|flac|wma|aif|aiff)$/i;
/** Longer sounds are no effects, and longer songs are albums, in seconds. */
const LONGEST = { effect: 120, music: 900 };
const FOLDERS = { effect: "effects", music: "music" };
export const SOURCES = Object.assign(Object.create(null), { effect: ["library", "myinstants", "openverse"], music: ["library", "online", "openverse"] });
/** What an edited video that earns money may use. */
const FREE = ["cc0", "pdm", "by", "by-sa"];
const CLIENT = { "user-agent": "video-editor/1.0", accept: "application/json, text/html;q=0.9" };
const SITES = { myinstants: "https://www.myinstants.com", openverse: "https://api.openverse.org" };
/** No more entries of the person's folders are looked at, and no deeper. */
const ENTRIES = 20000;
const DEEP = 6;

const short = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, LONGEST_TEXT);
const plain = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsIn = (text) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const letters = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
const unescaped = (text) =>
	text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|\w{1,8});/gi, (all, one) => {
		if (one[0] !== "#") return letters[one.toLowerCase()] ?? all;
		const code = /^#x/i.test(one) ? Number.parseInt(one.slice(2), 16) : Number(one.slice(1));
		return code > 0 && code < 0x110000 && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : all;
	});
/** A name every system takes for a file. */
const fileName = (name) => short(name).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_").replace(/[. ]+$/, "").slice(0, 80) || "sound";
const dirsOf = (written) => (written ?? "").split(delimiter).map((one) => one.trim()).filter(Boolean);

/** What goes into an answer: a field nobody said anything for is left out. */
function told(fields) {
	const out = {};
	for (const [key, value] of Object.entries(fields)) if (value !== undefined && value !== null && value !== "" && !Number.isNaN(value)) out[key] = value;
	return out;
}

export class Sounds {
	#seen = new Map();
	#running = new Set();

	/**
	 * `root` is the folder of the projects, `links` fetches songs (links.js), `packs` has those of packs. `dirs` are the person's own folders,
	 * `{ effect: [], music: [] }`. `sites`, `lookup` and `anywhere` are for the checks.
	 */
	constructor({
		root,
		links = null,
		packs = null,
		dirs = { effect: dirsOf(process.env.BLOOD_SOUND_DIRS), music: dirsOf(process.env.BLOOD_MUSIC_DIRS) },
		ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg",
		sites = SITES,
		lookup,
		anywhere = false,
	}) {
		this.root = root.replace(/[\\/]+$/, "");
		Object.assign(this, { links, packs, dirs, ffmpeg, sites, lookup, anywhere });
	}

	close() {
		for (const child of this.#running) child.kill("SIGKILL");
	}

	/**
	 * What the sources have by this name: `{ results, errors }`, raw and in the order of each. A source that
	 * does not answer is a line in `errors`, and the others still answer.
	 */
	async find(kind, query, sources = SOURCES[kind], { signal } = {}) {
		const wanted = [...new Set(sources)].map(String);
		const asked = short(query);
		const answers = await Promise.all(
			wanted.map(async (source) => {
				if (!SOURCES[kind]?.includes(source)) return { why: `There is no source "${source.slice(0, 40)}" for this.` };
				try {
					return { results: (await this[`_${source}`](kind, asked, signal)).slice(0, MOST) };
				} catch (error) {
					if (signal?.aborted) throw error;
					return { why: error?.name === "Refusal" ? error.message : `It does not answer (${error?.code ?? error?.message ?? error}).` };
				}
			}),
		);
		const results = [];
		const errors = [];
		answers.forEach((answer, i) => {
			if (answer.why) errors.push({ source: wanted[i], why: short(answer.why) });
			else for (const one of answer.results) results.push(told({ source: wanted[i], ...one, preview: this.#preview(kind, wanted[i], one) }));
		});
		return { results, errors };
	}

	/** A page plays every sound from this server: no other site hears of it, and none has to allow it. */
	#preview(kind, source, { ref }) {
		return source === "online" ? undefined : `/sounds/preview?${new URLSearchParams({ kind, source, ref })}`;
	}

	// The person's own folders

	#own(kind) {
		return [`${this.root}/.library/${FOLDERS[kind]}`, ...(this.dirs[kind] ?? [])];
	}

	async _library(kind, query) {
		const wanted = wordsIn(query);
		const out = [];
		let left = ENTRIES;
		const take = (path, inside, file, more) => {
			const name = file.slice(0, -extname(file).length);
			const all = plain([...inside, name].join(" "));
			if (wanted.every((word) => all.includes(word))) out.push({ inName: wanted.every((word) => plain(name).includes(word)), path, name: short(name), tags: inside.map(short), ...more });
		};
		const look = async (at, dir, inside, deep) => {
			const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
			entries.sort((a, b) => (a.name < b.name ? -1 : 1));
			for (const one of entries) {
				if ((left -= 1) < 0) return;
				if (one.name.startsWith(".")) continue;
				const path = [...inside, one.name];
				if (one.isDirectory() && deep < DEEP) await look(at, `${dir}/${one.name}`, path, deep + 1);
				if (one.isFile() && HEARD.test(one.name)) take(`${dir}/${one.name}`, inside, one.name, { ref: `${at}/${path.join("/")}` });
			}
		};
		for (const [at, dir] of this.#own(kind).entries()) await look(at, dir, [], 0);
		for (const { id, inside, pack, path } of this.packs?.sounds(kind) ?? []) take(path, inside.split("/").slice(0, -1), basename(inside), { ref: `pack~${id}/${inside}`, pack });
		// Those with the words in their name first, when there are too many.
		out.sort((a, b) => b.inName - a.inName);
		return Promise.all(
			out.slice(0, MOST).map(async ({ path, inName: _, ...one }) => {
				// Beside a sound of a pack lies nothing that is read.
				const { credit = {} } = one.pack ? {} : await this.#beside(path);
				return { ...one, by: credit.by, page: credit.page, licence: credit.licence, licenceUrl: credit.licenceUrl };
			}),
		);
	}

	async #beside(path) {
		try {
			const { source, ref, credit } = JSON.parse(await readFile(`${path}.json`, "utf8"));
			return { source, ref, ...(credit && typeof credit === "object" && !Array.isArray(credit) && { credit }) };
		} catch {
			return {};
		}
	}

	/** Where a file of the library really is. Never outside the person's folders, and of a pack only what it lists. */
	async #inLibrary(kind, ref) {
		if (ref.startsWith("pack~")) {
			const found = this.packs?.sounds(kind).find(({ id, inside }) => ref === `pack~${id}/${inside}`);
			const path = found && this.packs.still(found);
			if (path) return path;
		}
		const [, at, inside] = /^(\d{1,3})\/(.+)$/.exec(ref) ?? [];
		if (!at && !ref.startsWith("pack~")) throw new Refusal("gone", `There is no sound ${JSON.stringify(ref.slice(0, 80))} in the library. sound.find looks for one by its name, and tells the "source" and "ref" to send.`);
		const dir = this.#own(kind)[Number(at)];
		const gone = () => new Refusal("gone", "This sound is not in the library any more. Look for it again.");
		if (!dir || !HEARD.test(inside) || inside.includes("\0")) throw gone();
		const [home, path] = await Promise.all([realpath(dir), realpath(resolve(dir, inside))]).catch(() => []);
		if (!path || !path.startsWith(home.endsWith(sep) ? home : home + sep) || !(await stat(path)).isFile()) throw gone();
		return path;
	}

	// The sites

	#get(url, { signal, most = 8 << 20 } = {}) {
		return fetchPublic(url, { lookup: this.lookup, anywhere: this.anywhere, headers: CLIENT, signal, most, timeout: 15000 });
	}

	async _myinstants(kind, query, signal) {
		const page = (await this.#get(`${this.sites.myinstants}/en/search/?name=${encodeURIComponent(query)}`, { signal })).bytes.toString("utf8");
		const out = [];
		for (const block of page.split(/<div class="instant">/).slice(1)) {
			const [, ref, name] = /<a href="\/(?:[a-z]{2}\/)?instant\/([\w-]{1,120})\/"[^>]*>([^<]+)</.exec(block) ?? [];
			const [, file] = /play\('(\/media\/sounds\/[^'"<>\s]+)'/.exec(block) ?? [];
			if (!ref || !file) continue;
			this.#keep("myinstants", ref, { url: `${this.sites.myinstants}${file}`, name: short(unescaped(name)), page: `${this.sites.myinstants}/en/instant/${ref}/` });
			out.push({ ref, name: short(unescaped(name)), page: `${this.sites.myinstants}/en/instant/${ref}/` });
		}
		if (!out.length && !page.includes("instant")) throw cant("Its answer can't be read.");
		return out;
	}

	async _openverse(kind, query, signal) {
		const asked = new URLSearchParams({ q: query, license: FREE.join(","), page_size: "20", mature: "false", ...(kind === "music" && { category: "music" }) });
		const { results = [] } = this.#json(await this.#get(`${this.sites.openverse}/v1/audio/?${asked}`, { signal }));
		return results
			.map((one) => this.#ofOpenverse(one))
			// Songs among the effects have a category, and long recordings of a place have a length.
			.filter((one) => one.url && one.seconds <= LONGEST[kind] && !(kind === "effect" && one.category === "music"))
			.map(({ url: _, category: _c, seconds, ...one }) => ({ ...one, seconds: seconds || undefined }));
	}

	#json({ bytes }) {
		try {
			return JSON.parse(bytes.toString("utf8")) ?? {};
		} catch {
			throw cant("Its answer can't be read.");
		}
	}

	#ofOpenverse(one) {
		const found = {
			ref: String(one?.id ?? ""), url: typeof one?.url === "string" ? one.url : "", name: short(one?.title) || "Untitled", tags: (one?.tags ?? []).map((tag) => short(tag?.name)).filter(Boolean).slice(0, 12),
			// 0 is one whose length is not told.
			seconds: Math.round((Number(one?.duration) || 0) / 10) / 100, by: short(one?.creator), page: short(one?.foreign_landing_url), licence: short(one?.license).toLowerCase(), licenceUrl: short(one?.license_url), category: one?.category,
		};
		if (found.ref && found.url) this.#keep("openverse", found.ref, found);
		return found;
	}

	async _online(kind, query, signal) {
		if (!this.links) throw cant("Nothing here can search for songs.");
		const { results } = await this.links.search(query, 15, { signal });
		return results.filter((one) => one.seconds > 0 && one.seconds <= LONGEST[kind]).map(({ ref, name, seconds, by, page }) => ({ ref, name, seconds, by, page }));
	}

	#keep(source, ref, about) {
		this.#seen.set(`${source} ${ref}`, about);
		// The oldest go first.
		for (const key of this.#seen.keys()) {
			if (this.#seen.size <= 500) break;
			this.#seen.delete(key);
		}
	}

	/** Where the file of a sound is on its site, and what is said of it. Asked of the site again when nothing was. */
	async #about(source, ref, signal) {
		const old = this.#seen.get(`${source} ${ref}`);
		if (old) return old;
		if (source === "openverse") {
			if (!/^[\da-f-]{36}$/i.test(ref)) throw cant("This is no sound of Openverse. Send \"ref\" as sound.find answers it.");
			const found = this.#ofOpenverse(this.#json(await this.#get(`${this.sites.openverse}/v1/audio/${ref}/`, { signal })));
			if (!found.url) throw cant("This sound is not there any more.");
			return found;
		}
		if (!/^[\w-]{1,120}$/.test(ref)) throw cant("This is no sound of Myinstants. Send \"ref\" as sound.find answers it.");
		const page = `${this.sites.myinstants}/en/instant/${ref}/`;
		const text = (await this.#get(page, { signal })).bytes.toString("utf8");
		const [file] = /\/media\/sounds\/[^'"<>\s&]+/.exec(text) ?? [];
		if (!file) throw cant("This sound is not there any more.");
		const [, title] = /<h1[^>]*>([^<]+)</.exec(text) ?? [];
		const about = { url: `${this.sites.myinstants}${file}`, name: short(unescaped(title ?? ref.replace(/-\d+$/, "").replaceAll("-", " "))), page };
		this.#keep(source, ref, about);
		return about;
	}

	/** The bytes of a sound to listen to before it is chosen: `{ path }` of a file here, or `{ bytes }`. */
	async preview(kind, source, ref) {
		if (!SOURCES[kind]?.includes(source) || source === "online") throw cant("There is nothing to listen to here.");
		if (source === "library") return { path: await this.#inLibrary(kind, ref) };
		return { bytes: (await this.#get((await this.#about(source, ref)).url, { most: 32 << 20 })).bytes };
	}

	/**
	 * Brings a sound here: `{ path, name, credit }`, with its loudness set. One that was fetched before is
	 * taken from the library.
	 */
	async fetch(kind, source, ref, { signal, told: hear = () => {} } = {}) {
		if (!SOURCES[kind]?.includes(source)) throw cant(`There is no source "${String(source).slice(0, 40)}" for this. There are: ${SOURCES[kind].join(", ")}.`);
		if (source === "library") {
			const path = await this.#inLibrary(kind, ref);
			return { path, name: basename(path, extname(path)), credit: ref.startsWith("pack~") ? undefined : (await this.#beside(path)).credit };
		}
		const folder = `${this.root}/.library/${FOLDERS[kind]}/${source}`;
		for (const one of await readdir(folder).catch(() => [])) {
			if (!one.endsWith(".json") || !HEARD.test(one.slice(0, -5))) continue;
			const path = `${folder}/${one.slice(0, -5)}`;
			const was = await this.#beside(path);
			if (was.source === source && was.ref === ref && (await stat(path).catch(() => null))?.size) return { path, name: basename(path, extname(path)), credit: was.credit };
		}
		await mkdir(folder, { recursive: true });
		const work = `${this.root}/.library/.${randomUUID()}`;
		const ending = kind === "music" ? ".m4a" : ".flac";
		let drop = () => rm(`${work}.raw`, { force: true });
		try {
			let from = `${work}.raw`;
			let about;
			if (source === "online") {
				if (!this.links) throw cant("Nothing here can fetch songs.");
				const info = await this.links.info(ref);
				if (info.live) throw cant("This is a stream that still runs, and no song.");
				if (!(info.duration <= LONGEST.music)) throw cant(`This is longer than ${LONGEST.music / 60} minutes. Choose another one.`);
				const made = await this.links.fetch({ url: ref, audio: true }, { signal, told: hear });
				from = made.path;
				drop = made.drop;
				about = { name: info.title, by: info.channel, page: ref };
			} else {
				about = await this.#about(source, ref, signal);
				if (source === "openverse" && !FREE.includes(about.licence)) throw cant(`The licence of this sound (${about.licence || "none"}) does not allow it in a video that is edited or earns money. Choose another one.`);
				if (about.seconds > LONGEST[kind]) throw cant(`This is longer than ${LONGEST[kind] / 60} minutes. Choose another one.`);
				await writeFile(from, (await this.#get(about.url, { signal, most: 128 << 20 })).bytes);
			}
			await this.#levelled(kind, from, `${work}${ending}`, signal);
			const taken = new Set((await readdir(folder)).map((one) => one.toLowerCase()));
			const name = fileName(about.name);
			let called = `${name}${ending}`;
			for (let n = 2; taken.has(called.toLowerCase()); n += 1) called = `${name} (${n})${ending}`;
			const path = `${folder}/${called}`;
			const credit = told({ licence: about.licence, licenceUrl: about.licenceUrl, by: about.by, title: about.name, page: about.page });
			// The words first: a sound without them would be one of the person's own.
			await writeFile(`${path}.json`, JSON.stringify({ source, ref, credit }));
			await renameSoon(`${work}${ending}`, path);
			return { path, name: called.slice(0, -ending.length), credit };
		} finally {
			await drop();
			await rm(`${work}${ending}`, { force: true });
		}
	}

	/** Writes the first sound of `from` to `to`: an effect with its peak at -1 dB, a song at -16 LUFS. */
	async #levelled(kind, from, to, signal) {
		// What a site sent is read as a file and nothing else: a list in it can't lead anywhere.
		const input = ["-hide_banner", "-nostdin", "-y", ...ONLY_MEDIA, "-i", from, "-map", "0:a:0", "-t", String(LONGEST[kind] + 60)];
		const measured = await this.#ffmpeg([...input, "-af", kind === "music" ? "loudnorm=print_format=json" : "volumedetect", "-f", "null", "-"], signal);
		const number = (what) => Number(what.exec(measured)?.[1]);
		const peak = kind === "music" ? number(/"input_tp"\s*:\s*"([-\d.]+)"/) : number(/max_volume:\s*([-\d.]+) dB/);
		const loud = kind === "music" ? number(/"input_i"\s*:\s*"([-\d.]+)"/) : 0;
		if (!Number.isFinite(peak) || !Number.isFinite(loud) || peak < -80) throw cant("There is nothing to hear in this file. Choose another one.");
		const gain = kind === "music" ? -16 - loud : -1 - peak;
		// A quiet song with loud beats goes over the top at -16 LUFS: only those moments are held down.
		const held = kind === "music" && peak + gain > -1 ? ",alimiter=limit=0.891:level=false" : "";
		const format = kind === "music" ? ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"] : ["-c:a", "flac"];
		await this.#ffmpeg(["-v", "error", ...input, "-af", `volume=${gain.toFixed(2)}dB${held}`, "-map_metadata", "-1", "-vn", ...format, to], signal);
	}

	#ffmpeg(args, signal) {
		return new Promise((done, fail) => {
			const child = spawn(this.ffmpeg, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], signal });
			this.#running.add(child);
			let errors = "";
			const timer = setTimeout(() => child.kill("SIGKILL"), 120000);
			const over = (run) => {
				clearTimeout(timer);
				this.#running.delete(child);
				run();
			};
			child.stderr.setEncoding("utf8").on("data", (part) => {
				errors = (errors + part).slice(-20000);
			});
			child.on("error", (error) => over(() => fail(error.code === "ENOENT" ? cant("The server can't set the loudness of a sound: FFmpeg is not installed.") : error)));
			child.on("close", (code) => over(() => (code === 0 ? done(errors) : fail(cant("What the site sent is no sound that can be read. Choose another one.")))));
		});
	}
}
