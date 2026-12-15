import { canEncodeVideo } from "mediabunny";
import type { VideoExportFormat } from "./index";

/** Encoder settings an export's video needs in this browser, beyond its codec, size and bitrate. */
export type VideoEncoding = { hardwareAcceleration?: "prefer-software" };

/**
 * How this browser can encode the video: as it prefers, else in software. Null when it cannot at all,
 * for example a browser built without H.264. Asked before the export starts, so it fails at once.
 */
export async function findVideoEncoding({ codec, width, height, bitrate }: {
	codec: "avc" | "vp9"; width: number; height: number; bitrate: number;
}): Promise<VideoEncoding | null> {
	const options = { width, height, bitrate, bitrateMode: "constant" as const };
	const can = (extra: VideoEncoding) => canEncodeVideo(codec, { ...options, ...extra }).catch(() => false);
	if (await can({})) return {};
	if (await can({ hardwareAcceleration: "prefer-software" })) return { hardwareAcceleration: "prefer-software" };
	return null;
}

/** This browser cannot encode the export's video (see findVideoEncoding). */
export class VideoEncoderUnsupported extends Error {
	readonly format: VideoExportFormat;
	readonly width: number;
	readonly height: number;
	constructor({ format, width, height }: { format: VideoExportFormat; width: number; height: number }) {
		super(`This browser cannot encode ${format.toUpperCase()} video at ${width} × ${height}. Choose another format or a smaller size, or export in Chrome or Edge.`);
		this.name = "VideoEncoderUnsupported";
		this.format = format;
		this.width = width;
		this.height = height;
	}
}
