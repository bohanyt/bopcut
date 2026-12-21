// Exports for agents: `export-request.json` asks the open editor to export the timeline into the
// workspace's `exports/` folder; progress and the result go to `export-result.json`.
import { EXPORT_BITRATE_MAX, EXPORT_BITRATE_MIN, EXPORT_FORMAT_VALUES, EXPORT_PACE_VALUES, EXPORT_QUALITY_VALUES, EXPORT_SIZE_MAX, EXPORT_SIZE_MIN, type ExportFormat, type ExportPace, type ExportQuality } from "@/export";
import { DEFAULT_EXPORT_OPTIONS } from "@/export/defaults";
import { gifOptionsProblem, readGifOptions, type GifOptions } from "@/export/gif";
import { EXPORT_LOUDNESS_MAX, EXPORT_LOUDNESS_MIN } from "@/media/loudness-meter";
import { SUBTITLE_FORMATS, type SubtitleFormat } from "@/export/subtitle-format";

export type ExportRequest = {
	rev: string;
	projectId?: string;
	/** File name without extension (default: the project's name and the time). */
	name?: string;
	format: ExportFormat;
	quality: ExportQuality;
	/** Frames per second (default: the project's). */
	fps?: number;
	includeAudio: boolean;
	/** Export even if stored media could not be loaded (they would be missing from the video). */
	allowMissing: boolean;
	/** The video's shorter side in pixels, below or above the canvas's (unset: the canvas size). */
	size?: number;
	/** The video bitrate in Mbps (unset: from the quality). */
	bitrate?: number;
	/** Integrated loudness to bring the audio to, in LUFS (unset: as mixed). */
	loudness?: number;
	/** The Mix (user scene) to export (unset: the root timeline of the editor). */
	sceneId?: string;
	/** Only this part of the timeline, in seconds (an end left out: the timeline's). */
	start?: number;
	end?: number;
	/** With format `gif`: its width, frame rate, loop and colors (each unset one: the default). */
	gif?: GifOptions;
	/** A subtitle file from the timeline's captions, saved beside the video (unset: none). */
	subtitles?: SubtitleFormat;
	/** `gentle` pauses after each frame so the computer stays usable; `fast` never (unset: only while the person uses the preview). */
	pace?: ExportPace;
};

/** What `preview` means: a 540-pixel shorter side at low quality, unless they are given. */
export const PREVIEW_EXPORT = { size: 540, quality: "low" } as const;

const REV = /^[a-zA-Z0-9_-]{1,100}$/;

