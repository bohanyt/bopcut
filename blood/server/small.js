// Small copies of large videos, for a preview that moves: a 4K file is 1280 pixels on its longer side then, with a key
// frame every half second, so that playing and jumping about is easy on the computer. The original stays what everything
// else reads: an export, a still, measuring.
//
//   const small = new Small({ folder });   // a folder of its own, outside the projects
//   small.set({ on: true });               // off until somebody turns it on; it is kept
//   await small.ready(path)                // where the copy of this file is, or null. Starts nothing
//   small.want(path, () => …)              // have one made; the call comes when it is there
//   small.pause(60)                        // nothing is made for a minute: a page exports
//   await small.ahead([{ path, work, seconds }])   // how much is still to make of these: { files, seconds, bytes }
//
// A copy has every frame of its original at its own time, or it is not kept: both are compared. A file whose colours
// could look different (HDR, others than Rec. 709) or that one can see through gets none. One is made at a time, below
// normal priority, by the graphics card where it can encode. The folder holds `most` bytes; those that were used longest ago go first. A copy is named after the
// path, length and date of its original, so an original that changes gets another one.

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile, link, mkdir, readdir, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import { availableParallelism, constants, setPriority } from "node:os";
import { renameSoon } from "./disk.js";
import { ONLY_MEDIA } from "./only-media.js";

/** The longer side of a copy, in pixels. */
const LONGER = 1280;
/** Only a file with more pixels than this has one. */
const LARGE = 1920 * 1080;
/** So far apart the times of a frame may be in the two files, in seconds. */
const NEAR = 0.0005;
/** Pictures without anything to see through, as FFmpeg names them. */
const PLAIN = /^(yuvj?4(20|22|44)p((10|12)le)?|nv12|p010le)$/;
const USUAL = new Set([undefined, "unknown", "bt709"]);
/** What graphics cards call their encoder, and what it takes: about as good as the processor's, no frame that leans on a later one. */
const CARDS = {
	h264_nvenc: { read: ["-hwaccel", "cuda"], write: ["-preset", "p4", "-rc", "vbr", "-cq", "26", "-b:v", "0", "-forced-idr", "1"] },
	h264_qsv: { read: ["-hwaccel", "auto"], write: ["-preset", "veryfast", "-global_quality", "25", "-forced_idr", "1"] },
	h264_amf: { read: ["-hwaccel", "auto"], write: ["-quality", "balanced", "-rc", "cqp", "-qp_i", "25", "-qp_p", "25", "-forced_idr", "1"] },
};
/** How many pixels are made small in a second before one was measured here: a processor with 4K at 30 frames, about twice as fast as it plays. */
const USUAL_SPEED = 3840 * 2160 * 60;
/** Bytes of a copy for a second of film, about. */
const USUAL_BYTES = 500000;
/** How a reason begins that lies with FFmpeg and not with the file: another FFmpeg may make the copy. */
const FAILED = "FFmpeg can't make it:";

/** Whether a file of the bin is large enough for a small copy. One that is small itself for now has none. */
export const isLarge = ({ kind, width, height, light }) => kind === "video" && !light && width * height > LARGE;

/** Why the picture of a file, as ffprobe tells of it, gets no copy, or null. */
export function whyNone(stream) {
	if (!stream) return "It has no picture.";
	const { pix_fmt: pixels, color_space: matrix, color_primaries: primaries, color_transfer: curve, tags = {} } = stream;
	if (!PLAIN.test(pixels ?? "") || Object.entries(tags).some(([name, value]) => name.toLowerCase() === "alpha_mode" && value !== "0")) return "One can see through it, or its pixels are of a rare kind.";
	if (![matrix, primaries, curve].every((one) => USUAL.has(one))) return "Its colors could look different in a copy.";
	return null;
}

const gently = (child) => {
	try {
		setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
	} catch {
		// It is over already, or the system does not let us.
	}
	return child;
};

/** What ffprobe says about a file. */
function told(ffprobe, args, signal) {
	return new Promise((done, fail) => {
		gently(execFile(ffprobe, ["-v", "error", ...ONLY_MEDIA, ...args], { windowsHide: true, maxBuffer: 256 << 20, signal }, (error, out) => (error ? fail(error) : done(out))));
	});
}

