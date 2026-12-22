import type { FrameRate } from "opencut-wasm";
import type { GraphicsIssueKind } from "@/services/renderer/device-lifecycle";
import type { CanvasSizeIssue } from "@/services/renderer/renderer-device";
import type { MediaLoadFailure } from "@/media/types";
import { EXPORT_MIME_TYPES } from "./mime-types";
import type { GifOptions } from "./gif";
import type { ExportRange } from "./range";
import type { VideoEncoderKind } from "./video-encoding";

export const EXPORT_QUALITY_VALUES = [
	"low",
	"medium",
	"high",
	"very_high",
] as const;

export const EXPORT_FORMAT_VALUES = ["mp4", "webm", "gif", "wav"] as const;

/** How hard an export works: `gentle` keeps the computer usable, `fast` takes all it can (see ExportOptions.pace). */
export const EXPORT_PACE_VALUES = ["gentle", "fast"] as const;
export type ExportPace = (typeof EXPORT_PACE_VALUES)[number];

export type ExportFormat = (typeof EXPORT_FORMAT_VALUES)[number];
/** The video formats the browser encodes; a GIF is made from one (see gif.ts), and a WAV is only the sound. */
export type VideoExportFormat = Exclude<ExportFormat, "gif" | "wav">;
export type ExportQuality = (typeof EXPORT_QUALITY_VALUES)[number];

export interface ExportOptions {
	format: ExportFormat;
	quality: ExportQuality;
	fps?: FrameRate;
	includeAudio?: boolean;
	/** Only this part of the timeline (ticks); an end left out is the timeline's. Unset: all of it. */
	range?: Partial<ExportRange>;
	/** Explicitly allow export when referenced media are missing. */
	allowMissing?: boolean;
	/** Export this scene (for example the root timeline) instead of the open one. */
	sceneId?: string;
	/**
	 * The video's shorter side in pixels: smaller than the canvas's for a quick preview, larger for a sharper
	 * upload (the timeline is drawn at that size, its layout unchanged). Unset: the canvas size.
	 */
	size?: number;
	/** The video bitrate in Mbps. Unset: from the quality, the video size and the frame rate. */
	bitrate?: number;
	/**
	 * Integrated loudness to bring the audio to, in LUFS (-14 for YouTube and TikTok): the mix is measured
	 * first (ITU BS.1770), then one gain goes on all of it, before the peak limiter. Unset: as mixed.
	 */
	loudness?: number;
	/**
	 * With format `gif`: its width, frame rate, loop and colours (unset: DEFAULT_GIF_OPTIONS). A GIF has no sound,
	 * and its size and frame rate come from here: `quality`, `fps`, `size`, `bitrate`, `includeAudio` and
	 * `loudness` are not used.
	 */
	gif?: GifOptions;
	/**
	 * `gentle`: a pause after each frame, as long as the frame took, so the preview and other programs stay
	 * smooth and the export takes up to twice as long. `fast`: no pause. Unset: the caller's rule (an agent's
	 * export in the hidden browser pauses only while the person uses the preview).
	 */
	pace?: ExportPace;
}

/** Whether an export pauses after a frame (SceneExporter's makeRoom): its pace first, else the caller's rule. */
export function exportMakeRoom(pace: ExportPace | undefined, rule: (() => boolean) | undefined): (() => boolean) | undefined {
	if (pace === "gentle") return () => true;
	return pace === "fast" ? undefined : rule;
}

/** The smallest and largest `size` an export accepts. */
export const EXPORT_SIZE_MIN = 144;
export const EXPORT_SIZE_MAX = 4320;

/** The smallest and largest `bitrate` (Mbps) an export accepts. */
export const EXPORT_BITRATE_MIN = 0.5;
export const EXPORT_BITRATE_MAX = 200;

// Mediabunny's quality factors and its reference: 3 Mbps for AVC at 1080p, VP9 at 0.6 of that.
const QUALITY_FACTORS: Record<ExportQuality, number> = { low: 0.6, medium: 1, high: 2, very_high: 4 };
const CODEC_FACTORS = { avc: 1, vp9: 0.6 } as const;

/**
 * The video bitrate (bits per second) of an export: a given `bitrate` (Mbps), or a quality preset that
 * follows the picture size the way mediabunny's presets do and, above 30 fps, rises with the frame rate,
 * so a 60 fps video gets as many bits per frame as a 30 fps one. The encoder holds it constant: hardware
 * encoders asked for a variable rate spent half of it on busy game footage.
 */
export function exportVideoBitrate({ quality, codec, width, height, fps, bitrate }: {
	quality: ExportQuality; codec: keyof typeof CODEC_FACTORS; width: number; height: number; fps: number; bitrate?: number;
}): { bitrate: number; mode: "constant" } {
	if (bitrate !== undefined) return { bitrate: Math.round(bitrate * 1_000_000), mode: "constant" };
	const pictureScale = Math.pow((width * height) / (1920 * 1080), 0.95);
	const frameScale = Math.max(1, fps / 30);
	const bits = 3_000_000 * pictureScale * CODEC_FACTORS[codec] * QUALITY_FACTORS[quality] * frameScale;
	return { bitrate: Math.ceil(bits / 1000) * 1000, mode: "constant" };
}

