import EventEmitter from "eventemitter3";

import {
	Output,
	Mp4OutputFormat,
	WebMOutputFormat,
	AudioBufferSource,
	EncodedVideoPacketSource,
	NullTarget,
	type EncodedPacket,
	type VideoEncodingConfig,
	QUALITY_LOW,
	QUALITY_MEDIUM,
	QUALITY_HIGH,
	QUALITY_VERY_HIGH,
} from "mediabunny";
import type { FrameRate } from "opencut-wasm";
import { TICKS_PER_SECOND } from "@/wasm";
import { frameRateToFloat } from "@/fps/utils";
import { RootNode } from "./nodes/root-node";
import { ColorNode } from "./nodes/color-node";
import { exportVideoBitrate, videoBitrateReport, type ExportQuality, type VideoBitrateReport, type VideoExportFormat } from "@/export";
import { CanvasRenderer } from "./canvas-renderer";
import { SAMPLE_HEIGHT, SAMPLE_WIDTH, UnexpectedBlackFrames, isBlackFrame, sampleEvery, watchBlackRuns } from "@/export/black-frames";
import type { ExportRange } from "@/export/range";
import { EXPORT_STALL_MS, type ExportStage, ExportStalled, guardStall } from "@/export/stall";
import { waitWithAbort } from "@/utils/abort";
import { createExportOutput } from "@/export/output-file";
import { VideoEncoderUnsupported, decoderConfigOf, findVideoEncoding } from "@/export/video-encoding";
import { type KeptFrames, sameDecoder } from "@/export/kept-frames";
import { canvasFrames } from "@/export/tv-range";
import { GraphicsDeviceError } from "./device-lifecycle";

type ExportParams = {
	width: number;
	height: number;
	/** Draws the canvas smaller: the video is the canvas times this (default 1). */
	renderScale?: number;
	fps: FrameRate;
	format: VideoExportFormat;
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
	/** How long one step (a frame drawn, a block encoded...) may take before the export fails as stalled (default 60 s). */
	stallMs?: number;
	/** Keeps the encoded frames while they are made, and starts after the ones a stopped export left (see kept-frames.ts). */
	kept?: KeptFrames;
	/**
	 * Asked after each frame: true pauses for as long as the frame took (at most MAX_PAUSE_MS). The graphics card
	 * then has room for the person's preview and other programs, and the export takes up to twice as long.
	 */
	makeRoom?: () => boolean;
};

/** A stopped export lets go of this much from before its graphics were lost: those frames may not be whole. */
const LOST_GRAPHICS_SECONDS = 10;
const MAX_PAUSE_MS = 250;
/** How long the encoder may take to show what its video looks like, before the export starts over instead. */
const PROBE_MS = 10_000;

/** The encoder goes on with other settings than the kept frames have: one file cannot hold both. */
class OtherEncoder extends Error {
	constructor() {
		super("The video encoder changed since the export stopped. Export again: it starts from the first frame.");
		this.name = "OtherEncoder";
	}
}

/** Where the frames go to be encoded: the canvas as it is when `add` is called. */
type FrameEncoder = {
	add(timestamp: number, duration: number): Promise<void>;
	/** All frames are added. Resolves when their packets are in the file, or will be once it is finalized. */
	close(): Promise<void>;
	cancel(): void;
};

/**
 * Encodes the canvas into `track`, which already has packets from a stopped export. A track has one source, so
 * the encoder runs in an output of its own that writes nowhere, and its packets go on to the track.
 */
async function encodeInto({ track, kept, canvas, config, format, metadata, tvRange }: {
	track: EncodedVideoPacketSource; kept: VideoDecoderConfig; canvas: HTMLCanvasElement; config: VideoEncodingConfig; format: VideoExportFormat; metadata: { frameRate?: number }; tvRange: boolean;
}): Promise<FrameEncoder> {
	const output = new Output({ format: format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: false }), target: new NullTarget() });
	let passed: Promise<void> = Promise.resolve();
	const { source, add } = canvasFrames({
		canvas,
		tvRange,
		config: {
			...config,
			onEncodedPacket: (packet, meta) => {
				config.onEncodedPacket?.(packet, meta);
				passed = passed.then(() => {
					if (meta?.decoderConfig && !sameDecoder(meta.decoderConfig, kept)) throw new OtherEncoder();
					return track.add(packet, meta);
				});
				passed.catch(() => {}); // Said by the next add or close.
			},
		},
	});
	output.addVideoTrack(source, metadata);
	await output.start();
	return {
		async add(timestamp, duration) {
			await add(timestamp, duration);
			await passed;
		},
		async close() {
			source.close();
			await output.finalize();
			await passed;
			track.close();
		},
		cancel: () => void output.cancel().catch(() => {}),
	};
}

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

