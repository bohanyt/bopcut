// The files of the projects on the server's side: the folders a person opened, a path checked
// against them, what a file is (ffprobe), and a copy in the project's own folder.
//
// Nothing outside the opened folders and the project's own copies is read, named or served. A path
// is followed to where it really is first (a link or a junction inside an opened folder that leads
// out of it is outside), and compared after that.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, parse, relative, resolve } from "node:path";
import { renameSoon } from "./disk.js";
import { modelOf } from "./model-file.js";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";
import { isBuilding, LARGEST } from "./buildings.js";
import { isOtherModel, LARGEST_MODEL } from "./other-models.js";
import { fontOf, LARGEST_FONT } from "./font-file.js";
import { headOfHdr } from "./hdr.js";
import { LARGEST_LOTTIE, lottieFacts } from "../web/sources/lottie-facts.js";
import { alike, copyOne, shareOne } from "./same.js";
import { Coming, sentName } from "./unfinished.js";

const FOLDERS = ".folders.json";
/** How long a file that can't be taken away waits for the next try, in milliseconds. */
const AGAIN = 2000;
/** The largest folder of newer files that is looked through. */
const NEWER = { files: 2000, deep: 8 };
/** What a file is, by its ending: for a list of a folder. What is brought in is read by ffprobe. */
const KINDS = {
	video: ["mp4", "m4v", "mov", "webm", "mkv", "avi", "mts", "m2ts", "mpg", "mpeg", "ogv", "wmv", "flv", "3gp"],
	audio: ["mp3", "m4a", "aac", "wav", "ogg", "opus", "flac", "wma", "aif", "aiff"],
	image: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "svg", "heic", "heif", "hdr", "lottie"],
	model: ["glb", "gltf", "vrm", "fbx", "obj", "dae", "stl", "ply", "litematic", "schem", "schematic", "nbt"],
	lut: ["cube"],
	font: ["ttf", "otf", "woff", "woff2"],
};
/** The most entries of one folder that are answered. */
const MOST_ENTRIES = 5000;
/** A search for a missing file ends after this many entries, or milliseconds. */
const SEARCH = { entries: 200000, time: 10000 };
const slashes = (path) => path.replaceAll("\\", "/");

/** Whether `path` is below `folder`. Both are where they really are. */
export function below(folder, path) {
	const way = relative(folder, path);
	return way !== "" && !way.startsWith("..") && !isAbsolute(way);
}

/** A rate as ffprobe writes it: "30000/1001", "25/1", "0/0". */
function rateOf(written) {
	const [over, under = "1"] = String(written ?? "").split("/");
	const rate = Number(over) / Number(under);
	return Number.isFinite(rate) && rate > 0 ? Math.round(rate * 1000) / 1000 : null;
}

/**
 * What ffprobe's answer (`-show_format -show_streams`, as JSON) says of a file: `kind` (video,
 * image or audio; null when it is none of them), `duration` in seconds, `width` and `height` as
 * they are shown (a phone's video is turned), `fps`, `audio` (how many audio tracks).
 */
export function factsOf(probe) {
	const streams = Array.isArray(probe?.streams) ? probe.streams : [];
	const picture = streams.find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic);
	const sounds = streams.filter((stream) => stream.codec_type === "audio");
	const format = String(probe?.format?.format_name ?? "");
	const length = [probe?.format?.duration, picture?.duration, sounds[0]?.duration].map(Number).find((n) => Number.isFinite(n) && n > 0) ?? null;
	// A picture is a "video" of one frame: its format says so, or it has one frame and no sound.
	const still = picture && !sounds.length && (/image2|_pipe|^(png|gif|webp|bmp|tiff|jpeg)/.test(format) ? Number(picture.nb_frames ?? 1) <= 1 : picture.nb_frames === "1");
	const out = { kind: picture ? (still ? "image" : "video") : sounds.length ? "audio" : null };
	if (out.kind !== "image" && length !== null) out.duration = Math.round(length * 1000) / 1000;
	if (picture) {
		const turn = Number(picture.side_data_list?.find((side) => side.rotation !== undefined)?.rotation ?? picture.tags?.rotate ?? 0);
		const turned = Math.abs(turn) % 180 === 90;
		const [width, height] = [Number(picture.width), Number(picture.height)];
		if (width > 0 && height > 0) Object.assign(out, turned ? { width: height, height: width } : { width, height });
		const rate = rateOf(picture.avg_frame_rate) ?? rateOf(picture.r_frame_rate);
		if (rate && out.kind === "video") out.fps = rate;
	}
	if (out.kind !== "image") out.audio = sounds.length;
	return out;
}

