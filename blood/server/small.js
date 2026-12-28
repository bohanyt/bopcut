// Small copies of large videos, for a preview that moves: a 4K file is 1280 pixels on its longer side then, with a key
// frame every half second, so that playing and jumping about is easy on the computer. The original stays what everything
// else reads: an export, a still, measuring.
//
//   const small = new Small({ folder });   // a folder of its own, outside the projects
//   small.set({ on: true });               // off until somebody turns it on; it is kept
//   await small.ready(path)                // where the copy of this file is, or null. Starts nothing
//   small.want(path, () => …)              // have one made; the call comes when it is there
//   small.pause(60)                        // nothing is made for a minute: a page exports
//
// A copy has every frame of its original at its own time, or it is not kept: both are compared. A file whose colours
// could look different (HDR, others than Rec. 709) or that one can see through gets none. One is made at a time, below
// normal priority. The folder holds `most` bytes; those that were used longest ago go first. A copy is named after the
// path, length and date of its original, so an original that changes gets another one.

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import { availableParallelism, constants, setPriority } from "node:os";

/** The longer side of a copy, in pixels. */
const LONGER = 1280;
/** Only a file with more pixels than this has one. */
const LARGE = 1920 * 1080;
/** So far apart the times of a frame may be in the two files, in seconds. */
const NEAR = 0.0005;
/** Pictures without anything to see through, as FFmpeg names them. */
const PLAIN = /^(yuvj?4(20|22|44)p((10|12)le)?|nv12|p010le)$/;
const USUAL = new Set([undefined, "unknown", "bt709"]);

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
		gently(execFile(ffprobe, ["-v", "error", ...args], { windowsHide: true, maxBuffer: 256 << 20, signal }, (error, out) => (error ? fail(error) : done(out))));
	});
}

/** Whether two lists of times are the same frames. */
export const sameTimes = (a, b) => a.length > 0 && a.length === b.length && a.every((time, i) => Math.abs(time - b[i]) <= NEAR);

