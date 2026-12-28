// look_at_media: files beside each other in one picture, before anything is placed. Pictures are read by the canvas
// (in a process of its own, see picture-helper) and seconds of a video by FFmpeg, on the server: no editor or project
// has to be open.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Canvas } from "@napi-rs/canvas";
import { candidateType } from "@/candidates/candidates";
import { takeOrientation, uprightTransform } from "@/media/exif-turn";
import { sniffUnreadableFormat } from "@/media/file-format";
import { isBuildingFile, isLottieFile, isLutFile, isModelFile } from "@/media/media-utils";
import { handlePhoto } from "@/media/photo-server";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { atomicWrite } from "@/services/storage/server/files";
import { fileInside, isFolderInside } from "./inside";
import { drawSheet, seeThrough, type SheetCell } from "./media-sheet";
import { trimAgentOutputsLater } from "./output-budget";
import { type PictureSize, pictureSize } from "./picture-header";
import { type Pictures, withPictures } from "./picture-helper";
import { areaError, type FrameArea } from "./render-input";
import { toolSourceFile } from "./tool-source";

/** The most pictures on one sheet: with more, each is too small to compare. */
export const MAX_LOOK = 12;
/** After this long (ms) the files that are left wait for another call: an agent does not wait for minutes. */
const LONGEST_CALL = 60_000;
/** A side of a picture is never shown larger, so it is kept no larger. */
const KEPT_SIDE = 1200;
/** A picture is four bytes a pixel in memory while it is read. */
const MAX_PIXELS = 120_000_000;
const MAX_BYTES = 512 * 1024 * 1024;
const WHOLE: FrameArea = [0, 0, 1, 1];
const VIDEO_FORMATS = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,avi,mpegts,mpeg,m4v,ogg,flv,asf,gif"];

/** `ifMoving`: the seconds for all, for a file that only shows what it is once it is found (a media ID or name). */
type Wanted = { file: string; at?: number; ifMoving?: number[] };
export type LookInput = { files: Wanted[]; projectId?: string; grid: boolean; area?: FrameArea };
export type LookedAt = {
	number: number; file: string; width: number; height: number;
	at?: number; seconds?: number;
	/** The part of a see-through picture its drawing fills, [x, y, width, height] as shares of the picture. */
	drawn?: number[];
	note?: string;
};
export type LookResult = { file: string; cells: LookedAt[]; skipped?: { file: string; why: string }[] };

const second = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const HOW = 'Pass files: a list of paths from find_media (or media names with projectId), and for a video the second, such as {"files": ["photo.jpg", {"file": "clip.mp4", "at": 2.5}]}.';

/** The arguments of the tool, checked; it throws what to send instead. */
export function parseLook({ files, at, projectId, grid, area }: Record<string, unknown>): LookInput {
	if (projectId !== undefined && (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId))) throw new Error("Pass a projectId from list_projects, or leave it out for files.");
	if (grid !== undefined && typeof grid !== "boolean") throw new Error("grid must be true or false.");
	const list = typeof files === "string" ? [files] : files;
	if (!Array.isArray(list) || !list.length) throw new Error(HOW);
	const seconds = (value: unknown): (number | undefined)[] => {
		if (value === undefined) return [undefined];
		const each = Array.isArray(value) ? value : [value];
		if (!each.length || !each.every(second)) throw new Error("at is a second of the video, or a list of them, such as [1, 2.5].");
		return each;
	};
	const wanted = list.flatMap((entry): Wanted[] => {
		const { file, at: own } = (typeof entry === "string" ? { file: entry } : entry ?? {}) as { file?: unknown; at?: unknown };
		if (typeof file !== "string" || !file.trim()) throw new Error(HOW);
		// A second for all goes to the videos only: a picture has none.
		const kind = candidateType(file), still = kind === "image" && !/\.gif$/i.test(file);
		if (own === undefined && at !== undefined && kind === null) return [{ file, ifMoving: seconds(at) as number[] }];
		return seconds(own ?? (still ? undefined : at)).map((at) => ({ file, ...(at !== undefined && { at }) }));
	});
	if (wanted.length > MAX_LOOK) throw new Error(`At most ${MAX_LOOK} pictures at a time (each second of a video is one); you asked for ${wanted.length}. Look at the rest in another call.`);
	const wrong = areaError(area);
	if (wrong) throw new Error(wrong);
	if (area !== undefined && (wanted.length > 1 || (wanted[0].ifMoving?.length ?? 0) > 1)) throw new Error("area is for one file: pass one file, and one second of a video.");
	return { files: wanted, grid: grid === true, ...(projectId !== undefined && { projectId: projectId as string }), ...(area !== undefined && { area: area as FrameArea }) };
}