/** What a WAV file says of itself, as `factsOf`, for a computer without ffprobe: each recorded voice is one. Null for any other. */
async function wavFacts(path, size) {
	const file = await open(path);
	try {
		const head = Buffer.alloc(12);
		const { bytesRead } = await file.read(head, 0, 12, 0);
		if (bytesRead < 12 || head.toString("latin1", 0, 4) !== "RIFF" || head.toString("latin1", 8, 12) !== "WAVE") return null;
		let perSecond = 0;
		// Pieces of other programs may stand before the sound.
		for (let [at, left] = [12, 64]; left && at + 8 <= size; left--) {
			const piece = Buffer.alloc(20);
			await file.read(piece, 0, 20, at);
			const [name, long] = [piece.toString("latin1", 0, 4), piece.readUInt32LE(4)];
			// Plain numbers, whole or broken.
			if (name === "fmt " && [1, 3, 0xfffe].includes(piece.readUInt16LE(8))) perSecond = piece.readUInt32LE(16);
			if (name === "data") {
				const seconds = perSecond && Math.min(long, size - at - 8) / perSecond;
				return seconds > 0 ? { kind: "audio", duration: Math.round(seconds * 1000) / 1000, audio: 1 } : null;
			}
			at += 8 + long + (long % 2);
		}
		return null;
	} finally {
		await file.close();
	}
}

/** `{ fps, channels }` of ffprobe's answer: the rate as the fraction it is, `[30000, 1001]`, and how many channels each sound track has. */
export function tracksOf(probe) {
	const streams = Array.isArray(probe?.streams) ? probe.streams : [];
	const picture = streams.find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic);
	const [mean, base] = [picture?.avg_frame_rate, picture?.r_frame_rate].map((written) => (rateOf(written) ? written.split("/").map(Number) : null));
	const value = ([over, under = 1]) => over / under;
	// The mean of a short file is a little beside the rate it was made with.
	const fps = mean && base && Math.abs(value(mean) / value(base) - 1) < 0.002 ? base : (mean ?? base);
	return { ...(fps && { fps: [fps[0], fps[1] ?? 1] }), channels: streams.filter((stream) => stream.codec_type === "audio").map((stream) => Number(stream.channels) || 2) };
}

/** Asks ffprobe about a file, and answers what `read` makes of it. `null` when ffprobe is not installed. */
export function ffprobe(path, command = process.env.BLOOD_FFPROBE || "ffprobe", read = factsOf) {
	return new Promise((done, fail) => {
		// No window opens for it, and one that hangs is ended.
		execFile(command, ["-v", "error", ...ONLY_MEDIA, "-print_format", "json", "-show_format", "-show_streams", path], { windowsHide: true, timeout: 20000, maxBuffer: 8 << 20 }, (error, out) => {
			if (error?.code === "ENOENT") return done(null);
			if (error) return fail(new Refusal("call", `"${basename(path)}" can't be read as a video, a picture or a sound.`));
			try {
				done(read(JSON.parse(out)));
			} catch {
				fail(new Refusal("call", `"${basename(path)}" can't be read as a video, a picture or a sound.`));
			}
		});
	});
}

/** Runs a program of FFmpeg and answers what it printed. Null when it is not installed. */
function ran(command, args, timeout) {
	return new Promise((done, fail) => {
		execFile(command, args, { windowsHide: true, timeout, maxBuffer: 32 << 20 }, (error, out) => {
			if (error?.code === "ENOENT") done(null);
			else if (error) fail(error);
			else done(out);
		});
	});
}

/** A time that is this much later than the one asked for still counts: some files round to a thousandth. */
const ROUNDING = 0.001;

/** Where the clock of a file starts. Sound that begins a little before zero is only the coder's run-up, and does not count. */
const startOf = (answer) => Math.max(0, Number(answer?.format?.start_time) || 0);

/**
 * Out of ffprobe's answer about the packets around `seconds`, in seconds from where the file starts:
 *   start   when the picture starts that is shown then
 *   after   when the one before that starts
 *   key     when the last one up to it starts that can be read without others
 * `after` or `key` is left out when the packets don't reach back so far. Null when the file is over by then.
 */
export function pictureAt(answer, seconds) {
	const zero = startOf(answer);
	const length = Number(answer?.format?.duration);
	if (length > 0 && seconds > length + 0.1) return null;
	const all = (answer?.packets ?? [])
		.map((packet) => ({ start: Number(packet.pts_time ?? packet.dts_time) - zero, flags: String(packet.flags ?? "") }))
		// One marked D is there for the ones after it, and is not shown.
		.filter(({ start, flags }) => Number.isFinite(start) && !flags.includes("D"))
		.sort((a, b) => a.start - b.start);
	if (!all.length) return null;
	// A file whose sound comes first shows its first picture until then.
	const { start } = all.findLast((one) => one.start <= seconds + ROUNDING) ?? all[0];
	const after = all.findLast((one) => one.start < start)?.start;
	const key = all.findLast((one) => one.start <= start && one.flags.includes("K"))?.start;
	return { start, after, key };
}