/** Makes the small copy of `path` as `to`. Answers why there is none, or null when it is made. */
export async function copyOf(path, to, { signal, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", ffprobe = process.env.BLOOD_FFPROBE || "ffprobe" } = {}) {
	const { streams = [] } = JSON.parse(await told(ffprobe, ["-print_format", "json", "-show_streams", "-select_streams", "V:0", path], signal));
	const why = whyNone(streams[0]);
	if (why) return why;
	const wide = "gte(iw*sar,ih)";
	const filter = [
		`scale=w='if(${wide},${LONGER},2*round(${LONGER / 2}*iw*sar/ih))':h='if(${wide},2*round(${LONGER / 2}*ih/(iw*sar)),${LONGER})':in_color_matrix=bt709:out_color_matrix=bt709:out_range=tv:flags=bicubic`,
		"format=yuv420p",
		"setsar=1",
		"setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
		// FFmpeg tells the time of each frame, in millionths of a second of the file's own clock.
		"settb=1/1000000",
		"showinfo=checksum=0",
	].join();
	const threads = String(Math.max(1, availableParallelism() >> 1));
	const args = ["-hide_banner", "-nostdin", "-nostats", "-y", "-threads", threads, "-copyts", "-i", path, "-map", "0:V:0", "-map_metadata", "-1", "-map_chapters", "-1", "-vf", filter];
	// No frame twice and none left out, and their times as fine as the file has them.
	args.push("-fps_mode", "passthrough", "-enc_time_base", "-1", "-video_track_timescale", "90000");
	// How late the first one is, is written in thousandths of a second otherwise.
	if (Number(streams[0].start_time) > 0) args.push("-movie_timescale", "90000");
	args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-bf", "0", "-g", "1000", "-force_key_frames", "expr:isnan(prev_forced_t)+gte(t,prev_forced_t+0.45)", "-threads", threads);
	args.push("-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-movflags", "+faststart", "-f", "mp4", to);
	const times = [];
	let last = "";
	const code = await new Promise((done, fail) => {
		const child = gently(spawn(ffmpeg, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], signal }));
		let line = "";
		child.stderr.setEncoding("latin1").on("data", (part) => {
			const lines = (line + part).split("\n");
			line = lines.pop();
			for (const one of lines) {
				const pts = /showinfo.*\bn: *\d+ pts: *(-?\d+)/.exec(one)?.[1];
				if (pts) times.push(Number(pts) / 1e6);
				else if (one.trim() && !/showinfo/.test(one)) last = one.trim();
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
	if (code) return `FFmpeg can't make it: ${last.slice(0, 200)}`;
	const have = (await told(ffprobe, ["-of", "csv=p=0", "-select_streams", "v:0", "-show_entries", "packet=pts_time", to], signal)).split(/\r?\n/).filter(Boolean).map((one) => Number.parseFloat(one));
	return sameTimes(times, have) ? null : "Its frames are not at the same times in a copy.";
}

export class Small {
	/** The files that wait for a copy, the first one is being made: `{ key, path, calls }`. */
	#queue = [];
	#on = null;
	#run = null;
	#stop = null;
	#pausedTo = 0;
	#timer = null;
	#isClosed = false;
	#why = "";
	/** Those that had to go for others since the start: they are not made again, or two would push each other out forever. */
	#gone = new Set();

	/** `most`: how many bytes the copies take together. `spare`: how many stay free on the disk. `make` is `copyOf`. */
	constructor({ folder, most = 8 * 2 ** 30, spare = 4 * 2 ** 30, make = copyOf }) {
		Object.assign(this, { folder, most, spare, make });
	}

	get on() {
		if (this.#on === null) {
			try {
				this.#on = JSON.parse(readFileSync(`${this.folder}/settings.json`, "utf8")).on === true;
			} catch {
				this.#on = false;
			}
		}
		return this.#on;
	}

	/** Turns the making on or off. Copies that are there stay, and are used only while it is on. */
	set({ on }) {
		mkdirSync(this.folder, { recursive: true });
		writeFileSync(`${this.folder}/settings.json`, JSON.stringify({ on }));
		this.#on = on;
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

	/** Has a copy made of the file at `path`, after those that were asked for before. `call()` when it is there. */
	async want(path, call) {
		if (!this.on || this.#isClosed) return;
		const key = await this.#keyOf(path);
		if (!key || this.#gone.has(key) || existsSync(`${this.folder}/${key}.no`)) return;
		if (existsSync(`${this.folder}/${key}.mp4`)) return;
		const waits = this.#queue.find((one) => one.key === key);
		if (waits) waits.calls.add(call);
		else this.#queue.push({ key, path, calls: new Set([call]) });
		this.#go();
	}

	/** Makes nothing for so many seconds, and stops what is being made: it begins anew after that. 0 ends the pause. */
	pause(seconds) {
		this.#pausedTo = Date.now() + seconds * 1000;
		if (seconds > 0) this.#stop?.abort();
		this.#go();
	}

	/** `{ on, files, bytes, left }`: the copies there are, and how many files wait for one. `why` when none can be made. */
	async state() {
		const all = await this.#copies();
		return { on: this.on, files: all.length, bytes: all.reduce((sum, { size }) => sum + size, 0), left: this.#queue.length, ...(this.#why && { why: this.#why }) };
	}

	/** Takes all copies away. */
	async clear() {
		this.#queue.length = 0;
		this.#stop?.abort();
		await this.#run;
		for (const name of await readdir(this.folder).catch(() => [])) if (/^[0-9a-f]{32}\.(mp4|no|part)$/.test(name)) await rm(`${this.folder}/${name}`, { force: true }).catch(() => {});
		this.#gone.clear();
	}

	close() {
		this.#isClosed = true;
		clearTimeout(this.#timer);
		this.#queue.length = 0;
		this.#stop?.abort();
	}

	/** The copies, the one that was used longest ago first. */
	async #copies() {
		const out = [];
		for (const name of await readdir(this.folder).catch(() => [])) {
			if (!/^[0-9a-f]{32}\.mp4$/.test(name)) continue;
			const about = await stat(`${this.folder}/${name}`).catch(() => null);
			if (about) out.push({ key: name.slice(0, 32), size: about.size, used: about.mtimeMs });
		}
		return out.sort((a, b) => a.used - b.used);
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
			const { bavail, bsize } = await statfs(this.folder);
			if (bavail * bsize < this.spare) throw Error("the disk is nearly full");
			const part = `${this.folder}/${one.key}.part`;
			const stop = (this.#stop = new AbortController());
			let why;
			try {
				why = await this.make(one.path, part, { signal: stop.signal });
				stop.signal.throwIfAborted();
				if (why) await writeFile(`${this.folder}/${one.key}.no`, why);
				else await rename(part, `${this.folder}/${one.key}.mp4`);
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
			this.#why = "";
			if (why) continue;
			await this.#fit(one.key);
			for (const call of one.calls) call();
		}
	}

	/** Lets the oldest copies go until the rest has room. The one just made stays. */
	async #fit(made) {
		const all = await this.#copies();
		let sum = all.reduce((bytes, { size }) => bytes + size, 0);
		for (const { key, size } of all) {
			if (sum <= this.most) return;
			if (key === made) continue;
			// Somebody may be reading it on a system that lets no such file go: it goes another time.
			const isAway = await rm(`${this.folder}/${key}.mp4`).then(() => true, () => false);
			if (!isAway) continue;
			sum -= size;
			this.#gone.add(key);
		}
	}
}
