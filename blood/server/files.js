// The files of the projects on the server's side: the folders a person opened, a path checked
// against them, what a file is (ffprobe), and a copy in the project's own folder.
//
// Nothing outside the opened folders and the project's own copies is read, named or served. A path
// is followed to where it really is first (a link or a junction inside an opened folder that leads
// out of it is outside), and compared after that.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, parse, relative, resolve } from "node:path";
import { modelOf } from "./model-file.js";
import { Refusal } from "./refusal.js";

const FOLDERS = ".folders.json";
/** What a file is, by its ending: for a list of a folder. What is brought in is read by ffprobe. */
const KINDS = {
	video: ["mp4", "m4v", "mov", "webm", "mkv", "avi", "mts", "m2ts", "mpg", "mpeg", "ogv", "wmv", "flv", "3gp"],
	audio: ["mp3", "m4a", "aac", "wav", "ogg", "opus", "flac", "wma", "aif", "aiff"],
	image: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "svg", "heic"],
	model: ["glb"],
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

/** Asks ffprobe about a file. `null` when ffprobe is not installed. */
export function ffprobe(path, command = process.env.BLOOD_FFPROBE || "ffprobe") {
	return new Promise((done, fail) => {
		// No window opens for it, and one that hangs is ended.
		execFile(command, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path], { windowsHide: true, timeout: 20000, maxBuffer: 8 << 20 }, (error, out) => {
			if (error?.code === "ENOENT") return done(null);
			if (error) return fail(new Refusal("call", `"${basename(path)}" can't be read as a video, a picture or a sound.`));
			try {
				done(factsOf(JSON.parse(out)));
			} catch {
				fail(new Refusal("call", `"${basename(path)}" can't be read as a video, a picture or a sound.`));
			}
		});
	});
}

/**
 * Writes the picture a video shows at `seconds` to `to`, as a PNG. False when FFmpeg is not installed.
 * At the very end a video has no picture for the last moment: then it is the one just before.
 */
export async function ffmpegStill(path, seconds, to, command = process.env.BLOOD_FFMPEG || "ffmpeg") {
	for (const at of [seconds, Math.max(0, seconds - 0.1)]) {
		const args = ["-v", "error", "-nostdin", "-y", "-ss", at.toFixed(4), "-i", path, "-map", "0:v:0", "-frames:v", "1", "-c:v", "png", "-f", "image2", "-update", "1", to];
		const error = await new Promise((done) => execFile(command, args, { windowsHide: true, timeout: 60000 }, (failed) => done(failed)));
		if (error?.code === "ENOENT") return false;
		if ((await stat(to).catch(() => null))?.size > 0) return true;
	}
	throw new Refusal("call", `No picture could be taken out of "${basename(path)}" at ${seconds} s.`);
}

/** What a file is by its name: video, audio, image, model (3D), or null. */
export function kindOf(name) {
	const ending = extname(name).slice(1).toLowerCase();
	return Object.keys(KINDS).find((kind) => KINDS[kind].includes(ending)) ?? null;
}

export class Files {
	#folders = [];