/** So many seconds before the moment the packets are read from, further back when that was not enough. */
const BACK = [0, 5, 60, Infinity];

/**
 * Writes the picture a video shows at `seconds` to `to`, as a PNG. False when FFmpeg is not installed.
 * FFmpeg by itself takes the next picture after a time and not the one that is shown, so the file is
 * asked first when that one starts: this is right also for a file whose pictures are not equally long.
 */
export async function ffmpegStill(path, seconds, to, command = process.env.BLOOD_FFMPEG || "ffmpeg", asked = process.env.BLOOD_FFPROBE || "ffprobe") {
	const none = () => new Refusal("call", `No picture could be taken out of "${basename(path)}" at ${seconds} s.`);
	try {
		const read = await ran(asked, ["-v", "error", ...ONLY_MEDIA, "-of", "json", "-select_streams", "v:0", "-show_entries", "format=start_time:stream=color_space,height", path], 20000);
		if (read === null) return false;
		const file = JSON.parse(read);
		// Without a word of how its colours were written, FFmpeg takes a video for Rec. 601. The preview does
		// so with a small one only (web/sources/video.js).
		const { color_space: matrix = "unknown", height } = file.streams?.[0] ?? {};
		const colours = matrix === "unknown" && height >= 720 ? ["scale=in_color_matrix=bt709"] : [];
		const at = seconds + startOf(file);
		// FFmpeg counts from the very first sound or picture, also from one before zero.
		const early = Math.max(0, -(Number(file.format?.start_time) || 0));
		let shown = null;
		for (const back of BACK) {
			const from = at - back > 0 ? (at - back).toFixed(6) : "";
			// To a second after it: pictures lie in another order in a file than they are shown in.
			const args = ["-v", "error", ...ONLY_MEDIA, "-of", "json", "-select_streams", "v:0", "-read_intervals", `${from}%${(at + 1).toFixed(6)}`];
			args.push("-show_entries", "packet=pts_time,dts_time,flags:format=start_time,duration", path);
			shown = pictureAt(JSON.parse(await ran(asked, args, 60000)), seconds);
			// A jump in some files (.ts) ends between two pictures that can be read without others.
			if ((shown?.key !== undefined && shown.after !== undefined) || !from) break;
		}
		if (!shown) throw none();
		// For the same reason FFmpeg jumps to a second before that one, and reads on from there.
		const jump = Math.max(0, (shown.key ?? 0) - 1);
		// Between two pictures, and not close to one: FFmpeg rounds when they start.
		// And by the file's own clock: older ones count wrong after a jump in some files (.ts).
		const on = shown.after === undefined ? [] : [`select=gte(t\\,${((shown.after + shown.start) / 2 + startOf(file)).toFixed(6)})`];
		const looks = [...on, ...colours].join();
		const args = ["-v", "error", "-nostdin", "-y", "-copyts", "-ss", (jump + early).toFixed(6), ...ONLY_MEDIA, "-i", path, ...(looks ? ["-vf", looks] : [])];
		args.push("-map", "0:v:0", "-frames:v", "1", "-c:v", "png", "-f", "image2", "-update", "1", to);
		if ((await ran(command, args, 60000)) === null) return false;
	} catch {
		throw none();
	}
	if (!((await stat(to).catch(() => null))?.size > 0)) throw none();
	return true;
}

/**
 * Makes a video of a GIF: `to` is an MP4 of the same length, cut to an even size. False when it stays a picture:
 * it has one frame, or something shows through it, which an MP4 can't hold, or FFmpeg can't do it here. A GIF that
 * stays a picture still moves, round and round, but has no length to trim.
 */
export async function ffmpegVideo(path, to, command = process.env.BLOOD_FFMPEG || "ffmpeg", asked = process.env.BLOOD_FFPROBE || "ffprobe") {
	try {
		const read = await ran(asked, ["-v", "error", ...ONLY_MEDIA, "-of", "json", "-count_packets", "-select_streams", "v:0", "-show_entries", "stream=nb_read_packets,r_frame_rate", path], 20000);
		const { nb_read_packets: frames, r_frame_rate: rate } = JSON.parse(read ?? "{}").streams?.[0] ?? {};
		if (!(Number(frames) > 1)) return false;
		// Its list of colours may name a clear one only to say "as before": what counts is what is seen.
		const lowest = "format=rgba,alphaextract,signalstats,metadata=print:key=lavfi.signalstats.YMIN:file=-";
		const seen = [...String(await ran(command, ["-v", "error", "-nostdin", ...ONLY_MEDIA, "-i", path, "-vf", lowest, "-f", "null", "-"], 60000)).matchAll(/YMIN=(\d+)/g)];
		if (!seen.length || seen.some(([, least]) => Number(least) < 255)) return false;
		const look = `fps=${rateOf(rate) <= 50 ? rate : 50},crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`;
		const colours = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
		await ran(command, ["-v", "error", "-nostdin", "-y", ...ONLY_MEDIA, "-i", path, "-vf", look, "-c:v", "libx264", "-crf", "14", ...colours, "-movflags", "+faststart", "-f", "mp4", to], 120000);
		return (await stat(to)).size > 0;
	} catch {
		await rm(to, { force: true }).catch(() => {});
		return false;
	}
}

