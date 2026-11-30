import EventEmitter from "eventemitter3";

import {
	Output,
	Mp4OutputFormat,
	WebMOutputFormat,
	BufferTarget,
	CanvasSource,
	AudioBufferSource,
	QUALITY_LOW,
	QUALITY_MEDIUM,
	QUALITY_HIGH,
	QUALITY_VERY_HIGH,
} from "mediabunny";
import type { FrameRate } from "opencut-wasm";
import { TICKS_PER_SECOND } from "@/wasm";
import { frameRateToFloat } from "@/fps/utils";
import type { RootNode } from "./nodes/root-node";
import { exportVideoBitrate, videoBitrateReport, type ExportFormat, type ExportQuality, type VideoBitrateReport } from "@/export";
import { CanvasRenderer } from "./canvas-renderer";
import { SAMPLE_HEIGHT, SAMPLE_WIDTH, UnexpectedBlackFrames, isBlackFrame, sampleEvery, watchBlackRuns } from "@/export/black-frames";
import { waitWithAbort } from "@/utils/abort";

type ExportParams = {
	width: number;
	height: number;
	/** Draws the canvas smaller: the video is the canvas times this (default 1). */
	renderScale?: number;
	fps: FrameRate;
	format: ExportFormat;
	quality: ExportQuality;
	/** The video bitrate in Mbps (unset: from the quality). */
	bitrate?: number;
	audio?: { first: AudioBuffer; blocks: AsyncGenerator<AudioBuffer, void, unknown> };
	onMediaFailure?: (mediaId: string, error: unknown) => void;
	/**
	 * Stops the export when frames come out black where a picture should show (see black-frames.ts).
	 * `sample` reads a tiny copy of the rendered canvas (tests pass their own).
	 */
	pictureCheck?: {
		pictureAt: (timeTicks: number) => boolean;
		sample?: (canvas: HTMLCanvasElement) => ArrayLike<number> | null;
	};
};

let probe: HTMLCanvasElement | OffscreenCanvas | null = null;

