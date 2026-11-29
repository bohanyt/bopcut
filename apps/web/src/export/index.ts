import type { FrameRate } from "opencut-wasm";
import type { GraphicsIssueKind } from "@/services/renderer/device-lifecycle";
import type { CanvasSizeIssue } from "@/services/renderer/renderer-device";
import type { MediaLoadFailure } from "@/media/types";
import { EXPORT_MIME_TYPES } from "./mime-types";

export const EXPORT_QUALITY_VALUES = [
	"low",
	"medium",
	"high",
	"very_high",
] as const;

export const EXPORT_FORMAT_VALUES = ["mp4", "webm"] as const;

export type ExportFormat = (typeof EXPORT_FORMAT_VALUES)[number];
export type ExportQuality = (typeof EXPORT_QUALITY_VALUES)[number];

export interface ExportOptions {
	format: ExportFormat;
	quality: ExportQuality;
	fps?: FrameRate;
	includeAudio?: boolean;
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
const LARGER_EXPORT_SIZES = [1080, 1440, 2160] as const;

/** The larger resolutions the export popover offers after the canvas's own, each with its video size. */
export function exportResolutionChoices(canvas: { width: number; height: number }) {
	const short = Math.min(canvas.width, canvas.height);
	return LARGER_EXPORT_SIZES.filter((size) => size > short).map((size) => {
		const { width, height } = exportOutputSize({ canvas, size });
		return { size, label: size === 2160 ? "4K" : `${size}p`, width, height };
	});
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
	| { kind: "alreadyRunning" | "reviewRunning" | "empty" | "sceneNotFound" | "noProject" | "noBuffer" | GraphicsIssueKind };

export interface ExportResult {
	success: boolean;
	buffer?: ArrayBuffer;
	error?: string;
	issue?: ExportIssue;
	missingMedia?: MediaLoadFailure[];
	cancelled?: boolean;
}

export interface ExportState {
	isExporting: boolean;
	progress: number;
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

export function downloadBuffer({
	buffer,
	filename,
	mimeType,
}: {
	buffer: ArrayBuffer;
	filename: string;
	mimeType: string;
}): void {
	const blob = new Blob([buffer], { type: mimeType });
	const url = URL.createObjectURL(blob);
	const downloadLink = document.createElement("a");
	downloadLink.href = url;
	downloadLink.download = filename;
	document.body.appendChild(downloadLink);
	downloadLink.click();
	document.body.removeChild(downloadLink);
	URL.revokeObjectURL(url);
}