/** What the encoder did with the video bitrate (Mbps): asked for, given, and used; and which kind of encoder it was. */
export interface VideoBitrateReport {
	requestedMbps?: number;
	targetMbps: number;
	measuredMbps: number;
	encoder?: VideoEncoderKind;
	note?: string;
}

/** Below this share of the target, the export says the encoder needed fewer bits. */
const UNDERSHOOT = 0.85;
const mbps = (bitsPerSecond: number) => Math.round(bitsPerSecond / 10_000) / 100;

/**
 * The video bitrate an export used, against the one it was given. The bitrate is a ceiling: encoders
 * spend fewer bits on a picture that needs fewer (flat graphics, little motion), where the quality is
 * already near lossless, and the full rate on detailed footage. So a low rate is reported, not an error.
 */
export function videoBitrateReport({ requestedMbps, targetBps, encodedBytes, seconds, encoder }: {
	requestedMbps?: number; targetBps: number; encodedBytes: number; seconds: number; encoder?: VideoEncoderKind;
}): VideoBitrateReport {
	const measured = seconds > 0 ? (encodedBytes * 8) / seconds : 0;
	return {
		...(requestedMbps !== undefined && { requestedMbps }),
		targetMbps: mbps(targetBps),
		measuredMbps: mbps(measured),
		...(encoder && { encoder }),
		...(measured < targetBps * UNDERSHOOT && {
			note: "The encoder needed fewer bits than allowed: the picture is simple enough at this quality. A higher bitrate adds no detail, and re-encoding to a fixed bitrate only makes the file larger.",
		}),
	};
}

/**
 * The video size of an export: the canvas, or the canvas scaled (down or up) so its shorter side is
 * `size`, with both sides kept even where a scale allows it (MP4 needs even sides). `scale` is what the
 * renderer draws the canvas at.
 */
export function exportOutputSize({ canvas, size }: { canvas: { width: number; height: number }; size?: number }) {
	const short = Math.min(canvas.width, canvas.height);
	if (!size || size === short) return { width: canvas.width, height: canvas.height, scale: 1 };
	const long = Math.max(canvas.width, canvas.height);
	const sides = (scale: number) => ({
		width: Math.max(1, Math.round(canvas.width * scale)),
		height: Math.max(1, Math.round(canvas.height * scale)),
		scale,
	});
	const even = Math.max(2, Math.round(size / 2) * 2);
	const first = sides(even / short);
	if (first.width % 2 === 0 && first.height % 2 === 0) return first;
	// Move the longer side to the nearest even lengths until both sides round to even numbers.
	const base = Math.round((long * even) / short / 2) * 2;
	for (let step = 0; step <= 8; step++) {
		for (const candidate of step ? [base + 2 * step, base - 2 * step] : [base]) {
			const next = sides(candidate / long);
			if (next.width % 2 === 0 && next.height % 2 === 0) return next;
		}
	}
	return first;
}

/** Shorter sides offered above the canvas's own: drawn at that size, for a sharper upload. */
export const LARGER_EXPORT_SIZES = [1080, 1440, 2160] as const;

/**
 * The download's name: the project, its Mix when that is not the main one, then the size as the size choices
 * name it ("1080p", "4K"; the canvas's short side without one), so exports of one project at two sizes or of
 * two Mixes are told apart instead of becoming "Name" and "Name (1)".
 */
export function exportFileName({ project, mix, part, canvas, size, extension }: {
	project: string;
	/** Which part of the timeline it is (partFileLabel), when not all of it. */
	part?: string;
	/** The Mix's name, for a Mix other than the main one. */
	mix?: string;
	/** The frame, for the size in the name; none for a sound. */
	canvas?: { width: number; height: number };
	size?: number;
	extension: string;
}): string {
	const name = [project, mix, part].filter(Boolean).join(" - ");
	if (!canvas) return `${name}${extension}`;
	const short = size ?? Math.min(canvas.width, canvas.height);
	const label = short === 2160 ? "4K" : `${short}p`;
	// A name that already ends with the size ("Clip 1080p") does not get it twice.
	return `${name.endsWith(` ${label}`) ? name : `${name} ${label}`}${extension}`;
}

/** The larger resolutions the export popover offers after the canvas's own, each with its video size. */
export function exportResolutionChoices(canvas: { width: number; height: number }) {
	const short = Math.min(canvas.width, canvas.height);
	return LARGER_EXPORT_SIZES.filter((size) => size > short).map((size) => {
		const { width, height } = exportOutputSize({ canvas, size });
		return { size, label: size === 2160 ? "4K" : `${size}p`, width, height };
	});
}

/**
 * The larger size the person chose, while the canvas still offers it. After the canvas grows past it,
 * the export is at the canvas size again (undefined), instead of quietly smaller than the canvas.
 */
export function offeredExportSize(canvas: { width: number; height: number } | undefined, size: number | undefined) {
	if (!canvas || size === undefined) return undefined;
	return exportResolutionChoices(canvas).some((choice) => choice.size === size) ? size : undefined;
}