/** A plain white frame: drawn when black shows before any frame came out lit, to see the device still draws. */
function whiteFrame() {
	const root = new RootNode({ duration: 1 });
	root.add(new ColorNode({ color: "#ffffff" }));
	return root;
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
	/** It goes on after what a stopped export left: how much of the video that is, and how much of it is in the file (0 to 1). */
	continuing: [from: number, read: number];
	complete: [file: Blob];
	error: [error: Error];
	cancelled: [];
};

export class SceneExporter extends EventEmitter<SceneExporterEvents> {
	private renderer: CanvasRenderer;
	private format: VideoExportFormat;
	private quality: ExportQuality;
	private bitrate: number | undefined;
	private lastVideo: VideoBitrateReport | null = null;
	private audio: ExportParams["audio"];
	private pictureCheck: ExportParams["pictureCheck"];
	private stallMs: number;
	private kept: KeptFrames | undefined;
	private keptShare = 0;
	private makeRoom: (() => boolean) | undefined;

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
		stallMs = EXPORT_STALL_MS,
		kept,
		makeRoom,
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
		this.stallMs = stallMs;
		this.kept = kept;
		this.makeRoom = makeRoom;
	}

	/** After an export stopped: how much of the video (0 to 1) the next one does not have to make again. */
	keptForNext(): number {
		return this.keptShare;
	}

	/** The video bitrate the last finished export was given and used, and what encoded it. */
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
		range = { start: 0, end: rootNode.duration },
	}: {
		rootNode: RootNode;
		signal?: AbortSignal;
		onFinalize?: () => void;
		/** The part of the timeline to make (default: all of it). The video starts at 0 all the same. */
		range?: ExportRange;
	}): Promise<Blob | null> {
		signal?.throwIfAborted();
		const fps = this.renderer.fps;
		const fpsFloat = frameRateToFloat(fps);
		const frameTicksNumerator = TICKS_PER_SECOND * fps.denominator;
		const frameCount = Math.ceil(((range.end - range.start) * fps.numerator) / frameTicksNumerator);
		const frameDuration = fps.denominator / fps.numerator;
		const duration = (range.end - range.start) / TICKS_PER_SECOND;

		// A browser without this encoder (a build without H.264, say) fails here, before any file is made.
		const codec = this.format === "webm" ? "vp9" : "avc";
		const video = this.videoBitrate();
		const width = this.renderer.outputWidth;
		const height = this.renderer.outputHeight;
		const encoding = await waitWithAbort(findVideoEncoding({ codec, width, height, bitrate: video.bitrate }), signal);
		if (!encoding) throw new VideoEncoderUnsupported({ format: this.format, width, height });

		// The video goes to a file on disk as it encodes where the browser allows it (see output-file.ts).
		const sink = await createExportOutput({ extension: this.format });
		// On disk, MP4 keeps its index at the front (fast start) in space reserved for it up front,
		// sized by the most packets each track can get. In memory it is written there at the end.
		const reserve = sink.onDisk && this.format === "mp4";
		const outputFormat =
			this.format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat(reserve ? { fastStart: "reserve" } : {});

		const output = new Output({
			format: outputFormat,
			target: sink.target,
		});

		let cancelled: Promise<unknown> | undefined;
		const cancelOutput = () => {
			if (cancelled || (output.state !== "pending" && output.state !== "started")) return;
			cancelled = output.cancel().catch((error) => console.warn("Failed to cancel export output:", error));
		};
		signal?.addEventListener("abort", cancelOutput, { once: true });
		const { kept } = this;
		let frameEncoder: FrameEncoder | undefined;
		let keptBroken = false;
		/** Where the video starts on the timeline: messages about a frame name its place there. */
		const from = range.start / TICKS_PER_SECOND;
		let frame: { index: number; seconds: number } | undefined;
		try {
			signal?.throwIfAborted();
			let videoBytes = 0;
			const canvas = this.renderer.getOutputCanvas();
			const config: VideoEncodingConfig = { codec, bitrate: video.bitrate, bitrateMode: video.mode, ...encoding.settings };
			const onEncodedPacket = (packet: EncodedPacket, meta?: EncodedVideoChunkMetadata) => {
				videoBytes += packet.byteLength;
				kept?.add(packet, meta);
			};
			const metadata = this.format === "webm" ? { frameRate: fpsFloat } : {};

			/** What the encoder's video looks like, or null when it cannot be found out in time. */
			const tryEncoder = (tvRange: boolean) => {
				const { promise: none, resolve: giveUp } = Promise.withResolvers<null>();
				const limit = setTimeout(() => giveUp(null), PROBE_MS);
				return waitWithAbort(Promise.race([decoderConfigOf({ config, width, height, metadata, tvRange }), none]), signal).catch((error) => {
					signal?.throwIfAborted();
					console.warn("The encoder could not be tried before the export.", error);
					return null;
				}).finally(() => clearTimeout(limit));
			};
			// A browser without a graphics card writes full range colors by itself (see tv-range.ts).
			const tvRange = encoding.encoder === "software" && (await tryEncoder(false))?.colorSpace?.fullRange === true;

			// The frames a stopped export left are used when this encoder's go into one track with them.
			const keptConfig = kept?.decoderConfig;
			if (kept && keptConfig) {
				const mine = await tryEncoder(tvRange);
				if (!mine || !sameDecoder(mine, keptConfig) || kept.frames >= frameCount) await kept.restart();
			}
			const firstNew = kept?.frames ?? 0;
			const track = firstNew > 0 ? new EncodedVideoPacketSource(codec) : null;
			const drawn = track ? null : canvasFrames({ canvas, config: { ...config, onEncodedPacket }, tvRange });

			// WebM writes a default duration for its blocks. MP4 can time a shorter last sample;
			// omitting the fixed-rate metadata lets it use a finer timescale for that sample.
			// One packet per frame.
			output.addVideoTrack(track ?? drawn!.source, reserve ? { ...metadata, maximumPacketCount: frameCount + 8 } : metadata);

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
				// The mix ends with the timeline. A packet is at least 10 ms or 512 samples, whichever is shorter.
				const packetsPerSecond = Math.max(100, this.audio.first.sampleRate / 512);
				output.addAudioTrack(audioSource, reserve
					? { maximumPacketCount: Math.ceil((duration + 1) * packetsPerSecond * 4 / 3) + 64 }
					: {});
			}

			// Every step must settle in time: a stalled one fails the export with where and what it was doing,
			// and its frame is aborted, so the render queue all renderers share moves on for the next export and
			// the preview.
			const stall = new AbortController();
			const workSignal = signal ? AbortSignal.any([signal, stall.signal]) : stall.signal;
			const step = <T>(stage: ExportStage, work: Promise<T>) =>
				guardStall(waitWithAbort(work, signal), this.stallMs, ({ background }) => {
					const stalled = new ExportStalled(stage, this.stallMs, frame, background);
					stall.abort(stalled);
					return stalled;
				});
			await step("starting", output.start());

			let audioFrames = 0;
			const addAudioBlock = async (buffer: AudioBuffer) => {
				signal?.throwIfAborted();
				await step("encoding audio", audioSource!.add(buffer));
				audioFrames += buffer.length;
			};
			if (audioSource && this.audio) await addAudioBlock(this.audio.first);

			const blackRuns = this.pictureCheck ? watchBlackRuns() : null;
			const checkEvery = sampleEvery(fpsFloat);
			const sample = this.pictureCheck?.sample ?? sampleCanvas;
			// The last checked frame that came out lit (root ticks).
			let litTime: number | null = null;
			const keptPackets = kept && track ? kept.packets() : null;
			let shownRead = -1;
			for (let i = 0; i < frameCount; i++) {
				const timeTicks = Math.min(range.end - 1, range.start + Math.round((i * frameTicksNumerator) / fps.numerator));
				const timeSeconds = (i * fps.denominator) / fps.numerator;
				frame = { index: i, seconds: from + timeSeconds };
				// Keep encoded audio close to video so the muxer can interleave without
				// retaining the entire compressed soundtrack before the first frame.
				if (audioSource && this.audio && audioFrames / this.audio.first.sampleRate <= timeSeconds) {
					const next = await step("mixing audio", this.audio.blocks.next());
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
				if (keptPackets && track && i < firstNew) {
					const next = await step("encoding video", keptPackets.next().catch((error) => {
						keptBroken = true;
						throw error;
					}));
					if (next.done) throw new Error("The frames a stopped export left are incomplete.");
					videoBytes += next.value.byteLength;
					await step("encoding video", track.add(next.value, i === 0 ? { decoderConfig: keptConfig! } : undefined));
					const read = Math.floor(((i + 1) / firstNew) * 10) / 10;
					if (read !== shownRead) this.emit("continuing", firstNew / frameCount, (shownRead = read));
					continue;
				}
				frameEncoder ??= track
					? await step("starting", encodeInto({ track, kept: keptConfig!, canvas, config: { ...config, onEncodedPacket }, format: this.format, metadata, tvRange }))
					: { add: drawn!.add, close: async () => drawn!.source.close(), cancel: () => {} };
				const began = performance.now();
				await step("rendering", this.renderer.render({ node: rootNode, time: timeTicks, signal: workSignal }));
				signal?.throwIfAborted();
				if (blackRuns && i % checkEvery === 0) {
					const pixels = sample(this.renderer.getOutputCanvas());
					const black = !!pixels && isBlackFrame(pixels);
					if (pixels && !black) litTime = timeTicks;
					const run = pixels && blackRuns(timeSeconds, black, this.pictureCheck!.pictureAt(timeTicks));
					if (run) {
						// Black in the footage, or a device that stopped drawing: draw a frame that came out lit
						// before (plain white when none has yet) again. Black again means the device stopped; a
						// copy that cannot be read tells nothing, and the export goes on.
						await step("rendering", this.renderer.render(litTime === null
							? { node: whiteFrame(), time: 0, signal: workSignal }
							: { node: rootNode, time: litTime, signal: workSignal }));
						const again = sample(this.renderer.getOutputCanvas());
						if (again && isBlackFrame(again)) throw new UnexpectedBlackFrames(from + run.from);
						blackRuns.reset();
						// The device still draws: put this frame back on the canvas for the encoder.
						await step("rendering", this.renderer.render({ node: rootNode, time: timeTicks, signal: workSignal }));
						signal?.throwIfAborted();
					}
				}
				await step("encoding video", frameEncoder.add(timeSeconds, sampleDuration));

				this.emit("progress", i / frameCount, i + 1);
				if (this.makeRoom?.()) {
					const pause = Math.min(MAX_PAUSE_MS, performance.now() - began);
					await waitWithAbort(new Promise((resolve) => setTimeout(resolve, pause)), signal);
				}
			}

			onFinalize?.();
			signal?.throwIfAborted();
			// A low frame rate can leave multiple audio blocks after the last video timestamp.
			frame = undefined;
			if (audioSource && this.audio) {
				for (let next = await step("mixing audio", this.audio.blocks.next()); !next.done; next = await step("mixing audio", this.audio.blocks.next())) {
					await addAudioBlock(next.value);
				}
				audioSource.close();
			}
			signal?.throwIfAborted();
			if (frameEncoder) await step("finalizing", frameEncoder.close());
			await step("finalizing", output.finalize());
			signal?.throwIfAborted();
			const file = await sink.file();
			// The video is whole: its frames are not needed twice.
			await kept?.finish();
			this.emit("progress", 1);
			if (!file) {
				this.emit("error", new Error("Failed to export video"));
				return null;
			}
			this.lastVideo = videoBitrateReport({ requestedMbps: this.bitrate, targetBps: video.bitrate, encodedBytes: videoBytes, seconds: duration, encoder: encoding.encoder });

			this.emit("complete", file);
			return file;
		} catch (error) {
			cancelOutput();
			frameEncoder?.cancel();
			void sink.discard(cancelled);
			if (kept) {
				// Frames from before it was noticed that the picture was gone are made again.
				const before = keptBroken || error instanceof OtherEncoder ? 0 : error instanceof UnexpectedBlackFrames ? error.from - from
					: error instanceof GraphicsDeviceError && frame ? Math.max(0, frame.seconds - from - LOST_GRAPHICS_SECONDS) : undefined;
				this.keptShare = await kept.stop({ before }) / frameCount;
			}
			if (!signal?.aborted) throw error;
			this.emit("cancelled");
			return null;
		} finally {
			signal?.removeEventListener("abort", cancelOutput);
			this.renderer.videoCache.clear();
		}
	}
}