/** What an `.hdr` says of itself before its points. */
async function headOf(path) {
	const file = await open(path);
	try {
		const { bytesRead, buffer } = await file.read(Buffer.alloc(65536), 0, 65536, 0);
		return headOfHdr(buffer.subarray(0, bytesRead));
	} catch (error) {
		throw error.name === "Refusal" ? new Refusal("call", `"${basename(path)}": ${error.message}`) : error;
	} finally {
		await file.close();
	}
}

/** What a file is by its name: video, audio, image, model (3D), lut (colours), font, or null. */
export function kindOf(name) {
	const ending = extname(name).slice(1).toLowerCase();
	return Object.keys(KINDS).find((kind) => KINDS[kind].includes(ending)) ?? null;
}

export class Files {
	#folders = [];
	/** Folders whose files projects play, though the person did not open them here: they are in no list (older.js). A project gets those of its own bin only. */
	#used = [];

	/**
	 * `root` is the folder of the projects, `outside` what is kept there (outside.js). `folders` are
	 * opened from the start; the ones a person opened later are remembered in the root. `probe(path)`
	 * answers what a file is, as `factsOf`, or null when it can't say. `still(path, seconds, to)` writes
	 * a picture of a video, `video(path, to)` a video of a GIF.
	 */
	constructor({ root, outside, folders = [], probe = ffprobe, still = ffmpegStill, video = ffmpegVideo }) {
		this.root = root.replace(/[\\/]+$/, "");
		this.outside = outside;
		/** The files that have their name in a project and are in no list yet (unfinished.js). */
		this.coming = new Coming(outside);
		this.probe = probe;
		this.still = still;
		this.video = video;
		let remembered = [];
		try {
			if (existsSync(`${this.root}/${FOLDERS}`)) remembered = JSON.parse(readFileSync(`${this.root}/${FOLDERS}`, "utf8"));
		} catch {
			remembered = [];
		}
		for (const folder of [...(Array.isArray(remembered) ? remembered : []), ...folders]) {
			const path = slashes(resolve(String(folder)));
			if (!this.#folders.includes(path)) this.#folders.push(path);
		}
	}

	/** The folders a person opened. */
	get folders() {
		return [...this.#folders];
	}

	/** Lets the files below `folder` be read where they are, by the projects that have them in their bin. */
	use(folder) {
		const path = slashes(resolve(String(folder)));
		if (!this.#used.includes(path)) this.#used.push(path);
	}

	/** Whether there are such folders, and whether a file lies in one. */
	get hasUsed() {
		return this.#used.length > 0;
	}
	isUsed(path) {
		return this.#used.some((folder) => below(folder, resolve(path)));
	}

	/** Opens a folder, for good. Only the person does this: no agent's call leads here. */
	async open(folder) {
		const path = slashes(await realpath(resolve(String(folder))).catch(() => ""));
		if (!path || !(await stat(path)).isDirectory()) throw new Refusal("call", `There is no folder "${folder}".`);
		if (resolve(parse(path).root) === resolve(path)) throw new Refusal("call", `"${path}" is a whole disk. Open a folder in it.`);
		if (!this.#folders.includes(path)) this.#folders.push(path);
		await this.#remember();
		return path;
	}

	/** Closes a folder. The files in it that are in a bin stay in it, and are not served any more. */
	async shut(folder) {
		const path = slashes(resolve(String(folder)));
		const at = this.#folders.indexOf(path);
		if (at < 0) throw new Refusal("call", `The folder "${folder}" is not opened.`);
		this.#folders.splice(at, 1);
		await this.#remember();
	}

	async #remember() {
		await writeFile(`${this.root}/${FOLDERS}.new`, JSON.stringify(this.#folders));
		await renameSoon(`${this.root}/${FOLDERS}.new`, `${this.root}/${FOLDERS}`);
	}

	/**
	 * What lies in an opened folder, or in one below it: the folders, then the files that can be brought
	 * in, by name. `{ entries: [{ name, path, kind, bytes }], more }`; `kind` is folder, video, audio or image.
	 */
	async look(folder) {
		const real = typeof folder === "string" && folder.trim() && !folder.includes("\0") ? await realpath(resolve(folder)).catch(() => null) : null;
		let open = false;
		for (const one of this.#folders) {
			const at = real && (await realpath(one).catch(() => null));
			if (at && (at === real || below(at, real))) open = true;
		}
		if (!open) throw new Refusal("closed", `"${folder}" is not an opened folder, or below one.`);
		const found = await readdir(real, { withFileTypes: true }).catch(() => {
			throw new Refusal("missing", `The folder "${folder}" can't be read.`);
		});
		const entries = [];
		for (const one of found) {
			if (one.name.startsWith(".") || one.name.startsWith("$")) continue;
			// A link is followed when it is used, and refused then if it leads out.
			const kind = one.isDirectory() ? "folder" : one.isFile() ? kindOf(one.name) : null;
			if (kind) entries.push({ name: one.name, path: slashes(`${real}/${one.name}`), kind });
		}
		const order = (one) => (one.kind === "folder" ? 0 : 1);
		entries.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name, "en", { numeric: true }));
		const shown = entries.slice(0, MOST_ENTRIES);
		for (const one of shown) if (one.kind !== "folder") one.bytes = (await stat(one.path).catch(() => null))?.size;
		return { entries: shown, more: entries.length - shown.length };
	}

	/**
	 * Where a file really is: `asked` is a whole path, or one counted from an opened folder. Refused
	 * when it is no file in an opened folder or among the project's own copies. With `folder` it is a folder.
	 */
	async find(project, asked, { folder: isFolder = false } = {}) {
		if (typeof asked !== "string" || !asked.trim() || asked.includes("\0")) throw new Refusal("call", '"path" is where the file is, as "path":"take 1.mp4".');
		const own = this.outside.copies(project);
		const places = [...this.#folders, own, ...this.#used];
		const tried = isAbsolute(asked) ? [asked] : [...this.#folders, own].map((folder) => resolve(folder, asked));
		let leads = false;
		for (const path of tried) {
			const real = await realpath(path).catch(() => null);
			if (!real) continue;
			for (const folder of places) {
				const at = await realpath(folder).catch(() => null);
				if (!at || !(real === at || below(at, real))) continue;
				if (this.#used.includes(folder) && !this.#plays(project, asked, slashes(real))) continue;
				const about = await stat(real);
				if (isFolder ? about.isDirectory() : about.isFile()) return slashes(real);
				if (isFolder) throw new Refusal("call", `"${asked}" is a file. Send the folder it is in.`);
				throw new Refusal("call", `"${asked}" is a folder. media.list with "folders":true shows the files in it.`);
			}
			leads = true;
		}
		const opened = this.#folders.length ? `The opened folders are: ${this.#folders.join(", ")}.` : 'No folder is opened yet. Ask the person to press "Open folder" in the editor, under Media.';
		if (leads) throw new Refusal("call", `"${asked}" is outside the folders the person opened. ${opened}`);
		if (isFolder || isAbsolute(asked) || /[\\/]/.test(asked)) throw new Refusal("call", `There is no ${isFolder ? "folder" : "file"} "${asked}". ${opened}`);
		// People leave the ending out, or write large what is small on the disk.
		const there = [];
		for (const folder of this.#folders) there.push(...((await this.look(folder).catch(() => null))?.entries ?? []).filter((one) => one.kind !== "folder"));
		const plain = (name) => name.toLowerCase().replace(/\.[a-z0-9]{1,5}$/, "");
		const same = there.filter((one) => one.name.toLowerCase() === asked.trim().toLowerCase());
		const near = same.length ? same : there.filter((one) => plain(one.name) === asked.trim().toLowerCase());
		if (near.length === 1) return this.find(project, near[0].path);
		const names = (near.length ? near : there).map((one) => `"${one.name}"`);
		const list = names.length ? ` In them: ${names.slice(0, 12).join(", ")}${names.length > 12 ? ` and ${names.length - 12} more` : ""}.` : "";
		throw new Refusal("call", `There is no file "${asked}". ${opened}${list}`);
	}

	/** Whether the file `real`, which was asked for as `asked`, is in the bin of this project. */
	#plays(project, asked, real) {
		return (this.outside.kept(project, "media")?.files ?? []).some(({ path }) => path === asked || path === real);
	}

	/**
	 * Looks through the opened folders for a file that is not where it was: `name` as it was on the
	 * disk, `also` what the project calls it, and its length in `bytes` where that is known; without it no file is taken for it. Answers `{ path }` when it is found: the same
	 * name and length, or one file alone with that length and ending under another name. Otherwise
	 * `{ path: null, named, whole }`: files that have only the name, and whether all was seen.
	 */
	async search({ name, also = name, bytes }, { entries = SEARCH.entries, time = SEARCH.time } = {}) {
		const until = Date.now() + time;
		const wanted = [name, also].map((one) => one.toLowerCase());
		const ending = extname(wanted[0]);
		const named = [];
		const alike = [];
		let left = entries;
		// One opened folder may be inside another: a set takes each folder once, and the loop sees the
		// ones that are added on the way.
		const folders = new Set(this.#folders);
		for (const folder of folders) {
			if (left <= 0 || Date.now() > until) return { path: null, named, whole: false };
			// Links are not followed: what they lead to is in an opened folder already, or outside.
			for (const one of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
				left -= 1;
				if (one.name.startsWith(".") || one.name.startsWith("$") || one.name === "node_modules") continue;
				const path = slashes(`${folder}/${one.name}`);
				if (one.isDirectory()) folders.add(path);
				if (!one.isFile()) continue;
				const same = wanted.includes(one.name.toLowerCase());
				if (!same && (bytes === undefined || extname(one.name).toLowerCase() !== ending)) continue;
				const size = (await stat(path).catch(() => null))?.size;
				if (size === undefined) continue;
				if (same && size === bytes) return { path };
				if (same) named.push(path);
				else if (size === bytes) alike.push(path);
			}
		}
		return alike.length === 1 && !named.length ? { path: alike[0] } : { path: null, named: [...named, ...alike], whole: true };
	}

	/** What a file is, with its length in bytes. `unread` when nothing here can read it. */
	async facts(path) {
		const { size } = await stat(path);
		if (isBuilding(path)) {
			// What it holds is read when its model is made (buildings.js).
			if (size > LARGEST) throw new Refusal("call", `"${basename(path)}" is larger than ${LARGEST / 1048576} MB. Save a smaller part of it.`);
			return { kind: "model", bytes: size };
		}
		if (isOtherModel(path)) {
			if (size > LARGEST_MODEL) throw new Refusal("call", `"${basename(path)}" is larger than ${LARGEST_MODEL / 1048576} MB.`);
			return { kind: "model", bytes: size };
		}
		if (kindOf(path) === "model") {
			if (!modelOf(path)) throw new Refusal("call", `"${basename(path)}" can't be read as a 3D model.`);
			return { kind: "model", bytes: size };
		}
		if (kindOf(path) === "lut") {
			// Its size stands before the colours, after a title and some words at most.
			const file = await open(path);
			const { bytesRead, buffer } = await file.read(Buffer.alloc(8192), 0, 8192, 0).finally(() => file.close());
			if (!/^\s*LUT_[13]D_SIZE\s+\d+/m.test(buffer.toString("latin1", 0, bytesRead))) throw new Refusal("call", `"${basename(path)}" can't be read as a file of colors.`);
			return { kind: "lut", bytes: size };
		}
		if (kindOf(path) === "font") {
			try {
				if (size > LARGEST_FONT) throw Error(`it is larger than ${LARGEST_FONT >> 20} MB`);
				return { kind: "font", ...fontOf(await readFile(path)), bytes: size };
			} catch (error) {
				throw new Refusal("call", `"${basename(path)}" can't be read as a font: ${error.code ? "it can't be opened" : error.message}.`);
			}
		}
		if (/\.hdr$/i.test(path)) {
			const { width, height } = await headOf(path);
			return { kind: "image", width, height, bytes: size };
		}
		// An FFmpeg of some years ago does not know such a photo. What it holds is read when its JPEG is made (heic.js).
		if (/\.hei[cf]$/i.test(path)) return { kind: "image", bytes: size };
		// A `.json` may be one too, and is what it was before when it is not.
		if (/\.(lottie|json)$/i.test(path)) {
			const facts = size > LARGEST_LOTTIE ? null : await lottieFacts(await readFile(path));
			if (!facts && /\.lottie$/i.test(path)) throw new Refusal("call", `"${basename(path)}" is no Lottie animation that can be read. One has up to ${LARGEST_LOTTIE / 1048576} MB.`);
			if (facts) return { kind: "image", width: facts.width, height: facts.height, bytes: size };
		}
		const read = (await this.probe(path)) ?? (/\.wav$/i.test(path) ? await wavFacts(path, size) : null);
		if (!read) return { bytes: size, unread: true };
		// A picture that moves by itself is shown as a picture: a page plays no video out of it.
		if (read.kind === "video" && kindOf(path) === "image") return { kind: "image", width: read.width, height: read.height, bytes: size };
		return { ...read, bytes: size };
	}

	#tracks = new Map();
	/** The exact rate of a film and the channels of its sound tracks (`tracksOf`), or null where nothing can read it. Asked once. */
	async tracks(path) {
		const { size, mtimeMs } = await stat(path);
		const stamp = `${size} ${mtimeMs}`;
		const before = this.#tracks.get(path);
		if (before?.stamp === stamp) return before.known;
		const known = await ffprobe(path, undefined, tracksOf).catch(() => null);
		if (known) this.#tracks.set(path, { stamp, known });
		return known;
	}

	/** Copies a file into the project's own folder under `name`, and answers where the copy is. */
	async copy(project, path, name) {
		const folder = this.outside.copies(project);
		await mkdir(folder, { recursive: true });
		const to = `${folder}/${name}`;
		if (!below(resolve(folder), resolve(to)) || existsSync(to) || this.coming.has(project, name)) throw new Refusal("call", `"${name}" is no name for a copy.`);
		await this.coming.begins(project, name);
		await copyOne(this.root, path, to).catch((error) => {
			this.coming.ends(project, name);
			throw error;
		});
		return slashes(to);
	}

	/** A place in the project's own folder for a file that is being sent. What was left there by a server that stopped goes. */
	async place(project) {
		const folder = this.outside.copies(project);
		await mkdir(folder, { recursive: true });
		await this.coming.clear(project);
		// A version of the editor that did not write whose it is, and one whose number another program has now.
		for (const name of await readdir(folder)) {
			if (!/^\.sent-.*\.part$/.test(name)) continue;
			const old = await stat(`${folder}/${name}`).catch(() => null);
			if (old && Date.now() - old.mtimeMs > 86400000) await rm(`${folder}/${name}`, { force: true }).catch(() => {});
		}
		return slashes(`${folder}/${sentName(randomUUID())}`);
	}

	/** Gives a file that was sent its name in the project's own folder, and answers where it is. */
	async settle(project, part, name) {
		const folder = this.outside.copies(project);
		const to = `${folder}/${name}`;
		await mkdir(folder, { recursive: true });
		// Looked at and taken in one go: of two files that want one name at once, the second is told, and gets another.
		if (!below(resolve(folder), resolve(to)) || existsSync(to) || this.coming.has(project, name)) throw new Refusal("call", `"${name}" is no name for a copy.`);
		await this.coming.begins(project, name);
		await renameSoon(part, to).catch((error) => {
			this.coming.ends(project, name);
			throw error;
		});
		await shareOne(this.root, to);
		return slashes(await realpath(to));
	}

	/** The names of the copies a project holds. */
	async copies(project) {
		return (await readdir(this.outside.copies(project)).catch(() => [])).filter((name) => !name.endsWith(".part"));
	}

	/** Takes a copy away again. Only what lies in the project's own folder goes. */
	async drop(project, path) {
		const real = await realpath(path).catch(() => null);
		// Somebody else took it away before.
		if (!real && !existsSync(path) && resolve(path) === resolve(this.outside.copies(project), basename(path))) this.coming.ends(project, basename(path));
		if (!real || !below(await this.own(project), real)) return;
		await this.#away(project, real);
	}

	/** The files that could not be taken away yet, by their paths, and the timer that tries again: it is set while there are some. */
	#owed = new Map();
	#again = null;

	async #away(project, path) {
		try {
			await rm(path, { force: true });
		} catch {
			// The disk can't be written to now, or another program reads the file.
			this.#owed.set(path, project);
			this.#again ??= setTimeout(() => this.#tryAgain(), AGAIN);
			this.#again.unref?.();
			return;
		}
		this.#owed.delete(path);
		this.coming.ends(project, basename(path));
	}

	async #tryAgain() {
		this.#again = null;
		for (const [path, project] of [...this.#owed]) {
			// Somebody took it into the list meanwhile.
			const isListed = (this.outside.kept(project, "media")?.files ?? []).some((file) => basename(String(file.path)) === basename(path));
			if (isListed) this.#owed.delete(path);
			else await this.#away(project, path);
		}
	}

	/** The project's own folder for files, where it really is. */
	async own(project) {
		const folder = resolve(this.outside.copies(project));
		return realpath(folder).catch(() => folder);
	}

	/**
	 * What lies in the opened folders and is not in the bin, a few folders deep:
	 * `[{ folder, files, more }]`, with each file by its path from the folder. In one go, without
	 * waiting: it is part of a call.
	 */
	unused(bin, { most = 40, entries = 2000, deep = 3 } = {}) {
		const known = new Set((bin?.files ?? []).map((file) => file.path));
		let left = entries;
		return this.#folders.map((folder) => {
			const files = [];
			const places = [{ at: "", depth: 0 }];
			let more = false;
			for (const { at, depth } of places) {
				let inside = [];
				try {
					inside = left > 0 ? readdirSync(`${folder}/${at}`, { withFileTypes: true }) : [];
				} catch {
					// A folder that is gone, or that may not be read, has nothing to offer.
				}
				if (left <= 0) more = true;
				left -= inside.length;
				inside.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
				for (const one of inside) {
					if (one.name.startsWith(".") || one.name.startsWith("$") || one.name === "node_modules") continue;
					if (one.isDirectory() && depth < deep) places.push({ at: `${at}${one.name}/`, depth: depth + 1 });
					if (!one.isFile() || !kindOf(one.name) || known.has(`${folder}/${at}${one.name}`)) continue;
					if (files.length < most) files.push(at + one.name);
					else more = true;
				}
			}
			return { folder, files, ...(more && { more }) };
		});
	}

	/** The ids of the bin's files that are not where they were. */
	gone(bin) {
		return (bin?.files ?? []).filter((file) => typeof file?.path !== "string" || !existsSync(file.path)).map((file) => file.id);
	}

	/**
	 * What the media files in a folder are to those of the project (`bin`), a few folders deep:
	 * `[{ shown, path }]`, with `media`, the file of the project that has its name, and `different` when its bytes are
	 * others, then with its facts, or `why` it can't be read. `unsure` when more than one could be meant and their folders
	 * don't tell. Only names are compared before that, so a large folder is seen quickly.
	 */
	async newer(project, asked, bin) {
		const root = await this.find(project, asked, { folder: true });
		const found = [];
		const look = async (folder, inside) => {
			if (inside.length > NEWER.deep) throw new Refusal("call", `"${asked}" goes more than ${NEWER.deep} folders deep. Send a folder further in.`);
			// Links are not followed, as in `search`.
			for (const one of await readdir(folder, { withFileTypes: true })) {
				if (one.name.startsWith(".") || one.name.startsWith("$") || one.name === "node_modules") continue;
				const path = `${folder}/${one.name}`;
				if (one.isDirectory()) await look(path, [...inside, one.name]);
				else if (one.isFile() && kindOf(one.name)) found.push({ shown: [...inside, one.name].join("/"), path });
				if (found.length > NEWER.files) throw new Refusal("call", `"${asked}" has more than ${NEWER.files} files. Send a folder further in.`);
			}
		};
		await look(root, []);
		// How many folders two paths have in common, counted from the file.
		const partsOf = (path) => slashes(path).toLowerCase().split("/").slice(0, -1).reverse();
		const shared = (a, b) => {
			const [x, y] = [partsOf(a), partsOf(b)];
			const end = x.findIndex((part, i) => part !== y[i]);
			return end < 0 ? x.length : end;
		};
		const same = (one, file) => String(file.name).toLowerCase() === basename(one.path).toLowerCase();
		/** The one of `list` that has the most folders in common, when it is one alone. */
		const closest = (list, sharedWith) => {
			if (list.length < 2) return list[0];
			const most = Math.max(...list.map(sharedWith));
			const best = list.filter((each) => sharedWith(each) === most);
			return most > 0 && best.length === 1 ? best[0] : undefined;
		};
		const out = [];
		for (const one of found) {
			const files = bin.filter((file) => same(one, file));
			if (!files.length) {
				out.push(one);
				continue;
			}
			const file = closest(files, (each) => shared(one.shown, each.path ?? ""));
			const others = found.filter((each) => file && same(each, file));
			if (!file || closest(others, (each) => shared(each.shown, file.path ?? "")) !== one) {
				out.push({ ...one, unsure: true });
				continue;
			}
			out.push({ ...one, media: file.id, ...(await this.#newerOf(file, one.path)) });
		}
		return out;
	}

	/**
	 * Where files that are gone (`others`) are now, seen from one that was found: it was at `was` and is at `now`. They
	 * lie as they lay to it before, or beside it: `[{ file, path, bytes }]`, one with the same length in bytes first.
	 */
	async beside(project, was, now, others) {
		const [from, to] = [dirname(was), dirname(now)];
		const out = [];
		for (const file of others) {
			const spots = [file.path && was && resolve(to, relative(from, file.path)), file.path && resolve(to, basename(slashes(file.path))), resolve(to, basename(slashes(file.name)))];
			const there = [];
			for (const spot of new Set(spots.filter(Boolean))) {
				const path = await this.find(project, spot).catch(() => null);
				if (path && path !== now && !there.some((one) => one.path === path)) there.push({ file, path, bytes: (await stat(path)).size });
			}
			const best = there.find(({ bytes }) => bytes === file.bytes) ?? there[0];
			if (best) out.push(best);
		}
		return out;
	}

	/** Whether the file at `path` has other bytes than the one the project knows, and what it is then. */
	async #newerOf(file, path) {
		const [was, now] = await Promise.all([file.path, path].map((each) => stat(each ?? "").catch(() => null)));
		if (!now) return { different: true, why: "it can't be read" };
		// The tool may have written over the very file the project plays: its length is all that is known of what was there.
		const isSame = slashes(file.path ?? "") === path ? file.bytes === now.size : was?.size === now.size && (await alike(file.path, path));
		if (isSame) return { different: false };
		try {
			const { unread: _, ...facts } = await this.facts(path);
			return { different: true, ...facts, ...(facts.kind === null && { why: "it can't be read" }) };
		} catch (error) {
			if (error?.name !== "Refusal") throw error;
			return { different: true, why: error.message };
		}
	}
}