	/**
	 * `root` is the folder of the projects, `outside` what is kept there (outside.js). `folders` are
	 * opened from the start; the ones a person opened later are remembered in the root. `probe(path)`
	 * answers what a file is, as `factsOf`, or null when it can't say. `still(path, seconds, to)` writes
	 * a picture of a video.
	 */
	constructor({ root, outside, folders = [], probe = ffprobe, still = ffmpegStill }) {
		this.root = root.replace(/[\\/]+$/, "");
		this.outside = outside;
		this.probe = probe;
		this.still = still;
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
		await rename(`${this.root}/${FOLDERS}.new`, `${this.root}/${FOLDERS}`);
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
	 * when it is no file in an opened folder or among the project's own copies.
	 */
	async find(project, asked) {
		if (typeof asked !== "string" || !asked.trim() || asked.includes("\0")) throw new Refusal("call", '"path" is where the file is, as "path":"take 1.mp4".');
		const own = this.outside.copies(project);
		const places = [...this.#folders, own];
		const tried = isAbsolute(asked) ? [asked] : places.map((folder) => resolve(folder, asked));
		let leads = false;
		for (const path of tried) {
			const real = await realpath(path).catch(() => null);
			if (!real) continue;
			for (const folder of places) {
				const at = await realpath(folder).catch(() => null);
				if (at && below(at, real) && (await stat(real)).isFile()) return slashes(real);
			}
			leads = true;
		}
		const opened = this.#folders.length ? `The opened folders are: ${this.#folders.join(", ")}.` : "No folder is opened yet: the person opens one in the editor.";
		throw new Refusal("call", leads ? `"${asked}" is outside the folders the person opened. ${opened}` : `There is no file "${asked}". ${opened}`);
	}

	/**
	 * Looks through the opened folders for a file that is not where it was: `name` as it was on the
	 * disk, and its length in `bytes` where that is known. Answers `{ path }` when it is found: the same
	 * name and length, or one file alone with that length and ending under another name. Otherwise
	 * `{ path: null, named, whole }`: files with the name and another length, and whether all was seen.
	 */
	async search({ name, bytes }, { entries = SEARCH.entries, time = SEARCH.time } = {}) {
		const until = Date.now() + time;
		const wanted = name.toLowerCase();
		const ending = extname(wanted);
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
				const same = one.name.toLowerCase() === wanted;
				if (!same && (bytes === undefined || extname(one.name).toLowerCase() !== ending)) continue;
				const size = (await stat(path).catch(() => null))?.size;
				if (size === undefined) continue;
				if (same && (bytes === undefined || size === bytes)) return { path };
				if (same) named.push(path);
				else if (size === bytes) alike.push(path);
			}
		}
		return alike.length === 1 && !named.length ? { path: alike[0] } : { path: null, named: [...named, ...alike], whole: true };
	}

	/** What a file is, with its length in bytes. `unread` when nothing here can read it. */
	async facts(path) {
		const { size } = await stat(path);
		if (kindOf(path) === "model") {
			if (!modelOf(path)) throw new Refusal("call", `"${basename(path)}" can't be read as a 3D model.`);
			return { kind: "model", bytes: size };
		}
		const read = await this.probe(path);
		return read ? { ...read, bytes: size } : { bytes: size, unread: true };
	}

	/** Copies a file into the project's own folder under `name`, and answers where the copy is. */
	async copy(project, path, name) {
		const folder = this.outside.copies(project);
		await mkdir(folder, { recursive: true });
		const to = `${folder}/${name}`;
		if (!below(resolve(folder), resolve(to)) || existsSync(to)) throw new Refusal("call", `"${name}" is no name for a copy.`);
		// A copy that was cut short is never taken for the file.
		await copyFile(path, `${to}.part`);
		await rename(`${to}.part`, to);
		return slashes(to);
	}

	/** A place in the project's own folder for a file that is being sent. What was left there by a server that stopped goes. */
	async place(project) {
		const folder = this.outside.copies(project);
		await mkdir(folder, { recursive: true });
		for (const name of await readdir(folder)) {
			if (!/^\.sent-.*\.part$/.test(name)) continue;
			const old = await stat(`${folder}/${name}`).catch(() => null);
			if (old && Date.now() - old.mtimeMs > 86400000) await rm(`${folder}/${name}`, { force: true }).catch(() => {});
		}
		return slashes(`${folder}/.sent-${randomUUID()}.part`);
	}

	/** Gives a file that was sent its name in the project's own folder, and answers where it is. */
	async settle(project, part, name) {
		const folder = this.outside.copies(project);
		const to = `${folder}/${name}`;
		if (!below(resolve(folder), resolve(to)) || existsSync(to)) throw new Refusal("call", `"${name}" is no name for a copy.`);
		await rename(part, to);
		return slashes(await realpath(to));
	}

	/** The names of the copies a project holds. */
	async copies(project) {
		return (await readdir(this.outside.copies(project)).catch(() => [])).filter((name) => !name.endsWith(".part"));
	}

	/** Takes a copy away again. Only what lies in the project's own folder goes. */
	async drop(project, path) {
		const real = await realpath(path).catch(() => null);
		if (real && below(await this.own(project), real)) await rm(real, { force: true });
	}

	/** The project's own folder for files, where it really is. */
	async own(project) {
		const folder = resolve(this.outside.copies(project));
		return realpath(folder).catch(() => folder);
	}

	/** The ids of the bin's files that are not where they were. */
	gone(bin) {
		return (bin?.files ?? []).filter((file) => typeof file?.path !== "string" || !existsSync(file.path)).map((file) => file.id);
	}
}