/** Why one file is not shown; the others still are. */
class NotShown extends Error {}

async function findFile({ file, projectId, filesRoot }: { file: string; projectId?: string; filesRoot: string }): Promise<string> {
	if (projectId !== undefined) {
		const media = await toolSourceFile({ projectId, media: file }, filesRoot).catch((error: Error) => error);
		if (!(media instanceof Error)) return media.file;
		if (/media are named/.test(media.message)) throw new NotShown(media.message);
	}
	const found = await fileInside(filesRoot, file).catch(async () => {
		throw new NotShown(await isFolderInside(filesRoot, file) ? "It is a folder; find_media with it as folder lists its files." : "It is outside AGENT_FILES_ROOT; find_media lists the files there are.");
	});
	if (!found) throw new NotShown(`No such file under AGENT_FILES_ROOT${projectId === undefined ? "" : ", and no media with that name in the project"}; find_media lists the files.`);
	return found;
}

/** Why a file of this kind has nothing to look at here, or null. */
function notAPicture(name: string): string | null {
	const file = { name };
	if (isModelFile(file)) return "It is a 3D model: add it to a timeline and look with get_frames.";
	if (isBuildingFile(file)) return "It is a building: make_building makes its model.";
	if (isLottieFile(file)) return "It is an animation file: add it to a timeline and look with get_frames.";
	if (isLutFile(file)) return "It is a color table (LUT): it has no picture.";
	return candidateType(name) === "audio" ? "It is a sound: it has no picture." : null;
}

const tooLarge = ({ width, height }: PictureSize) => width * height > MAX_PIXELS;
const refusal = ({ width, height }: PictureSize) => new NotShown(`It is ${width}×${height}, too large to open here; use a smaller copy.`);

/**
 * `area` of a picture as it is seen, no larger than it can be shown. It is opened when its bytes say its size, it is not
 * too large, and nothing before its first pixels is missing; `why` it is not shown when it cannot be read.
 */
async function openPicture({ pictures, bytes, why, orientation = 1, area, vector = false }: {
	pictures: Pictures; bytes: Uint8Array; why: string; orientation?: number; area: FrameArea; vector?: boolean;
}): Promise<Pick<Seen, "picture" | "width" | "height">> {
	const said = pictureSize(bytes);
	if (!said) throw new NotShown(why);
	if (tooLarge(said)) throw refusal(said);
	let seen = said;
	const picture = await pictures.show(bytes, (saved) => {
		if (tooLarge(saved)) throw refusal(saved);
		if (!saved.width || !saved.height) throw new NotShown("It has no size.");
		const { width, height, matrix } = uprightTransform({ orientation, ...saved });
		seen = { width, height };
		const part = { width: area[2] * width, height: area[3] * height }, fits = KEPT_SIDE / Math.max(part.width, part.height);
		const scale = vector ? fits : Math.min(1, fits);
		const drawn = { width: Math.max(1, Math.round(part.width * scale)), height: Math.max(1, Math.round(part.height * scale)) };
		return { ...drawn, scale: [drawn.width / part.width, drawn.height / part.height], move: [-area[0] * width, -area[1] * height], matrix };
	});
	if (!picture) throw new NotShown(why);
	return { picture, ...seen };
}

const holds = (bytes: Uint8Array, word: string) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(word, 0, "latin1");

type Seen = { picture: Canvas; width: number; height: number; alpha: boolean; seconds?: number; at?: number; note?: string };

async function lookAtPicture({ file, area, pictures, signal }: { file: string; area: FrameArea; pictures: Pictures; signal: AbortSignal }): Promise<Seen> {
	if ((await fs.stat(file)).size > MAX_BYTES) throw new NotShown(`It is larger than ${MAX_BYTES / 1024 / 1024} MB; use a smaller copy.`);
	let bytes: Uint8Array = await fs.readFile(file);
	if (sniffUnreadableFormat(bytes) === "heif") {
		const photo = await handlePhoto(new Request("http://localhost/", { method: "POST", body: new Uint8Array(bytes), signal }));
		if (!photo.ok) throw new NotShown(((await photo.json()) as { error: string }).error);
		bytes = new Uint8Array(await photo.arrayBuffer());
	}
	const upright = takeOrientation(bytes);
	const vector = /\.svg$/i.test(file), gif = holds(bytes.subarray(0, 6), "GIF8");
	const moves = gif ? holds(bytes, "NETSCAPE2.0") : holds(bytes.subarray(8, 12), "WEBP") ? holds(bytes.subarray(0, 256), "ANIM") : false;
	return {
		...await openPicture({ pictures, bytes: upright.bytes, why: "It cannot be read as a picture; it may be damaged or of another kind than its name says.", orientation: upright.orientation, area, vector }),
		alpha: bytes[0] !== 0xff,
		...(moves && { note: gif ? "It moves; this is its first picture. Pass at for another second." : "It moves; only its first picture can be shown here." }),
	};
}

