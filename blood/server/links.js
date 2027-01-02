// What the server fetches from a link: a whole video, a part of one, the last minutes of a stream
// that is still running, and the words said in it. yt-dlp does it for the sites it knows, and FFmpeg
// cuts. What may be asked, and how it is said, are the rules of the package `media` (link.blood);
// here is only the fetching.
//
// Nothing is fetched that is not asked for, and one request is one file. Every program that fetches
// goes through a proxy that connects to public addresses only (public.js), and is stopped when it
// takes too much data or time.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, statfs, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { chatOf } from "./chat.js";
import { readList, takePieces, wantedOf, windowOf } from "./live.js";
import { ONLY_MEDIA, OWN_LIST } from "./only-media.js";
import { fetchPublic, Gate, linkOf } from "./public.js";
import { Refusal } from "./refusal.js";

const cant = (why) => new Refusal("call", why);
const FOLDER = ".fetch";
/** What is known of a link holds this long, in milliseconds. A stream that runs is asked again sooner. */
const KNOWN = { video: 600000, live: 20000 };
/** So many seconds may be missing at the end of a part of a stream that runs: they are waited for. */
const SOON = 30;
const isSoon = ({ end, isNow }, window) => !isNow && end > window.end + 0.05 && end - window.end <= SOON;
/** What has to be free on the disk before anything is fetched. */
const SPARE = 1024 * 1048576;
/** The browsers whose logins yt-dlp can use. */
export const BROWSERS = ["firefox", "chrome", "edge", "brave", "chromium", "opera", "vivaldi", "whale", "safari"];
/** What is kept when the person wants none, whatever the setting says. */
const NONE = "none";
/** The cookies are read, and then this link is refused without a look at it: the test never goes online. */
const NOWHERE = "file:///blood-cookies";
const PROGRESS = "blood %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.eta)s";
/** What the programs that fetch are started with. A "no_proxy" of this computer would lead them around the gate. */
const inside = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "no_proxy")), PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" });
const NOT_THERE = "The server can't fetch links: yt-dlp is not installed on this computer. The person can install it, or bring the file in from a folder.";

/** A program as it is written in a setting: a path, which may have spaces, or words such as `python -m yt_dlp`. */
const programOf = (written) => (existsSync(written) ? [written] : written.split(" ").filter(Boolean));

/** Ends a program and what it started: yt-dlp starts FFmpeg. On other systems than Windows it has to be started `detached`. */
export function stop(child) {
	if (child.exitCode !== null || child.pid === undefined) return;
	if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
	else {
		try {
			process.kill(-child.pid, "SIGKILL");
		} catch {
			child.kill("SIGKILL");
		}
	}
}

/** The last line in which yt-dlp says what went wrong, for a person. */
function reasonOf(errors) {
	const line = errors.split(/\r?\n/).filter((one) => one.startsWith("ERROR:")).at(-1) ?? "";
	const plain = line.replace(/^ERROR:\s*/, "").replace(/^\[[^\]]*\]\s*([\w-]+:\s)?/, "").replace(/\s*(Use --cookies|See\s+https?:|Confirm you are on|; please report).*$/, "").trim();
	return plain.slice(0, 200);
}

/** The words of a list of captions as YouTube writes it (json3), as `[{ text, start, end }]`. */
export function wordsOf(captions) {
	const out = [];
	for (const { tStartMs: start, dDurationMs: long = 0, segs, aAppend } of captions?.events ?? []) {
		if (!segs || aAppend || !(start >= 0)) continue;
		const timed = segs.some((seg) => seg.tOffsetMs > 0);
		// A line without the times of its words: they share its time by their length.
		const all = timed ? segs.map((seg) => ({ text: seg.utf8 ?? "", at: seg.tOffsetMs ?? 0 })) : shared(segs.map((seg) => seg.utf8 ?? "").join(""), long);
		for (const { text, at } of all) {
			const word = text.replace(/\s+/g, " ").trim();
			if (word) out.push({ text: word, start: (start + at) / 1000, end: (start + long) / 1000 });
		}
	}
	out.sort((a, b) => a.start - b.start);
	// A word ends where the next one begins, and does not last longer than one is said.
	out.forEach((word, i) => {
		const next = out[i + 1]?.start ?? word.end;
		word.end = Math.round(Math.max(word.start, Math.min(word.end, next, word.start + 1.5)) * 1000) / 1000;
	});
	return out;
}