/** Whether two lists of times are the same frames. */
export const sameTimes = (a, b) => a.length > 0 && a.length === b.length && a.every((time, i) => Math.abs(time - b[i]) <= NEAR);

/** Read each time: the program may find its FFmpeg only after this file is loaded. */
const PROGRAMS = {
	get ffmpeg() {
		return process.env.BLOOD_FFMPEG || "ffmpeg";
	},
	get ffprobe() {
		return process.env.BLOOD_FFPROBE || "ffprobe";
	},
};

/** The picture of a file, as ffprobe tells of it. */
const pictureOf = async (path, { signal, ffprobe = PROGRAMS.ffprobe } = {}) => JSON.parse(await told(ffprobe, ["-print_format", "json", "-show_streams", "-select_streams", "V:0", path], signal)).streams?.[0];

/** Which encoder of a graphics card works here, or null: each makes a few frames of nothing. */
export async function cardHere({ signal, ffmpeg = PROGRAMS.ffmpeg } = {}) {
	for (const [name, { write }] of Object.entries(CARDS)) {
		const args = ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=s=1280x720:r=30:d=0.2,format=nv12", "-c:v", name, "-bf", "0", ...write, "-f", "null", "-"];
		const works = await new Promise((done) => execFile(ffmpeg, args, { windowsHide: true, timeout: 20000, signal }, (error) => done(!error)));
		if (works) return name;
	}
	return null;
}

/** Makes the small copy of `path` as `to`, with the encoder of a `card` where there is one. Answers why there is none, or null when it is made. */
export async function copyOf(path, to, { card, ...how } = {}) {
	const picture = await pictureOf(path, how);
	const why = whyNone(picture);
	if (why) return why;
	// What a card makes is held to the same rules. Where it fails, the processor does it.
	if (card && !(await encoded(path, to, picture, { ...how, card }))) return null;
	return encoded(path, to, picture, how);
}

/** The times of the frames as fine as the file has them: how FFmpeg is asked for it since 6.1, and before. Each knows one of them only. */
const CLOCKS = ["demux", "-1"];
/** How FFmpeg names what it did not understand then: "Invalid time base", or the option itself. */
const CLOCK = /(invalid|expected|unable|error).*time[ _]?base/i;

async function encoded(path, to, picture, how) {
	let why = null;
	for (const clock of CLOCKS) {
		why = await encodedWith(clock, path, to, picture, how);
		if (!why?.startsWith(FAILED) || !CLOCK.test(why)) break;
	}
	return why;
}