type Run = (tool: "ffmpeg" | "ffprobe", args: string[]) => Promise<string>;
type Video = { seconds: number; decoder: string[] };
const unread = (error: NodeJS.ErrnoException) => {
	if (error.code === "ENOENT") throw error;
	throw new NotShown("FFmpeg cannot read it as a video; it may be damaged or of another kind than its name says.");
};

async function readVideo(file: string, run: Run): Promise<Video> {
	const info = JSON.parse(await run("ffprobe", ["-v", "error", ...VIDEO_FORMATS, "-select_streams", "v:0", "-show_entries",
		"stream=codec_name,width,height,sample_aspect_ratio,duration:stream_tags:format=duration", "-of", "json", file]).catch(unread)) as {
		streams?: { codec_name?: string; width?: number; height?: number; sample_aspect_ratio?: string; duration?: string; tags?: Record<string, string> }[]; format?: { duration?: string };
	};
	const stream = info.streams?.[0];
	if (!stream) throw new NotShown("It has no picture, only sound.");
	// As it is seen: its pixels can be wider than high.
	const [across, down] = (stream.sample_aspect_ratio ?? "").split(":").map(Number);
	const size = { width: Math.round((stream.width ?? 0) * (across > 0 && down > 0 ? across / down : 1)), height: stream.height ?? 0 };
	if (tooLarge(size) || (stream.width ?? 0) * size.height > MAX_PIXELS) throw refusal(size);
	// FFmpeg's own VP8 and VP9 decoders leave the see-through part out.
	const tag = Object.entries(stream.tags ?? {}).find(([key]) => key.toLowerCase() === "alpha_mode")?.[1];
	return {
		seconds: Number(info.format?.duration) || Number(stream.duration) || 0,
		decoder: tag === "1" && /^vp[89]$/.test(stream.codec_name ?? "") ? ["-c:v", stream.codec_name === "vp8" ? "libvpx" : "libvpx-vp9"] : [],
	};
}

async function lookInVideo({ file, name, at, area, pictures, scratch, run, video: { seconds, decoder } }: {
	file: string; name: string; at?: number; area: FrameArea; pictures: Pictures; scratch: string; run: Run; video: Video;
}): Promise<Seen> {
	const length = Math.round(seconds * 100) / 100;
	if (at !== undefined && seconds > 0 && at > seconds) throw new NotShown(`It is ${length} s long: second ${at} is past its end.`);
	// The last picture begins a little before the end.
	const asked = at ?? Math.floor(seconds * 50) / 100, seek = seconds > 0 ? Math.max(0, Math.min(asked, seconds - 0.1)) : asked;
	const output = path.join(scratch, `${randomUUID()}.png`);
	await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...VIDEO_FORMATS, ...decoder, "-max_pixels", String(MAX_PIXELS), "-ss", String(seek), "-i", file,
		"-map", "0:v:0", "-frames:v", "1", "-vf", "scale=trunc(iw*max(sar\\,1/64)/2+0.5)*2:ih,setsar=1", "-update", "1", output]).catch(unread);
	const bytes = await fs.readFile(output).catch(() => { throw new NotShown(`${name} has no picture at second ${asked}.`); });
	await fs.rm(output, { force: true });
	return { ...await openPicture({ pictures, bytes, why: `Its picture at second ${asked} cannot be read; it may be damaged there.`, area }), alpha: true, seconds: length, at: Math.round(asked * 1000) / 1000 };
}

const share = (value: number) => Math.round(value * 1000) / 1000;