function shared(line, long) {
	const words = line.split(/\s+/).filter(Boolean);
	const whole = words.reduce((sum, word) => sum + word.length + 1, 0);
	let before = 0;
	return words.map((text) => {
		const at = (long * before) / whole;
		before += text.length + 1;
		return { text, at };
	});
}

/** The smallest picture of a video that is sharp on a card, as `{ picture }`. */
function pictureOf({ thumbnails, thumbnail }) {
	const there = (Array.isArray(thumbnails) ? thumbnails : []).filter((one) => one?.width >= 320 && one.url).sort((a, b) => a.width - b.width);
	const picture = there[0]?.url ?? thumbnail;
	return isToShow(picture) ? { picture } : {};
}

/** Whether the page may show the picture at this address: a site must not send the browser into this network. */
function isToShow(address) {
	try {
		return /^https:\/\/\S{1,2000}$/.test(address) && !!linkOf(address);
	} catch {
		return false;
	}
}

/** The address of the smallest version of a stream that has sound: to hear what is said, a small one does. */
function smallestOf(raw) {
	const all = (raw.formats ?? []).filter((one) => /^m3u8/.test(one?.protocol) && one.url && one.acodec !== "none");
	return all.sort((a, b) => (a.tbr ?? a.height ?? Infinity) - (b.tbr ?? b.height ?? Infinity))[0]?.url;
}

export class Links {
	#known = new Map();
	#running = new Set();

	/**
	 * `root` is the folder of the projects; what is being fetched lies in a folder of its own there.
	 * `command` is yt-dlp, with what comes before its options; `ffmpeg` and `ffprobe` are programs. `cookies`: a
	 * browser whose logins yt-dlp may use. `most` is in bytes and `time` in milliseconds, for one
	 * request. `anywhere` lets links lead to this computer and its network: for the checks.
	 */
	constructor({
		root,
		command = programOf(process.env.BLOOD_YTDLP || "yt-dlp"),
		ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg",
		ffprobe = process.env.BLOOD_FFPROBE || "ffprobe",
		cookies = process.env.BLOOD_YTDLP_COOKIES_FROM_BROWSER || "",
		most = 4096 * 1048576,
		time = 3600000,
		soon = 2000,
		lookup,
		anywhere = false,
	}) {
		this.folder = `${root.replace(/[\\/]+$/, "")}/${FOLDER}`;
		Object.assign(this, { command, ffmpeg, ffprobe, cookies, most, time, soon, lookup, anywhere });
	}

	#isClosed = false;