async function encodedWith(clock, path, to, picture, { signal, card, ffmpeg = PROGRAMS.ffmpeg, ffprobe = PROGRAMS.ffprobe }) {
	const wide = "gte(iw*sar,ih)";
	const filter = [
		`scale=w='if(${wide},${LONGER},2*round(${LONGER / 2}*iw*sar/ih))':h='if(${wide},2*round(${LONGER / 2}*ih/(iw*sar)),${LONGER})':in_color_matrix=bt709:out_color_matrix=bt709:out_range=tv:flags=bicubic`,
		card ? "format=nv12" : "format=yuv420p",
		"setsar=1",
		"setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
		// FFmpeg tells the time of each frame, in millionths of a second of the file's own clock.
		"settb=1/1000000",
		"showinfo=checksum=0",
	].join();
	const threads = String(Math.max(1, availableParallelism() >> 1));
	const args = ["-hide_banner", "-nostdin", "-nostats", "-y", "-threads", threads, ...(card ? CARDS[card].read : []), "-copyts", ...ONLY_MEDIA, "-i", path, "-map", "0:V:0", "-map_metadata", "-1", "-map_chapters", "-1", "-vf", filter];
	// No frame twice and none left out.
	args.push("-fps_mode", "passthrough", "-enc_time_base", clock, "-video_track_timescale", "90000");
	// How late the first one is, is written in thousandths of a second otherwise.
	if (Number(picture.start_time) > 0) args.push("-movie_timescale", "90000");
	args.push(...(card ? ["-c:v", card, ...CARDS[card].write] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23"]), "-bf", "0", "-g", "1000", "-force_key_frames", "expr:isnan(prev_forced_t)+gte(t,prev_forced_t+0.45)", "-threads", threads);
	args.push("-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-movflags", "+faststart", "-f", "mp4", to);
	const times = [];
	// The last line only says that it ends: the first one that speaks of a mistake says why.
	let last = "";
	let first = "";
	const code = await new Promise((done, fail) => {
		const child = gently(spawn(ffmpeg, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], signal }));
		let line = "";
		child.stderr.setEncoding("latin1").on("data", (part) => {
			const lines = (line + part).split("\n");
			line = lines.pop();
			for (const one of lines) {
				const pts = /showinfo.*\bn: *\d+ pts: *(-?\d+)/.exec(one)?.[1];
				if (pts) times.push(Number(pts) / 1e6);
				else if (one.trim() && !/showinfo/.test(one)) {
					last = one.trim();
					if (CLOCK.test(last) || (!first && /error|invalid|unable|cannot|can't|failed/i.test(last))) first = last;
				}
			}
		});
		// Only when it is closed is its file free to be taken away.
		let failed = null;
		child.once("error", (error) => {
			failed = error;
			if (child.pid === undefined) fail(error);
		});
		child.once("close", (ended) => (failed ? fail(failed) : done(ended)));
	});
	if (code) return `${FAILED} ${(first || last).slice(0, 200)}`;
	const { packets = [] } = JSON.parse(await told(ffprobe, ["-of", "json", "-select_streams", "v:0", "-show_entries", "packet=pts_time,flags", to], signal));
	const have = packets.map((one) => Number(one.pts_time));
	if (!sameTimes(times, have)) return "Its frames are not at the same times in a copy.";
	let key = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < have.length; i++) {
		if (packets[i].flags.startsWith("K")) key = have[i];
		else if (have[i] - key > 0.55) return "A copy has too few key frames.";
	}
	return null;
}

export class Small {
	/** The files that wait for a copy, the first one is being made: `{ key, path, calls }`. */
	#queue = [];
	#settings = null;
	#card = null;
	/** Why a file gets no copy, by its key: looked at before anybody turned the copies on. */
	#none = new Map();
	#run = null;
	#stop = null;
	#pausedTo = 0;
	#timer = null;
	#isClosed = false;
	#why = "";
	/**
	 * Those that had to go for others since the start: they are not made again, or two would push each other out forever.
	 * And those that FFmpeg failed at: the next start tries them again.
	 */
	#gone = new Set();

	/** `most`: how many bytes the copies take together. `spare`: how many stay free on the disk. `make` is `copyOf`. */
	constructor({ folder, most = 8 * 2 ** 30, spare = 4 * 2 ** 30, make = copyOf, card = cardHere, look = pictureOf }) {
		Object.assign(this, { folder, most, spare, make, card, look });
	}

	get #known() {
		if (!this.#settings) {
			try {
				this.#settings = { ...JSON.parse(readFileSync(`${this.folder}/settings.json`, "utf8")) };
			} catch {
				this.#settings = {};
			}
		}
		return this.#settings;
	}

	get on() {
		return this.#known.on === true;
	}

	/** Whether a person has said yes or no. Who has not can be asked. */
	get isChosen() {
		return typeof this.#known.on === "boolean";
	}

	#write(more) {
		this.#settings = { ...this.#known, ...more };
		mkdirSync(this.folder, { recursive: true });
		writeFileSync(`${this.folder}/settings.json`, JSON.stringify(this.#settings));
	}

	/** Turns the making on or off. Copies that are there stay, and are used only while it is on. */
	set({ on }) {
		this.#write({ on });
		this.#why = "";
		if (!on) {
			this.#queue.length = 0;
			this.#stop?.abort();
		}
	}

	async #keyOf(path) {
		const about = await stat(path, { bigint: true }).catch(() => null);
		return about && createHash("sha256").update(`${path}\n${about.size}\n${about.mtimeNs}`).digest("hex").slice(0, 32);
	}

	/** Where the copy of the file at `path` is, or null. */
	async ready(path) {
		const key = this.on && (await this.#keyOf(path));
		const at = `${this.folder}/${key}.mp4`;
		if (!key || !existsSync(at)) return null;
		// When it was used last.
		await utimes(at, new Date(), new Date()).catch(() => {});
		return at;
	}

	/** The file at `from` has a twin at `to` now, which is read from then on: the copy of the one is that of the other too. */
	async moved(from, to) {
		const [was, is] = await Promise.all([from, to].map((path) => this.#keyOf(path)));
		if (!was || !is) return;
		for (const ending of ["mp4", "no"]) {
			const [old, now] = [was, is].map((key) => `${this.folder}/${key}.${ending}`);
			// A help only: without it another one is made.
			if (existsSync(old) && !existsSync(now)) await link(old, now).catch(() => copyFile(old, now)).catch(() => {});
		}
	}

	/** What is still to make of these files: `{ files, seconds, bytes }`, how long it takes and how large the copies are, about. */
	async ahead(files) {
		const out = { files: 0, seconds: 0, bytes: 0 };
		for (const { path, work = 0, seconds = 0 } of files) {
			const key = await this.#keyOf(path);
			if (!key || this.#gone.has(key) || ["mp4", "no"].some((ending) => existsSync(`${this.folder}/${key}.${ending}`))) continue;
			if (!this.#none.has(key)) this.#none.set(key, await this.look(path).then(whyNone, () => "It can't be read."));
			if (this.#none.get(key)) continue;
			out.files += 1;
			out.seconds += work / (this.#known.speed ?? USUAL_SPEED);
			out.bytes += seconds * USUAL_BYTES;
		}
		return { files: out.files, seconds: Math.ceil(out.seconds), bytes: Math.min(Math.round(out.bytes), this.most) };
	}

	/**
	 * Has a copy made of the file at `path`, after those that were asked for before. `call()` when it is there. `work`:
	 * how many pixels it has in all its frames, to know the next time how long that takes.
	 */
	async want(path, call, work = 0) {
		if (!this.on || this.#isClosed) return;
		const key = await this.#keyOf(path);
		if (!key || this.#gone.has(key) || existsSync(`${this.folder}/${key}.no`)) return;
		if (existsSync(`${this.folder}/${key}.mp4`)) return;
		const waits = this.#queue.find((one) => one.key === key);
		if (waits) waits.calls.add(call);
		else this.#queue.push({ key, path, work, calls: new Set([call]) });
		this.#go();
	}

	/** Whether a copy is being made right now. */
	get isMaking() {
		return this.#stop !== null;
	}

	/**
	 * Makes nothing for so many seconds, and stops what is being made: it begins anew after that. 0 ends the pause.
	 * Without `cut` the one that is being made is made.
	 */
	pause(seconds, { cut = true } = {}) {
		this.#pausedTo = cut ? Date.now() + seconds * 1000 : Math.max(this.#pausedTo, Date.now() + seconds * 1000);
		if (cut && seconds > 0) this.#stop?.abort();
		this.#go();
	}

	/** `{ on, chosen, files, bytes, left }`: the copies there are, and how many files wait for one. `why` when none can be made. */
	async state() {
		const all = await this.#copies();
		return { on: this.on, chosen: this.isChosen, files: all.length, bytes: all.reduce((sum, { size }) => sum + size, 0), left: this.#queue.length, ...(this.#why && { why: this.#why }) };
	}

	/** Takes all copies away. */
	async clear() {
		this.#queue.length = 0;
		this.#stop?.abort();
		await this.#run;
		for (const name of await readdir(this.folder).catch(() => [])) if (/^[0-9a-f]{32}\.(mp4|no|part)$/.test(name)) await rm(`${this.folder}/${name}`, { force: true }).catch(() => {});
		this.#gone.clear();
		this.#why = "";
	}

	/** Ends for good. It is over when what is being made has stopped. */
	async close() {
		this.#isClosed = true;
		clearTimeout(this.#timer);
		this.#queue.length = 0;
		this.#stop?.abort();
		await this.#run;
	}

	/** The copies, the one that was used longest ago first: `{ keys, size, used }`. One that has two names (`moved`) takes its room once. */
	async #copies() {
		const out = new Map();
		for (const name of await readdir(this.folder).catch(() => [])) {
			if (!/^[0-9a-f]{32}\.mp4$/.test(name)) continue;
			const about = await stat(`${this.folder}/${name}`, { bigint: true }).catch(() => null);
			if (!about) continue;
			const one = about.nlink > 1n ? `${about.dev} ${about.ino}` : name;
			const keys = [...(out.get(one)?.keys ?? []), name.slice(0, 32)];
			out.set(one, { keys, size: Number(about.size), used: Number(about.mtimeMs) });
		}
		return [...out.values()].sort((a, b) => a.used - b.used);
	}

	#go() {
		if (this.#run || !this.#queue.length || this.#isClosed) return;
		clearTimeout(this.#timer);
		const wait = this.#pausedTo - Date.now();
		if (wait > 0) {
			this.#timer = setTimeout(() => this.#go(), wait);
			this.#timer.unref?.();
			return;
		}
		this.#run = this.#work()
			.catch((error) => {
				// Without FFmpeg, or without a place to write, the next file would fare no better.
				this.#why = error.code === "ENOENT" ? "FFmpeg is not installed." : `No small copies can be made (${error.code ?? error.message}).`;
				this.#queue.length = 0;
			})
			.finally(() => {
				this.#run = null;
				this.#go();
			});
	}

	async #work() {
		await mkdir(this.folder, { recursive: true });
		// What a server that ended in the middle left behind.
		for (const name of await readdir(this.folder)) if (/^[0-9a-f]{32}\.part$/.test(name)) await rm(`${this.folder}/${name}`, { force: true });
		while (this.#queue.length && Date.now() >= this.#pausedTo) {
			const one = this.#queue[0];
			const stop = (this.#stop = new AbortController());
			const { bavail, bsize } = await statfs(this.folder);
			// Cleared, turned off or paused meanwhile: what is first now may be another one.
			if (stop.signal.aborted) continue;
			if (bavail * bsize < this.spare) throw Error("the disk is nearly full");
			const part = `${this.folder}/${one.key}.part`;
			let why;
			try {
				this.#card ??= this.card();
				const card = await this.#card;
				stop.signal.throwIfAborted();
				const began = performance.now();
				why = await this.make(one.path, part, { signal: stop.signal, card });
				stop.signal.throwIfAborted();
				const took = (performance.now() - began) / 1000;
				if (!why && one.work > 0 && took > 1) this.#write({ speed: Math.round(one.work / took) });
				if (why?.startsWith(FAILED)) this.#gone.add(one.key);
				else if (why) await writeFile(`${this.folder}/${one.key}.no`, why);
				else await renameSoon(part, `${this.folder}/${one.key}.mp4`);
			} catch (error) {
				// Paused, it stays the first one. Turned off or cleared, it is not in the row any more.
				if (stop.signal.aborted) continue;
				if (error.syscall?.startsWith("spawn")) throw error;
				why = error.message;
				await writeFile(`${this.folder}/${one.key}.no`, why);
			} finally {
				this.#stop = null;
				await rm(part, { force: true }).catch(() => {});
			}
			if (this.#queue[0] === one) this.#queue.shift();
			// Nobody would know otherwise that there are no copies.
			this.#why = why?.startsWith(FAILED) ? why : "";
			if (why) continue;
			await this.#fit(one.key);
			for (const call of one.calls) call();
		}
	}

	/** Lets the oldest copies go until the rest has room. The one just made stays. */
	async #fit(made) {
		const all = await this.#copies();
		let sum = all.reduce((bytes, { size }) => bytes + size, 0);
		for (const { keys, size } of all) {
			if (sum <= this.most) return;
			if (keys.includes(made)) continue;
			let isAway = true;
			for (const key of keys) {
				// Somebody may be reading it on a system that lets no such file go: it goes another time.
				if (await rm(`${this.folder}/${key}.mp4`).then(() => true, () => false)) this.#gone.add(key);
				else isAway = false;
			}
			if (isAway) sum -= size;
		}
	}
}
