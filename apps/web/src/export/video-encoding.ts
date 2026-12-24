import { Mp4OutputFormat, NullTarget, Output, type VideoEncodingConfig, WebMOutputFormat, canEncodeVideo } from "mediabunny";
import type { VideoExportFormat } from "./index";
import { canvasFrames } from "./tv-range";

/** Encoder settings an export's video needs in this browser, beyond its codec, size and bitrate. */
export type VideoEncoding = { hardwareAcceleration?: "prefer-software" };

/** What encodes an export's video: the graphics card (or another chip made for it), or the processor. */
export type VideoEncoderKind = "hardware" | "software";

/**
 * How this browser can encode the video: as it prefers, else in software. Null when it cannot at all,
 * for example a browser built without H.264. Asked before the export starts, so it fails at once.
 *
 * `encoder` is hardware where the browser has a hardware encoder for this video, which it then takes by
 * itself. It is not asked for: "prefer-hardware" gains nothing there (#1976), and it would lose the way back
 * to software that a browser left to choose has when a graphics card's encoder does not start.
 */
export async function findVideoEncoding({ codec, width, height, bitrate }: {
	codec: "avc" | "vp9"; width: number; height: number; bitrate: number;
}): Promise<{ settings: VideoEncoding; encoder: VideoEncoderKind } | null> {
	const options = { width, height, bitrate, bitrateMode: "constant" as const };
	const can = (extra: Pick<VideoEncodingConfig, "hardwareAcceleration">) => canEncodeVideo(codec, { ...options, ...extra }).catch(() => false);
	if (await can({})) return { settings: {}, encoder: await can({ hardwareAcceleration: "prefer-hardware" }) ? "hardware" : "software" };
	if (await can({ hardwareAcceleration: "prefer-software" })) return { settings: { hardwareAcceleration: "prefer-software" }, encoder: "software" };
	return null;
}

/** What a decoder has to know about this encoder's video, from one black frame of it (null: it did not say). */
export async function decoderConfigOf({ config, width, height, metadata, tvRange }: {
	config: VideoEncodingConfig; width: number; height: number; metadata: { frameRate?: number }; tvRange: boolean;
}): Promise<VideoDecoderConfig | null> {
	const canvas = new OffscreenCanvas(width, height);
	canvas.getContext("2d")?.fillRect(0, 0, width, height);
	let found: VideoDecoderConfig | null = null;
	const { source, add } = canvasFrames({
		canvas, tvRange, config: { ...config, onEncodedPacket: (_packet, meta) => { found ??= meta?.decoderConfig ?? null; } },
	});
	const output = new Output({ format: config.codec === "vp9" ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: false }), target: new NullTarget() });
	output.addVideoTrack(source, metadata);
	try {
		await output.start();
		await add(0, 1 / (metadata.frameRate ?? 30));
		source.close();
		await output.finalize();
		return found;
	} finally {
		if (output.state !== "finalized") await output.cancel().catch(() => {});
	}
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