	get #kept() {
		return `${this.folder.slice(0, -FOLDER.length)}.keys/cookies-from.txt`;
	}

	/** The browser whose logins are used, or "", and whether that was picked "here" or comes from the "setting". */
	async cookiesNow() {
		const kept = (await readFile(this.#kept, "utf8").catch(() => "")).trim();
		if (kept === NONE) return { browser: "", from: "here" };
		if (BROWSERS.includes(kept)) return { browser: kept, from: "here" };
		return this.cookies ? { browser: this.cookies, from: "setting" } : { browser: "", from: "" };
	}

	/** Uses the logins of this browser from now on, or none. */
	async useCookies(browser) {
		if (browser && !BROWSERS.includes(browser)) throw cant(`The logins of one of these can be used: ${BROWSERS.join(", ")}.`);
		await mkdir(this.#kept.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
		await writeFile(this.#kept, `${browser || NONE}\n`);
		// What was refused without a login may be there now.
		this.#known.clear();
	}

	/** Whether yt-dlp can read them: `{ browser, count, shut }`. `shut` are those the browser keeps locked. */
	async testCookies() {
		const { browser } = await this.cookiesNow();
		if (!browser) throw cant("Pick a browser first.");
		let read = null;
		const heard = (line) => {
			read ??= /Extracted (\d+) cookies from \S+(?: \((\d+) could not be decrypted\))?/.exec(line);
		};
		const [command, ...first] = this.command;
		try {
			await this.#program([command, ...first], ["--ignore-config", "--no-warnings", "--no-exec", "--simulate", "--cookies-from-browser", browser, "--", NOWHERE], { time: 60000, heard, missing: NOT_THERE });
		} catch (error) {
			const why = /^This link can't be fetched: (.*?)\.?$/s.exec(error.message)?.[1];
			if (!read) throw why ? cant(`Its cookies can't be read: ${why}`) : error;
		}
		if (!read) throw cant("Its cookies can't be read: nothing was found");
		return { browser, count: Number(read[1]), shut: Number(read[2] ?? 0) };
	}

	/** Ends what is being fetched. Nothing is begun after it. */
	close() {
		this.#isClosed = true;
		for (const end of [...this.#running]) end("the server stops");
	}

	/**
	 * What a link is: `{ title, channel, duration, live, from, to, long, captions, chat, picture }`, in seconds.
	 * For a stream that runs `from` and `to` are what can be fetched now, counted from its start, or
	 * only `long` when it does not say when it began. `captions`: the languages, those made by a machine
	 * with `auto` before. `chat`: the site kept what was written beside a stream that is over. `picture`: the address of a
	 * small one that stands for the video. `isNow`: what a stream can give has moved on since it was asked, and is told so.
	 */
	async info(address, { isNow = false } = {}) {
		const url = linkOf(address, this.anywhere).href;
		const old = this.#known.get(url);
		const age = old ? Date.now() - old.at : Infinity;
		if (age < (old?.live ? KNOWN.live : KNOWN.video)) {
			if (!isNow || old.info.to === undefined) return old.info;
			const later = Math.floor(age / 1000);
			// One that keeps its beginning still has it.
			return { ...old.info, from: old.info.from && old.info.from + later, to: old.info.to + later };
		}
		for (const [key, { at }] of this.#known) if (Date.now() - at > KNOWN.video) this.#known.delete(key);
		return this.#noted(url, await this.#ask(url));
	}

	/** Keeps what yt-dlp said of a link for a while, and answers it as `info` does. */
	#noted(url, { raw, live, list }) {
		const captions = [...Object.keys(raw.subtitles ?? {}).filter((one) => one !== "live_chat"), ...this.#spoken(raw).map((one) => `auto ${one}`)];
		const info = {
			title: String(raw.title ?? "").slice(0, 200),
			...(raw.channel || raw.uploader ? { channel: String(raw.channel ?? raw.uploader).slice(0, 100) } : {}),
			...(raw.duration > 0 && !live && { duration: raw.duration }),
			...(live && { live: true }),
			...(captions.length && !live && { captions: captions.slice(0, 12) }),
			...(raw.subtitles?.live_chat && !live && { chat: true }),
			...pictureOf(raw),
		};
		if (list) {
			const { long, start, end } = windowOf(list, this.#began(raw));
			Object.assign(info, { long: Math.floor(long) }, start !== undefined && { from: Math.ceil(start), to: Math.floor(end) });
		}
		const sizes = (raw.formats ?? []).filter((one) => one?.vcodec !== "none" && one?.width > 0 && one.height > 0).map(({ width, height, fps }) => ({ width, height, ...(fps > 0 && { fps }) }));
		this.#known.set(url, { at: Date.now(), live, info, sizes });
		return info;
	}

	/** The largest picture a video comes in, up to `height` on its shorter side: `{ width, height, fps }`, or null when the site does not say. */
	async size(address, height) {
		const short = (one) => Math.min(one.width, one.height);
		await this.info(address);
		const { sizes = [] } = this.#known.get(linkOf(address, this.anywhere).href) ?? {};
		return sizes.filter((one) => short(one) <= height).sort((a, b) => short(b) - short(a) || (b.fps ?? 0) - (a.fps ?? 0))[0] ?? null;
	}

	/** The language a machine heard: the others in that list are translated from it. */
	#spoken(raw) {
		const all = Object.keys(raw.automatic_captions ?? {});
		const own = all.filter((one) => one.endsWith("-orig")).map((one) => one.slice(0, -5));
		if (own.length) return own;
		return raw.language && all.includes(raw.language) ? [raw.language] : all.slice(0, 1);
	}

	#began(raw) {
		return raw.release_timestamp ?? raw.timestamp ?? null;
	}

	/** yt-dlp's own answer about a link, and the list of pieces of a stream that runs: with `small` of its smallest version. */
	async #ask(url, signal, { small } = {}) {
		const { out } = await this.#run(["-J", "--flat-playlist", "--playlist-items", "1", "-f", "b[protocol^=m3u8][height<=1080]/b[protocol^=m3u8]/bv*+ba/b"], url, { signal, time: 60000 });
		let raw;
		try {
			raw = JSON.parse(out);
		} catch {
			throw cant("The site's answer can't be read.");
		}
		if (raw._type === "playlist" || raw._type === "multi_video") throw cant("This is the link of a list of videos. Send the link of one video.");
		const live = raw.is_live === true || raw.live_status === "is_live";
		if (raw.live_status === "is_upcoming") throw cant("This stream has not begun yet.");
		if (!live) return { raw, live };
		const from = (small && smallestOf(raw)) || (raw.url ?? raw.requested_formats?.[0]?.url);
		if (!from) throw cant("This stream can't be fetched: the site gives no list of its pieces.");
		return { raw, live, list: await this.#list(from, raw.http_headers, signal) };
	}

	async #list(from, headers, signal) {
		const get = async (address) => {
			const { url, bytes } = await fetchPublic(address, { lookup: this.lookup, anywhere: this.anywhere, headers, signal, most: 16 << 20 });
			return readList(bytes.toString("utf8"), url);
		};
		const list = await get(from);
		if (!list.lists.length) return list;
		const [best] = list.lists.sort((a, b) => (b.height <= 1080) - (a.height <= 1080) || b.height - a.height || b.rate - a.rate);
		return get(best.url);
	}

	/**
	 * Fetches what `plan` says to a file of its own and answers `{ path, start, end, drop() }`: `start` and
	 * `end` of a part, in seconds of the video. `plan` is `{ url, start, end, last, height, audio }`; without
	 * times it is the whole video. Of a stream that runs, `near` takes as much of the part as the site still has, `isNow` does
	 * not wait for an end that is not listed yet, and `small` takes its smallest version. `told({ part, left, bytes })` hears how far it is: a share, seconds.
	 * `drop()` takes away what is left of it.
	 */
	async fetch(plan, { signal, told = () => {} } = {}) {
		const url = linkOf(plan.url, this.anywhere).href;
		const folder = `${this.folder}/${randomUUID()}`;
		const drop = () => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
		await this.#room();
		await mkdir(folder, { recursive: true });
		try {
			let live = plan.live ? await this.#ask(url, signal, plan) : null;
			// The last seconds of a button end at the press, and the site lists them a few seconds later.
			for (let i = 0; i < 10 && live?.list && isSoon(plan, windowOf(live.list, this.#began(live.raw))); i++) {
				await pause(this.soon, undefined, { signal }).catch(() => {
					throw cant("It is not fetched any further.");
				});
				live = await this.#ask(url, signal, plan);
			}
			if (plan.last !== undefined && !live?.list) {
				this.#known.delete(url);
				throw cant("This stream is over by now. Look at the link again for its video.");
			}
			if (live?.list) return { ...(await this.#live(live, plan, folder, signal, told)), drop };
			const { start, end, height = 1080, audio } = plan;
			const args = ["-o", `${folder.replaceAll("%", "%%")}/file.%(ext)s`, "--no-part", "--no-mtime", "--newline", "--progress", "--progress-template", `download:${PROGRESS}`];
			// `res` is the shorter side, also of an upright video.
			if (audio) args.push("-f", "ba/b", "-x", "--audio-format", "m4a");
			else args.push("-f", "bv*+ba/b", "-S", `res:${height},vcodec:h264,acodec:aac`, "--merge-output-format", "mp4");
			if (start !== undefined) args.push("--download-sections", `*${start}-${end}`, "--force-keyframes-at-cuts");
			await this.#run(args, url, { signal, told });
			const made = (await readdir(folder)).filter((name) => name.startsWith("file.") && !/\.(part|ytdl)$/.test(name));
			if (made.length !== 1) throw cant("The site sent no video.");
			return { path: `${folder}/${made[0]}`, ...(start !== undefined && { start, end }), drop };
		} catch (error) {
			await drop();
			throw error;
		}
	}

	/** The sound of a part, for who writes down what is said in it: `{ sound, start, end }`, `sound` a WAV file of 16 kHz. */
	async sound(plan, { signal, told } = {}) {
		const made = await this.fetch({ ...plan, audio: true, small: true, near: true, isNow: true }, { signal, told });
		try {
			const path = `${made.path}.wav`;
			await this.#program([this.ffmpeg], ["-v", "error", "-nostdin", "-y", ...ONLY_MEDIA, "-i", made.path, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", path], { signal, missing: "The sound can't be read: FFmpeg is not installed." });
			return { sound: await readFile(path), start: made.start, end: made.end };
		} finally {
			await made.drop();
		}
	}

	/** Takes away what a server that stopped left behind, and looks whether the disk has room. */
	async #room() {
		await mkdir(this.folder, { recursive: true });
		for (const name of await readdir(this.folder)) {
			const old = await stat(`${this.folder}/${name}`).catch(() => null);
			if (old && Date.now() - old.mtimeMs > 86400000) await rm(`${this.folder}/${name}`, { recursive: true, force: true }).catch(() => {});
		}
		const { bavail, bsize } = await statfs(this.folder);
		if (bavail * bsize < SPARE) throw cant("There is not enough room on the disk to fetch something.");
	}

	async #live({ raw, list }, plan, folder, signal, told) {
		const wanted = wantedOf(list, plan, this.#began(raw));
		let bytes = 0;
		const get = async (address, range) => {
			const answer = await fetchPublic(address, {
				lookup: this.lookup, anywhere: this.anywhere, signal,
				headers: { ...raw.http_headers, ...range },
				heard: (size) => {
					bytes += size;
				},
			});
			if (bytes > this.most) throw cant(`This part is larger than ${Math.round(this.most / 1048576)} MB. Send a shorter one.`);
			return answer.bytes;
		};
		const { list: file, skip } = await takePieces(list, wanted, `${folder}/pieces`, get, (part) => told({ part: part * 0.9, bytes }));
		const path = `${folder}/file.${plan.audio ? "m4a" : "mp4"}`;
		const missing = "The server can't cut a stream: FFmpeg is not installed.";
		// The sound of a piece may begin a little before its picture, and FFmpeg counts from whichever is first.
		// By the pictures themselves: of a list of pieces FFmpeg 9.1 says that they begin with the sound.
		const { out } = await this.#program([this.ffprobe], ["-v", "error", ...OWN_LIST, "-of", "json", "-select_streams", "v:0", "-read_intervals", "%+1", "-show_entries", "packet=pts_time:format=start_time", file], { signal, missing });
		const starts = JSON.parse(out);
		const pictures = (starts.packets ?? []).map((one) => Number(one.pts_time)).filter(Number.isFinite);
		const later = Math.max(0, Math.min(...pictures) - Number(starts.format?.start_time));
		// A little before the picture that is meant, so that it is in for sure.
		const cut = Math.max(0, skip + (Number.isFinite(later) ? later : 0) - 0.004);
		const args = ["-v", "error", "-nostdin", "-y", ...OWN_LIST, "-i", file, "-ss", cut.toFixed(3), "-t", wanted.long.toFixed(3)];
		if (plan.audio) args.push("-vn");
		else args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p");
		args.push("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", path);
		await this.#program([this.ffmpeg], args, { signal, missing });
		const { start, end } = wanted;
		return { path, ...(start !== undefined && { start, end }) };
	}

	/**
	 * Videos by a few words, in the order of the site: `{ results: [{ ref, name, seconds, by, page, views, over, preview }],
	 * running }`. `over` marks a stream that has ended; those that run or have not begun are left out and counted.
	 */
	async search(words, most = 15, { signal } = {}) {
		const { out } = await this.#run(["-J", "--flat-playlist"], `ytsearch${most}:${words}`, { signal, time: 60000 });
		let entries;
		try {
			({ entries = [] } = JSON.parse(out));
		} catch {
			throw cant("The site's answer can't be read.");
		}
		const videos = entries.filter((one) => /^https?:/.test(one?.url));
		const there = videos.filter((one) => !["is_live", "is_upcoming"].includes(one.live_status));
		const results = there.map((one) => ({
			ref: one.url,
			name: String(one.title ?? "").slice(0, 200),
			seconds: Number(one.duration) || 0,
			by: String(one.channel ?? one.uploader ?? "").slice(0, 200),
			page: one.url,
			...(one.view_count >= 0 && one.view_count !== null && { views: Number(one.view_count) }),
			...(["was_live", "post_live"].includes(one.live_status) && { over: true }),
			...(isToShow(one.thumbnails?.[0]?.url) && { preview: one.thumbnails[0].url }),
		}));
		return { results, running: videos.length - there.length };
	}

	/**
	 * The words said in a video, by its captions: `{ language, auto, words }`. `language`: one of them, or the best there is.
	 * Where there are none at all the refusal is marked `unwritten`: they can be heard (link-words.js).
	 */
	async words(address, language, { signal } = {}) {
		const url = linkOf(address, this.anywhere).href;
		const found = await this.#ask(url, signal);
		this.#noted(url, found);
		const { raw, live } = found;
		const unwritten = (why) => Object.assign(cant(why), { unwritten: true });
		if (live) throw unwritten("A stream that still runs has no captions yet. Fetch its last minutes with media.fetch and \"last\", and have them heard.");
		const written = Object.keys(raw.subtitles ?? {}).filter((one) => one !== "live_chat");
		const heard = this.#spoken(raw);
		const near = (all) => all.find((one) => one === language) ?? all.find((one) => language && one.startsWith(`${language}-`));
		const pick = language ? (near(written) ?? near(heard)) : (written.find((one) => one === raw.language) ?? (heard.length ? undefined : written[0]) ?? heard[0]);
		if (!written.length && !heard.length) throw unwritten("This video has no captions. Fetch the part with media.fetch, and have it heard.");
		if (!pick) throw cant(`There are no captions in "${language}". There are: ${[...written, ...heard].slice(0, 12).join(", ")}.`);
		const auto = !written.includes(pick);
		const folder = `${this.folder}/${randomUUID()}`;
		await mkdir(folder, { recursive: true });
		try {
			const original = auto && raw.automatic_captions[`${pick}-orig`] ? `${pick}-orig` : pick;
			await this.#run(["--skip-download", auto ? "--write-auto-subs" : "--write-subs", "--sub-langs", original, "--sub-format", "json3", "-o", `${folder.replaceAll("%", "%%")}/file`], url, { signal, time: 120000 });
			const file = (await readdir(folder)).find((name) => name.endsWith(".json3"));
			if (!file) throw cant("This site's captions can't be read. Fetch the part with media.fetch, and have it heard.");
			return { language: pick, auto, words: wordsOf(JSON.parse(await readFile(`${folder}/${file}`, "utf8"))) };
		} finally {
			await rm(folder, { recursive: true, force: true }).catch(() => {});
		}
	}

	/** What was written in the chat of a stream that is over (chat.js), or null when there is none. */
	async chat(address, { signal } = {}) {
		const url = linkOf(address, this.anywhere).href;
		const { raw, live } = await this.#ask(url, signal);
		if (live || !raw.subtitles?.live_chat) return null;
		await this.#room();
		const folder = `${this.folder}/${randomUUID()}`;
		await mkdir(folder, { recursive: true });
		try {
			await this.#run(["--skip-download", "--write-subs", "--sub-langs", "live_chat", "-o", `${folder.replaceAll("%", "%%")}/file`], url, { signal });
			const file = (await readdir(folder)).find((name) => name.endsWith(".live_chat.json"));
			return file ? await chatOf(createInterface({ input: createReadStream(`${folder}/${file}`), crlfDelay: Infinity })) : null;
		} finally {
			await rm(folder, { recursive: true, force: true }).catch(() => {});
		}
	}

	/** Runs yt-dlp for one link behind a gate of its own. */
	async #run(args, url, { signal, told, time = this.time } = {}) {
		const gate = this.anywhere ? null : new Gate({ lookup: this.lookup, most: this.most });
		const proxy = gate ? ["--proxy", await gate.start()] : [];
		const { browser } = await this.cookiesNow();
		const cookies = browser ? ["--cookies-from-browser", browser] : [];
		const ffmpeg = /[\\/]/.test(this.ffmpeg) ? ["--ffmpeg-location", this.ffmpeg] : [];
		// A config file of the person could send the files elsewhere or start programs.
		const all = ["--ignore-config", "--no-playlist", "--no-warnings", "--no-exec", ...proxy, ...cookies, ...ffmpeg, ...args, "--", url];
		const heard = (line) => {
			const found = /^blood (\S+) (\S+) (\S+) (\S+)/.exec(line);
			if (!found || !told) return;
			const [done, total, guess, left] = found.slice(1).map(Number);
			const whole = total > 0 ? total : guess;
			told({ ...(whole > 0 && done >= 0 && { part: Math.min(1, done / whole) }), ...(left >= 0 && { left }), bytes: Math.max(done || 0, gate?.bytes ?? 0) });
		};
		try {
			return await this.#program(this.command, all, { signal, time, heard, missing: NOT_THERE, why: () => gate?.why });
		} finally {
			gate?.close();
		}
	}

	#program([command, ...first], args, { signal, time = this.time, heard = () => {}, missing, why = () => null }) {
		if (this.#isClosed) return Promise.reject(cant("This link can't be fetched: the server stops."));
		return new Promise((done, fail) => {
			const child = spawn(command, [...first, ...args], { windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], env: inside() });
			let out = "";
			let errors = "";
			let line = "";
			let ended = null;
			const end = (reason) => {
				ended ??= reason;
				stop(child);
			};
			const timer = setTimeout(end, time, `it took longer than ${Math.round(time / 60000)} minutes`);
			const left = () => end("it was stopped");
			this.#running.add(end);
			signal?.addEventListener("abort", left, { once: true });
			if (signal?.aborted) left();
			child.stdout.setEncoding("utf8").on("data", (part) => {
				line += part;
				const lines = line.split(/\r?\n/);
				line = lines.pop();
				for (const one of lines) heard(one);
				if (out.length < 64 << 20) out += part;
			});
			child.stderr.setEncoding("utf8").on("data", (part) => {
				errors = (errors + part).slice(-20000);
			});
			const over = (run) => {
				clearTimeout(timer);
				this.#running.delete(end);
				signal?.removeEventListener("abort", left);
				run();
			};
			child.on("error", (error) => over(() => fail(error.code === "ENOENT" ? cant(missing) : cant(`${basename(command)} can't be started: ${error.message}`))));
			child.on("close", (code) => {
				over(() => {
					const reason = ended ?? why();
					if (reason) fail(cant(`This link can't be fetched: ${reason}.`));
					else if (code !== 0) fail(cant(`This link can't be fetched: ${reasonOf(errors) || "the site refused it"}`));
					else done({ out });
				});
			});
		});
	}
}