/** The pixels of a tiny copy of the canvas, or null where it cannot be read. */
function sampleCanvas(canvas: HTMLCanvasElement): ArrayLike<number> | null {
	try {
		probe ??= typeof OffscreenCanvas !== "undefined"
			? new OffscreenCanvas(SAMPLE_WIDTH, SAMPLE_HEIGHT)
			: Object.assign(document.createElement("canvas"), { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT });
		const context = probe.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
		if (!context) return null;
		context.drawImage(canvas, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
		return context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
	} catch {
		return null;
	}
}

const qualityMap = {
	low: QUALITY_LOW,
	medium: QUALITY_MEDIUM,
	high: QUALITY_HIGH,
	very_high: QUALITY_VERY_HIGH,
};

// Mediabunny's MP4 timescale when no fixed frame rate metadata is supplied.
const MP4_MIN_SAMPLE_DURATION = 1 / 57_600;

export type SceneExporterEvents = {
	progress: [progress: number, frame?: number];
	complete: [buffer: ArrayBuffer];
	error: [error: Error];
	cancelled: [];
};

export class SceneExporter extends EventEmitter<SceneExporterEvents> {
	private renderer: CanvasRenderer;
	private format: ExportFormat;
	private quality: ExportQuality;
	private bitrate: number | undefined;
	private lastVideo: VideoBitrateReport | null = null;
	private audio: ExportParams["audio"];
	private pictureCheck: ExportParams["pictureCheck"];

	constructor({
		width,
		height,
		renderScale = 1,
		fps,
		format,
		quality,
		bitrate,
		audio,
		onMediaFailure,
		pictureCheck,
	}: ExportParams) {
		super();
		this.renderer = new CanvasRenderer({
			width,
			height,
			renderScale,
			fps,
			exactFrames: true,
			requireFullSize: true,
			strictVideoDecoding: true,
			onMediaFailure,
		});

		this.format = format;
		this.quality = quality;
		this.bitrate = bitrate;
		this.audio = audio;
		this.pictureCheck = pictureCheck;
	}

	/** The video bitrate the last finished export was given and used. */
	videoReport(): VideoBitrateReport | null {
		return this.lastVideo;
	}

	/** The video bitrate the encoder is given, for the video size this exporter draws. */
	videoBitrate() {
		return exportVideoBitrate({
			quality: this.quality, codec: this.format === "webm" ? "vp9" : "avc", bitrate: this.bitrate,
			width: this.renderer.outputWidth, height: this.renderer.outputHeight, fps: frameRateToFloat(this.renderer.fps),
		});
	}

	async export({
		rootNode,
		signal,
		onFinalize,
	}: {
		rootNode: RootNode;
		signal?: AbortSignal;
		onFinalize?: () => void;
	}): Promise<ArrayBuffer | null> {
		signal?.throwIfAborted();
		const fps = this.renderer.fps;
		const fpsFloat = frameRateToFloat(fps);
		const frameTicksNumerator = TICKS_PER_SECOND * fps.denominator;
		const frameCount = Math.ceil((rootNode.duration * fps.numerator) / frameTicksNumerator);
		const frameDuration = fps.denominator / fps.numerator;
		const duration = rootNode.duration / TICKS_PER_SECOND;

		const outputFormat =
			this.format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat();

		const output = new Output({
			format: outputFormat,
			target: new BufferTarget(),
		});

		let cancelling = false;
		const cancelOutput = () => {
			if (cancelling || (output.state !== "pending" && output.state !== "started")) return;
			cancelling = true;
			void output.cancel().catch((error) => console.warn("Failed to cancel export output:", error));
		};
		signal?.addEventListener("abort", cancelOutput, { once: true });
		try {
			const codec = this.format === "webm" ? "vp9" : "avc";
			const video = this.videoBitrate();
			let videoBytes = 0;
			const videoSource = new CanvasSource(this.renderer.getOutputCanvas(), {
				codec, bitrate: video.bitrate, bitrateMode: video.mode,
				onEncodedPacket: (packet) => {
					videoBytes += packet.byteLength;
				},
			});

			// WebM writes a default duration for its blocks. MP4 can time a shorter last sample;
			// omitting the fixed-rate metadata lets it use a finer timescale for that sample.
			output.addVideoTrack(videoSource, this.format === "webm" ? { frameRate: fpsFloat } : {});

			let audioSource: AudioBufferSource | null = null;
			if (this.audio) {
				let audioCodec: "aac" | "opus" = this.format === "webm" ? "opus" : "aac";

				if (audioCodec === "aac" && typeof AudioEncoder !== "undefined") {
					const { supported } = await waitWithAbort(AudioEncoder.isConfigSupported({
						codec: "mp4a.40.2",
						sampleRate: this.audio.first.sampleRate,
						numberOfChannels: this.audio.first.numberOfChannels,
						bitrate: 192000,
					}), signal);
					if (!supported) audioCodec = "opus";
				}

				audioSource = new AudioBufferSource({
					codec: audioCodec,
					bitrate: qualityMap[this.quality],
				});
				output.addAudioTrack(audioSource);
			}

			await waitWithAbort(output.start(), signal);

			let audioFrames = 0;
			const addAudioBlock = async (buffer: AudioBuffer) => {
				signal?.throwIfAborted();
				await waitWithAbort(audioSource!.add(buffer), signal);
				audioFrames += buffer.length;
			};
			if (audioSource && this.audio) await addAudioBlock(this.audio.first);

			const blackRuns = this.pictureCheck ? watchBlackRuns() : null;
			const checkEvery = sampleEvery(fpsFloat);
			for (let i = 0; i < frameCount; i++) {
				const timeTicks = Math.min(rootNode.duration - 1, Math.round((i * frameTicksNumerator) / fps.numerator));
				const timeSeconds = (i * fps.denominator) / fps.numerator;
				// Keep encoded audio close to video so the muxer can interleave without
				// retaining the entire compressed soundtrack before the first frame.
				if (audioSource && this.audio && audioFrames / this.audio.first.sampleRate <= timeSeconds) {
					const next = await this.audio.blocks.next();
					if (next.done) {
						audioSource.close();
						audioSource = null;
					} else {
						await addAudioBlock(next.value);
					}
				}
				const sampleDuration = this.format === "mp4" && i === frameCount - 1
					? Math.max(MP4_MIN_SAMPLE_DURATION, Math.min(frameDuration, duration - timeSeconds))
					: frameDuration;
				signal?.throwIfAborted();
				await this.renderer.render({ node: rootNode, time: timeTicks, signal });
				signal?.throwIfAborted();
				if (blackRuns && i % checkEvery === 0) {
					const pixels = (this.pictureCheck?.sample ?? sampleCanvas)(this.renderer.getOutputCanvas());
					const run = pixels && blackRuns(timeSeconds, isBlackFrame(pixels), this.pictureCheck!.pictureAt(timeTicks));
					if (run) throw new UnexpectedBlackFrames(run.from);
				}
				await waitWithAbort(videoSource.add(timeSeconds, sampleDuration), signal);

				this.emit("progress", i / frameCount, i + 1);
			}

			onFinalize?.();
			signal?.throwIfAborted();
			// A low frame rate can leave multiple audio blocks after the last video timestamp.
			if (audioSource && this.audio) {
				for await (const buffer of this.audio.blocks) await addAudioBlock(buffer);
				audioSource.close();
			}
			signal?.throwIfAborted();
			videoSource.close();
			await waitWithAbort(output.finalize(), signal);
			signal?.throwIfAborted();
			this.emit("progress", 1);

			const buffer = output.target.buffer;
			if (!buffer) {
				this.emit("error", new Error("Failed to export video"));
				return null;
			}
			this.lastVideo = videoBitrateReport({ requestedMbps: this.bitrate, targetBps: video.bitrate, encodedBytes: videoBytes, seconds: duration });

			this.emit("complete", buffer);
			return buffer;
		} catch (error) {
			cancelOutput();
			if (!signal?.aborted) throw error;
			this.emit("cancelled");
			return null;
		} finally {
			signal?.removeEventListener("abort", cancelOutput);
			this.renderer.videoCache.clear();
		}
	}
}