/** The sheet of the files, written into the workspace's views folder, and what is on it. */
export async function lookAtMedia({ input, filesRoot, workspace, signal, runner = runProcess, longest = LONGEST_CALL }: {
	input: LookInput; filesRoot: string; workspace: string; signal: AbortSignal; runner?: Runner; longest?: number;
}): Promise<{ value: LookResult; picture: string }> {
	const { ffmpeg } = toolsFromEnv(process.env), area = input.area ?? WHOLE;
	return withToolScratch(signal, filesRoot, (scratch, active) => withPictures({ signal: active }, async (pictures) => {
		const run = async (tool: "ffmpeg" | "ffprobe", args: string[]) => {
			const [command, ...first] = tool === "ffmpeg" ? ffmpeg : fileProbeCommand(ffmpeg[0]);
			return (await runner(command, [...first, ...args], active, filesRoot).catch((error: NodeJS.ErrnoException) => {
				if (error.code === "ENOENT") throw Object.assign(new NotShown("Looking into a video needs FFmpeg, which was not found."), { code: "ENOENT" });
				throw error;
			})).stdout;
		};
		const cells: SheetCell[] = [], looked: LookedAt[] = [], skipped: { file: string; why: string }[] = [];
		const videos = new Map<string, Video>(), until = performance.now() + longest;
		const inTime = () => { if (performance.now() > until) throw new NotShown("The files before it took too long: look at it in another call."); };
		const skip = (file: string, error: unknown) => {
			if (!(error instanceof NotShown)) throw error;
			skipped.push({ file, why: error.message });
		};
		const add = (given: string, seen: Seen) => {
			const { width, height, picture } = seen, open = seen.alpha ? seeThrough(picture) : undefined;
			const number = cells.length + 1, name = given.split(/[\\/]/).pop() || given;
			cells.push({
				number, name, picture, area, size: { width: area[2] * width, height: area[3] * height }, ...(open && { ground: open.ground }),
				detail: [`${width}×${height}`, seen.at !== undefined && `at ${seen.at} s of ${seen.seconds}`, open && "see-through"].filter(Boolean).join(" · "),
			});
			looked.push({
				number, file: given, width, height, ...(seen.at !== undefined && { at: seen.at, seconds: seen.seconds }),
				...(open && !input.area && { drawn: (open.drawn ?? [0, 0, 0, 0]).map(share) }),
				...((open && !open.drawn && !input.area && { note: "Nothing is drawn on it: it is empty." }) || (seen.note && { note: seen.note })),
			});
		};
		// One after another: a large photo takes hundreds of megabytes while it is read.
		for (const { file: given, at, ifMoving } of input.files) {
			active.throwIfAborted();
			try {
				inTime();
				const file = await findFile({ file: given, projectId: input.projectId, filesRoot });
				const kind = notAPicture(file);
				if (kind) throw new NotShown(kind);
				const gif = /\.gif$/i.test(file), seconds = candidateType(file) === "video" || gif ? ifMoving ?? [at] : [at];
				const moving = candidateType(file) === "video" || (gif && seconds[0] !== undefined);
				if (at !== undefined && !moving) throw new NotShown("It is a still picture: leave at out.");
				// It starts while the file is read.
				pictures.ready();
				if (moving && !videos.has(file)) videos.set(file, await readVideo(file, run));
				const video = moving ? videos.get(file) : undefined;
				for (const at of seconds) {
					active.throwIfAborted();
					if (cells.length === MAX_LOOK) throw new NotShown(`At most ${MAX_LOOK} pictures at a time: look at it in another call.`);
					try {
						inTime();
						add(given, video ? await lookInVideo({ file, name: given, at, area, pictures, scratch, run, video }) : await lookAtPicture({ file, area, pictures, signal: active }));
					} catch (error) {
						skip(given, error);
					}
				}
			} catch (error) {
				skip(given, error);
			}
		}
		if (!cells.length) throw new Error(skipped.length === 1 ? `${skipped[0].file}: ${skipped[0].why}` : `None of the files can be shown. ${skipped.map(({ file, why }) => `${file}: ${why}`).join(" ")}`);
		const bytes = await drawSheet({ cells, grid: input.grid }).encode("jpeg", 88);
		const views = path.join(workspace, "views"), file = `views/look-${randomUUID()}.jpg`;
		await fs.mkdir(views, { recursive: true });
		if (!(await fs.lstat(views)).isDirectory()) throw new Error("The views folder must be a directory.");
		await atomicWrite(path.join(workspace, file), bytes, active);
		trimAgentOutputsLater(workspace, file);
		return { value: { file, cells: looked, ...(skipped.length > 0 && { skipped }) }, picture: Buffer.from(bytes).toString("base64") };
	}), workspace);
}