/** The issue with drawing an export of `output` where surfaces hold `max` pixels per side: only a size above the canvas can exceed it. */
export function exportSizeIssue(output: { width: number; height: number; scale: number }, max: number | undefined): ExportIssue | undefined {
	if (output.scale > 1 && max !== undefined && Math.max(output.width, output.height) > max) {
		return { kind: "sizeOverLimit", width: output.width, height: output.height, max };
	}
}

export type ExportIssue =
	| CanvasSizeIssue
	| { kind: "evenDimensions"; width: number; height: number }
	| { kind: "sizeOverLimit"; width: number; height: number; max: number }
	| { kind: "encoderUnsupported"; format: VideoExportFormat; width: number; height: number }
	/** No room for the video on a disk it needs (bytes). */
	| { kind: "noRoom"; needed: number; free: number }
	| { kind: "alreadyRunning" | "reviewRunning" | "empty" | "emptyRange" | "silent" | "sceneNotFound" | "noProject" | "noBuffer" | "diskFull" | "pausedInBackground" | GraphicsIssueKind };

export interface ExportResult {
	success: boolean;
	/**
	 * The finished video. Where the browser allows it this is a file on disk, removed after use:
	 * pass it to `releaseExportFile` (export/output-file.ts) once it is downloaded or uploaded.
	 */
	file?: Blob;
	error?: string;
	issue?: ExportIssue;
	missingMedia?: MediaLoadFailure[];
	cancelled?: boolean;
	/** The video bitrate the encoder was given and used, for a finished export. */
	video?: VideoBitrateReport;
	/** It stopped, and this share of the video (0 to 1) is kept: the same export again goes on from there. */
	kept?: number;
	/** With a loudness target: the mix's loudness before and after, and the gain it got. */
	loudness?: import("@/media/loudness-meter").LoudnessReport;
}

/** What a running export is doing before and around its frames, for the panel and the agent's export result. */
export type ExportStep =
	| { kind: "checking-videos"; checked: number; total: number }
	/** `pass` 1 measures the mix, 2 and 3 check it after the limiter; `percent` of that pass. */
	| { kind: "measuring-loudness"; pass?: number; percent?: number }
	| { kind: "mixing-audio" }
	| { kind: "starting-encoding" }
	/** After an export that stopped: from which percent it goes on, and the percent of that part read so far. */
	| { kind: "continuing"; from: number; read: number }
	| { kind: "finalizing" }
	/** The frames are drawn: the editor's server makes them into the GIF. */
	| { kind: "making-gif" };

/**
 * The loudness passes' progress (measureLoudnessGain) as export stages. Each pass reads the whole mix, which
 * takes a while for a long timeline: a new pass shows at once, its percent when the whole percent changes, at most
 * every half second.
 */
export function loudnessStages({ onStage, now = Date.now }: { onStage: (stage: ExportStep) => void; now?: () => number }) {
	let last = { pass: 0, percent: -1, at: -Infinity };
	return ({ pass, done }: { pass: number; done: number }) => {
		const percent = Math.floor(done * 100);
		if (pass === last.pass && (percent === last.percent || now() - last.at < 500)) return;
		last = { pass, percent, at: now() };
		onStage({ kind: "measuring-loudness", pass, percent });
	};
}

/** Under this share, going on from where an export stopped is not worth a word. */
const KEPT_MIN = 0.01;

/** The whole percent of a stopped export that the next one goes on from; undefined when there is too little. */
export const keptPercent = (result: Pick<ExportResult, "kept">): number | undefined =>
	result.kept !== undefined && result.kept >= KEPT_MIN ? Math.floor(result.kept * 100) : undefined;

/** A stage as the agent's export result says it (English, not translated). */
export function exportStageText(stage: ExportStep): string {
	switch (stage.kind) {
		case "checking-videos": return `checking video ${stage.checked}/${stage.total}`;
		case "measuring-loudness": {
			// A second check (after the gain was corrected) says so, rather than starting again at 0% under the same words.
			const pass = stage.pass ?? 1;
			const what = pass > 2 ? "checking loudness again after the limiter" : pass > 1 ? "checking loudness after the limiter" : "measuring loudness";
			return `${what}${stage.percent === undefined ? "" : ` ${stage.percent}%`}`;
		}
		case "mixing-audio": return "mixing audio";
		case "starting-encoding": return "starting encoding";
		case "continuing": return `continuing from ${stage.from}% (${stage.read}% read)`;
		case "finalizing": return "finalizing video";
		case "making-gif": return "making the GIF";
	}
}

export interface ExportState {
	isExporting: boolean;
	progress: number;
	/** The stage it is in; none while the frames are being encoded. */
	stage?: ExportStep;
	/** Its frames are being encoded (from the first one): what it does then is the percent. */
	encoding?: true;
	result: ExportResult | null;
}

export function getExportMimeType({
	format,
}: {
	format: ExportFormat;
}): string {
	return EXPORT_MIME_TYPES[format];
}

export function getExportFileExtension({
	format,
}: {
	format: ExportFormat;
}): string {
	return `.${format}`;
}