/** A request from `export-request.json`, checked; a message when it is not valid; null when there is none. */
export function parseExportRequest(value: unknown): ExportRequest | string | null {
	if (!value || typeof value !== "object") return null;
	const raw = value as Record<string, unknown>;
	if (typeof raw.rev !== "string" || !REV.test(raw.rev)) return null;
	const format = raw.format ?? "mp4";
	if (!EXPORT_FORMAT_VALUES.includes(format as ExportFormat)) return `format must be one of ${EXPORT_FORMAT_VALUES.join(", ")}`;
	const quality = raw.quality ?? (raw.preview === true ? PREVIEW_EXPORT.quality : DEFAULT_EXPORT_OPTIONS.quality);
	if (!EXPORT_QUALITY_VALUES.includes(quality as ExportQuality)) return `quality must be one of ${EXPORT_QUALITY_VALUES.join(", ")}`;
	if (raw.fps !== undefined && (typeof raw.fps !== "number" || !Number.isFinite(raw.fps) || raw.fps < 1 || raw.fps > 240)) return "fps must be 1 to 240";
	if (raw.name !== undefined && (typeof raw.name !== "string" || !safeName(raw.name))) return "name must have letters or digits (no folders)";
	if (raw.projectId !== undefined && typeof raw.projectId !== "string") return "projectId must be a string";
	if (raw.preview !== undefined && typeof raw.preview !== "boolean") return "preview must be true or false";
	const size = raw.size ?? (raw.preview === true ? PREVIEW_EXPORT.size : undefined);
	if (size !== undefined && (typeof size !== "number" || !Number.isInteger(size) || size < EXPORT_SIZE_MIN || size > EXPORT_SIZE_MAX)) {
		return `size must be a whole number of pixels from ${EXPORT_SIZE_MIN} to ${EXPORT_SIZE_MAX}`;
	}
	const { bitrate } = raw;
	if (bitrate !== undefined && (typeof bitrate !== "number" || !Number.isFinite(bitrate) || bitrate < EXPORT_BITRATE_MIN || bitrate > EXPORT_BITRATE_MAX)) {
		return `bitrate must be ${EXPORT_BITRATE_MIN} to ${EXPORT_BITRATE_MAX} Mbps`;
	}
	const { loudness } = raw;
	if (loudness !== undefined && (typeof loudness !== "number" || !Number.isFinite(loudness) || loudness < EXPORT_LOUDNESS_MIN || loudness > EXPORT_LOUDNESS_MAX)) {
		return `loudness must be ${EXPORT_LOUDNESS_MIN} to ${EXPORT_LOUDNESS_MAX} LUFS`;
	}
	if (loudness !== undefined && raw.includeAudio === false) return "loudness needs the audio (includeAudio is false)";
	if (raw.sceneId !== undefined && (typeof raw.sceneId !== "string" || !/^[\w-]{1,128}$/.test(raw.sceneId))) return "sceneId must be the id of one of the project's scenes (list_mixes)";
	for (const key of ["start", "end"] as const) {
		const time = raw[key];
		if (time !== undefined && (typeof time !== "number" || !Number.isFinite(time) || time < 0)) return `${key} must be a time on the timeline in seconds`;
	}
	if (raw.end !== undefined && Number(raw.end) <= Number(raw.start ?? 0)) return "end must be after start";
	const gifProblem = gifOptionsProblem(raw.gif);
	if (gifProblem) return gifProblem;
	if (raw.gif !== undefined && format !== "gif") return "gif needs format gif";
	if (raw.subtitles !== undefined && !SUBTITLE_FORMATS.includes(raw.subtitles as SubtitleFormat)) return `subtitles must be ${SUBTITLE_FORMATS.join(" or ")}`;
	if (raw.subtitles !== undefined && format === "gif") return "a GIF has no subtitles: leave subtitles out";
	if (raw.pace !== undefined && !EXPORT_PACE_VALUES.includes(raw.pace as ExportPace)) return `pace must be ${EXPORT_PACE_VALUES.join(" or ")}`;
	// A request already read once (a job's, handed to the page that renders it) names the default quality.
	const given = (key: string) => raw[key] !== undefined && !(key === "quality" && raw.quality === DEFAULT_EXPORT_OPTIONS.quality);
	if (format === "gif") {
		// A GIF's size and frame rate are gif.width and gif.fps; it has no sound.
		const video = (["size", "fps", "quality", "bitrate", "loudness", "preview"] as const).filter(given);
		if (video.length) return `with format gif, set gif.width, gif.fps and gif.colors instead of ${video.join(", ")}`;
		if (raw.includeAudio === true) return "a GIF has no sound: leave includeAudio out";
	}
	if (format === "wav") {
		const picture = (["size", "fps", "quality", "bitrate", "preview"] as const).filter(given);
		if (picture.length) return `format wav is only the sound: leave ${picture.join(", ")} out`;
		if (raw.includeAudio === false) return "format wav is only the sound: leave includeAudio out";
	}
	return {
		rev: raw.rev,
		...(typeof raw.projectId === "string" ? { projectId: raw.projectId } : {}),
		...(typeof raw.name === "string" ? { name: raw.name } : {}),
		format: format as ExportFormat,
		quality: quality as ExportQuality,
		...(typeof raw.fps === "number" ? { fps: raw.fps } : {}),
		includeAudio: raw.includeAudio !== false,
		allowMissing: raw.allowMissing === true,
		...(size !== undefined ? { size } : {}),
		...(typeof bitrate === "number" ? { bitrate } : {}),
		...(typeof loudness === "number" ? { loudness } : {}),
		...(typeof raw.sceneId === "string" ? { sceneId: raw.sceneId } : {}),
		...(typeof raw.start === "number" ? { start: raw.start } : {}),
		...(typeof raw.end === "number" ? { end: raw.end } : {}),
		...(format === "gif" ? { includeAudio: false, gif: readGifOptions(raw.gif) } : {}),
		...(raw.subtitles !== undefined ? { subtitles: raw.subtitles as SubtitleFormat } : {}),
		...(raw.pace !== undefined ? { pace: raw.pace as ExportPace } : {}),
	};
}

/**
 * A file name from any text: letters, digits, spaces, dots, dashes and underscores only, at most 80
 * characters, never a Windows device name (`con`, `nul`, `com1`...: those get a `_`).
 */
export function safeName(text: string): string {
	const name = text.normalize("NFC").replace(/[^\p{L}\p{N} ._-]+/gu, "-").replace(/\.{2,}/g, ".").replace(/^[\s.-]+|[\s.-]+$/g, "").slice(0, 80).trim();
	return /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\.|$)/i.test(name) ? name.replace(/^[^.]*/, (base) => `${base}_`) : name;
}

/** The default export name: the project's name and the local time (e.g. `My clip 2026-11-20 14-05-09`). */
export function defaultExportName(projectName: string, now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
	return safeName(`${projectName} ${stamp}`) || `export ${stamp}`;
}
