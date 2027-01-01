import {
	ALL_FORMATS,
	EncodedPacketSink,
	Input,
	UrlSource,
	VideoSampleSink,
	type InputVideoTrack,
	type VideoSample,
} from "mediabunny";
import { getDecodableVideoTrack, softwareVideoTrack } from "@/media/video-probe";
import { drawFrame } from "@/media/hdr-picture";
import { hdrTransfer } from "@/media/hdr-tone";
import { mediaSource, type MediaFile } from "@/media/media-file";
import { fitSurfaceSize } from "@/services/renderer/scale";
import { waitWithAbort } from "@/utils/abort";
import { incrementCounter, isRenderPerfEnabled } from "@/diagnostics/render-perf";
import { openKeyFrames } from "./key-frames";

type VideoSize = { width: number; height: number };
type VideoFrame = {
	canvas: OffscreenCanvas;
	timestamp: number;
	sourceWidth: number;
	sourceHeight: number;
};
type VideoRequest = { cursor: VideoCursor; sample: Promise<VideoSample | null> };
type DecodedFrame = { sample: VideoSample; track: InputVideoTrack; cursor: VideoCursor };
type VideoSeek = { file: MediaFile | string; time: number; throwOnSeekError?: boolean; signal?: AbortSignal };
type VideoSource = {
	input: Input;
	track: Promise<InputVideoTrack>;
	cursors: VideoCursor[];
	requests: Map<number, VideoRequest>;
	used: Set<VideoCursor>;
	/** Opened before a frame needs them, by the time (seconds) they start at (see `readAhead`). */
	ahead: Map<number, AheadRead>;
	lastPacketTime?: Promise<number | undefined>;
	softwareTrack?: InputVideoTrack;
};
/** `cursor`: once the file is open. `done`: its first frame is decoded (`ready`), or it could not be. */
type AheadRead = { cursor?: VideoCursor; ready: boolean; done: Promise<void> };

/**
 * How far past the frame shown a target's key frame may be (seconds) for decoding on to the target to
 * cost no more than restarting from that key frame: a restart flushes the decoder and starts a new read,
 * worth a few frames (#1641).
 */
const RESTART_COST = 0.1;
/** Without the key frames' times (packets that cannot say), how far ahead (seconds) is decoded on to. */
const STEP_WITHOUT_KEYS = 2;
/** Failed key frame lookups after which a cursor stops asking, and STEP_WITHOUT_KEYS decides. */
const KEY_LOOKUP_FAILURES = 3;
/** How far behind the time asked for (seconds) an open decoder may be to count as the one that plays there. */
const PLAYS_ON_WITHIN = 1;
/** Times of one frame that were computed in two ways differ by less. */
const SAME_TIME = 1e-3;

class VideoCursor {
	private iterator: AsyncGenerator<VideoSample, void, unknown> | null = null;
	private currentStart = 0;
	private current: VideoSample | null = null;
	private next: Promise<VideoSample | null> | null = null;
	exhausted = false;
	private sink: VideoSampleSink;
	private surfaces: { canvas: OffscreenCanvas; timestamp: number }[] = [];
	private frames = new Map<string, VideoFrame>();
	/** null until a key frame is looked up. */
	private packets: EncodedPacketSink | null = null;
	/** Key frame lookups that failed (a read error); see KEY_LOOKUP_FAILURES. */
	private keyLookupFailures = 0;
	/** The key frame interval looked up last: its key frame's time and the next one's (Infinity after the last). */
	private keyRange: { key: number; next: number } | null = null;
	/**
	 * Render diagnostics count this cursor's work under names ending in ".alpha" when its video can be
	 * transparent; asked once they are on.
	 */
	private counterSuffix: string | undefined;

	/** software: decodes with softwareVideoTrack, after a hardware decoder failed for its file. */
	constructor(private readonly track: InputVideoTrack, readonly software = false) {
		this.sink = new VideoSampleSink(track);
	}

	/** Counts for the render diagnostics (window.__renderPerf): seeks, restarts, key frame lookups, frames and redraws. */
	private count(name: string): void {
		if (!isRenderPerfEnabled()) return;
		if (this.counterSuffix === undefined) {
			this.counterSuffix = "";
			void Promise.resolve().then(() => this.track.canBeTransparent()).then((alpha) => {
				if (alpha) this.counterSuffix = ".alpha";
			}, () => {});
		}
		incrementCounter({ name: name + this.counterSuffix });
	}

	distanceFrom(time: number): number {
		return Math.abs(time - this.currentStart);
	}

	/** Whether its frame at `time` comes from decoding on a little, as while a clip plays. */
	playsAt(time: number, within = PLAYS_ON_WITHIN): boolean {
		return this.iterator !== null && time >= this.currentStart - SAME_TIME && time <= this.currentStart + within;
	}

	async readAt(time: number): Promise<VideoSample | null> {
		const start = this.currentStart;
		const iterator = this.iterator;
		if (iterator && time >= start) {
			if (this.current && time < this.current.timestamp) return this.current;
			try {
				// From the frame shown: after a seek before the first frame, that is later than the seek's time.
				const steps = await this.stepsTo(time, Math.max(start, this.current?.timestamp ?? start));
				if (iterator !== this.iterator) return null;
				if (steps) {
					this.count("videoSeekStep");
					return await this.advanceTo(time);
				}
				const next = await this.next;
				if (iterator !== this.iterator) return null;
				// A known gap or end of stream is cheaper to hold than to seek again.
				if (!next || next.timestamp > time) return this.current;
			} catch {
				if (iterator !== this.iterator) return null;
				// Retry a failed sequential read from its keyframe.
			}
		}

		this.reset();
		this.count("videoSeekRestart");
		this.currentStart = time;
		this.iterator = this.sink.samples(time);
		this.prefetch(this.iterator);
		return this.advanceTo(time);
	}

	/**
	 * Whether decoding on from the frame shown at `from` to `time` costs no more than restarting at `time`,
	 * which decodes from its key frame: so when that key frame is not past the frame shown (by more than a
	 * restart's own cost). Sequential playback never looks a key frame up.
	 */
	private async stepsTo(time: number, from: number): Promise<boolean> {
		if (time < from + RESTART_COST) return true;
		const key = await this.keyFrameBefore(time);
		return key === null ? time < from + STEP_WITHOUT_KEYS : key < from + RESTART_COST;
	}

	/** The time of the key frame a decode of `time` starts from, kept per key frame interval; null when the file cannot say. */
	private async keyFrameBefore(time: number): Promise<number | null> {
		const known = this.keyRange;
		if (known && time >= known.key && time < known.next) return known.key;
		if (this.keyLookupFailures >= KEY_LOOKUP_FAILURES) return null;
		this.count("videoKeyLookup");
		try {
			this.packets ??= new EncodedPacketSink(this.track);
			const key = await this.packets.getKeyPacket(time, { verifyKeyPackets: true });
			if (!key) return null;
			// Only the next key frame's time is needed, so its data is not read. Not verified, it can be a
			// packet only marked as a key frame: the interval kept is then shorter, never wrong.
			const next = await this.packets.getNextKeyPacket(key, { metadataOnly: true });
			this.keyRange = { key: key.timestamp, next: next?.timestamp ?? Infinity };
			return key.timestamp;
		} catch {
			// A read failed: the 2 s rule decides this time, and the next lookup tries again.
			this.keyLookupFailures++;
			return null;
		}
	}

	private async advanceTo(time: number): Promise<VideoSample | null> {
		const iterator = this.iterator;
		while (iterator && this.next && this.current?.timestamp !== time) {
			const awaited = this.next;
			const next = await awaited;
			if (iterator !== this.iterator) return null;
			// The read of a frame that was given up goes on beside this one and has taken it: see how far that got.
			if (this.next !== awaited) continue;
			if (!next) {
				if (!this.current) throw new Error("No video frames could be decoded");
				break;
			}
			if (this.current && next.timestamp > time) break;

			this.current?.close();
			this.current = next;
			this.count("videoFrameAdvanced");
			// A seek before the first presentation timestamp displays the first sample immediately.
			this.currentStart = Math.min(next.timestamp, time);
			this.prefetch(iterator);
			if (next.timestamp >= time) break;
		}
		// A frame remains active until the next presentation timestamp, including VFR gaps.
		return this.current;
	}

	private prefetch(iterator: AsyncGenerator<VideoSample, void, unknown>): void {
		this.next = iterator.next().then(({ value }) => {
			if (iterator === this.iterator) {
				this.exhausted = value === undefined;
				return value ?? null;
			}
			value?.close();
			return null;
		});
		// The next request can recover by seeking, even if prefetch fails between renders.
		void this.next.catch(() => {});
	}

	rasterize(sample: VideoSample, track: InputVideoTrack, scale: number, maxTextureDimension: number): VideoFrame {
		const sourceWidth = track.displayWidth;
		const sourceHeight = track.displayHeight;
		// Round up in half-octave steps so a zoom animation can reuse the same canvas allocation.
		const budget = scale >= 1 || !Number.isFinite(scale)
			? 1
			: 2 ** (Math.ceil(Math.log2(Math.max(0, scale)) * 2) / 2);
		const { width, height } = budget * Math.max(sourceWidth, sourceHeight) > maxTextureDimension
			? fitSurfaceSize(sourceWidth, sourceHeight, maxTextureDimension)
			: {
				width: Math.max(1, Math.ceil(sourceWidth * budget)),
				height: Math.max(1, Math.ceil(sourceHeight * budget)),
			};
		const key = `${width}x${height}`;
		const cached = this.frames.get(key);
		if (cached) return cached;

		const index = this.frames.size;
		const surface = this.surfaces[index] ?? {
			canvas: new OffscreenCanvas(width, height),
			timestamp: NaN,
		};
		const { canvas } = surface;
		const resized = canvas.width !== width || canvas.height !== height;
		if (resized) {
			canvas.width = width;
			canvas.height = height;
		}
		if (resized || surface.timestamp !== sample.timestamp) {
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("Failed to get 2d context for video frame");
			ctx.clearRect(0, 0, width, height);
			drawFrame(ctx, hdrTransfer(sample.colorSpace?.transfer), (context) => sample.drawWithFit(context, { fit: "fill", rotation: track.rotation }));
			this.count("videoRasterize");
			surface.timestamp = sample.timestamp;
		}
		this.surfaces[index] = surface;
		const frame = { canvas, timestamp: sample.timestamp, sourceWidth, sourceHeight };
		this.frames.set(key, frame);
		return frame;
	}

	finishFrame(): void {
		this.surfaces.length = this.frames.size;
		this.frames.clear();
	}

	private reset(): void {
		const { iterator, next } = this;
		this.iterator = null;
		this.next = null;
		this.exhausted = false;
		this.current?.close();
		this.current = null;
		// A resolved lookahead belongs to this cursor even if we never advance to it.
		void next?.then((sample) => sample?.close(), () => {});
		void iterator?.return().catch(() => {});
	}

	dispose(): void {
		this.reset();
		this.frames.clear();
		this.surfaces.length = 0;
	}
}

/** Video samples and surfaces belong to one renderer. A cursor serves one source time per frame. */
export class VideoCache {
	private sources = new Map<MediaFile | string, VideoSource>();
	private failedSources = new WeakMap<MediaFile, { error: unknown }>();
	/** Files whose hardware decoding failed in this cache: they are decoded in software from then on. */
	private softwareFiles = new Set<MediaFile | string>();
	/** Files `readAhead` got no frame of. After a second one it is the device (a phone may have one decoder): none is opened ahead any more. */
	private aheadRefused = new Set<MediaFile>();
	/** What was drawn of proxies that something else has open (see `openKeyFrames`), and how many of a file this frame uses. */
	private warm = new Map<string, { canvases: OffscreenCanvas[]; used: number }>();

	/**
	 * Opens these moments before a frame needs them, each with a decoder of its own, so that a cut does not
	 * wait for one. They stay until a frame at or after their time uses them, or until a later call leaves
	 * them out. Files that `opensAhead` is false for are passed over.
	 */
	readAhead(wanted: readonly { file: MediaFile; time: number }[]): void {
		this.closeAhead((file, time) => !wanted.some((seek) => seek.file === file && seek.time === time));
		for (const { file, time } of wanted) {
			if (!this.opensAhead(file)) continue;
			const source = this.getSource(file);
			if (source.ahead.has(time)) continue;
			const ahead: AheadRead = { ready: false, done: Promise.resolve() };
			source.ahead.set(time, ahead);
			ahead.done = source.track.then(async (track) => {
				if (source.ahead.get(time) !== ahead) return;
				ahead.cursor = new VideoCursor(track);
				await ahead.cursor.readAt(time);
				ahead.ready = true;
			}).catch(() => {
				if (!ahead.cursor) return void (source.ahead.get(time) === ahead && source.ahead.delete(time));
				ahead.cursor.dispose();
				// Closed while it opened, with its file or because it was left out: that says nothing about the device.
				if (this.sources.get(file) !== source) return;
				if (source.ahead.get(time) === ahead) source.ahead.delete(time);
				else if (!source.cursors.includes(ahead.cursor)) return;
				// Not marked for software: the frame itself still tries the hardware, with none but the decoders in use open.
				this.aheadRefused.add(file);
				this.closeAhead(() => true);
			});
		}
	}

	private closeAhead(which: (file: MediaFile | string, time: number) => boolean): void {
		for (const [file, source] of this.sources) {
			for (const [time, { cursor }] of source.ahead) {
				if (!which(file, time)) continue;
				source.ahead.delete(time);
				cursor?.dispose();
			}
		}
	}

	/** Whether `readAhead` opens this file: not when the device has no decoder to spare, or for one decoded in software. */
	opensAhead(file: MediaFile): boolean {
		return this.aheadRefused.size < 2 && !this.aheadRefused.has(file) && !this.softwareFiles.has(file) && !this.failedSources.has(file);
	}

	/** Whether a frame at `time` needs no new decoder and no seek. */
	isOpenAt(file: MediaFile, time: number): boolean {
		const source = this.sources.get(file);
		return !!source && (source.cursors.some((cursor) => cursor.playsAt(time)) ||
			[...source.ahead].some(([start, { cursor, ready }]) => ready && start <= time + SAME_TIME && cursor?.playsAt(time)));
	}

	/** The decoder opened ahead for a frame at `time`, unless `playing`, the one in use that is nearest, is as near: it plays on from there. */
	private takeAhead(source: VideoSource, time: number, playing: VideoCursor | undefined): { cursor: VideoCursor; done: Promise<void> } | null {
		// A clip that plays past the moment the next one starts from leaves that one's decoder alone.
		if (playing?.playsAt(time, RESTART_COST)) return null;
		const nearest = playing?.playsAt(time) ? playing.distanceFrom(time) : Infinity;
		let found: { start: number; cursor: VideoCursor; done: Promise<void> } | null = null;
		for (const [start, { cursor, done }] of source.ahead) {
			if (!cursor || start > time + SAME_TIME || time - start >= nearest) continue;
			if (!found || start > found.start) found = { start, cursor, done };
		}
		if (found) {
			source.ahead.delete(found.start);
			source.cursors.push(found.cursor);
		}
		return found;
	}

	async getFrameAt({
		getScale,
		maxTextureDimension = Infinity,
		...seek
	}: VideoSeek & {
		getScale?: (source: VideoSize) => number;
		maxTextureDimension?: number;
	}): Promise<VideoFrame | null> {
		const decoded = await this.readAt(seek);
		seek.signal?.throwIfAborted();
		if (!decoded) return null;
		const { sample, track, cursor } = decoded;
		const scale = getScale?.({ width: track.displayWidth, height: track.displayHeight }) ?? 1;
		return cursor.rasterize(sample, track, scale, maxTextureDimension);
	}

	async prepareFrame(seek: VideoSeek): Promise<boolean> {
		return (await this.readAt(seek)) !== null;
	}

	async getProxyFrameAt(file: string, time: number, maxTextureDimension = Infinity, signal?: AbortSignal) {
		// The angles beside the preview have it open: a switch to one does not wait for it.
		const warm = await openKeyFrames(file)?.frameAt(time);
		if (warm) return this.drawWarm(file, warm);
		signal?.throwIfAborted();
		const deadline = AbortSignal.timeout(1000);
		const scope = signal ? AbortSignal.any([signal, deadline]) : deadline;
		try {
			const frame = await waitWithAbort(this.getFrameAt({ file, time, maxTextureDimension, signal: scope }), scope);
			if (frame) return frame;
		} catch {
			signal?.throwIfAborted();
		} finally {
			if (scope.aborted) this.discardSource(file);
		}
		this.discardSource(file);
		return null;
	}

	/** A canvas stays with its file: the compositor tells pictures apart by canvas and time. */
	private drawWarm(file: string, frame: globalThis.VideoFrame): VideoFrame {
		const { displayWidth: width, displayHeight: height } = frame;
		const drawn = this.warm.get(file) ?? { canvases: [], used: 0 };
		this.warm.set(file, drawn);
		const canvas = (drawn.canvases[drawn.used++] ??= new OffscreenCanvas(width, height));
		try {
			const context = canvas.getContext("2d");
			if (!context) throw new Error("Failed to get 2d context for video frame");
			context.drawImage(frame, 0, 0, width, height);
			return { canvas, timestamp: frame.timestamp / 1e6, sourceWidth: width, sourceHeight: height };
		} finally {
			frame.close();
		}
	}

	takePreparedSources(cache: VideoCache): void {
		for (const [file, source] of cache.sources) {
			const previous = this.sources.get(file);
			if (previous) {
				this.closeSource(previous);
			}
			this.sources.set(file, source);
		}
		for (const file of cache.softwareFiles) this.softwareFiles.add(file);
		cache.sources.clear();
	}

	private async readAt({ file, time, throwOnSeekError = false, signal }: VideoSeek): Promise<DecodedFrame | null> {
		signal?.throwIfAborted();
		const failed = typeof file === "string" ? undefined : this.failedSources.get(file);
		if (failed) {
			if (throwOnSeekError) throw failed.error;
			return null;
		}
		const source = this.getSource(file);
		let track: InputVideoTrack;
		try {
			// An open that never settles still lets an aborted frame unwind.
			track = await waitWithAbort(source.track, signal);
		} catch (error) {
			signal?.throwIfAborted();
			if (throwOnSeekError) throw error;
			return null;
		}
		signal?.throwIfAborted();
		if (this.sources.get(file) !== source) return null;

		let request = source.requests.get(time);
		if (!request) {
			const software = this.softwareFiles.has(file);
			let cursor: VideoCursor | undefined;
			for (const candidate of source.cursors) {
				if (source.used.has(candidate) || candidate.software !== software) continue;
				if (!cursor || candidate.distanceFrom(time) < cursor.distanceFrom(time)) {
					cursor = candidate;
				}
			}
			const ahead = software ? null : this.takeAhead(source, time, cursor);
			if (ahead) cursor = ahead.cursor;
			if (!cursor) {
				cursor = software
					? new VideoCursor(source.softwareTrack ??= softwareVideoTrack(track), true)
					: new VideoCursor(track);
				source.cursors.push(cursor);
			}
			// A cursor reads one time after the other: the first frame of one opened ahead may still be on its way.
			request = { cursor, sample: ahead ? ahead.done.then(() => this.sources.get(file) === source ? ahead.cursor.readAt(time) : null) : cursor.readAt(time) };
			source.requests.set(time, request);
			source.used.add(cursor);
		}

		let sample: VideoSample | null;
		try {
			// A decode that never settles still lets an aborted frame unwind.
			sample = await waitWithAbort(request.sample, signal);
		} catch (error) {
			signal?.throwIfAborted();
			if (!request.cursor.software && this.sources.get(file) === source) {
				// A hardware decoder can be refused while others are open (a phone may have only one):
				// the file is decoded in software from now on, and this read is tried once more.
				this.softwareFiles.add(file);
				this.dropCursor(source, request.cursor);
				return this.readAt({ file, time, throwOnSeekError, signal });
			}
			if (throwOnSeekError) throw error;
			console.warn("Failed to seek video:", error);
			return null;
		}
		signal?.throwIfAborted();
		if (this.sources.get(file) !== source || !sample) return null;
		if (throwOnSeekError && request.cursor.exhausted && time > sample.timestamp &&
			time >= sample.timestamp + sample.duration) {
			// Real VFR gaps and holds past a video's last frame are valid. An early end
			// while the container still advertises later packets is a failed decode.
			source.lastPacketTime ??= new EncodedPacketSink(track).getPacket(Infinity, { metadataOnly: true })
				.then((packet) => packet?.timestamp);
			const lastPacketTime = await waitWithAbort(source.lastPacketTime, signal);
			signal?.throwIfAborted();
			if (this.sources.get(file) !== source) return null;
			if (lastPacketTime !== undefined && lastPacketTime - sample.timestamp > 1e-6) {
				throw new Error("Video decoding ended before the last packet");
			}
		}
		return { sample, track, cursor: request.cursor };
	}

	private getSource(file: MediaFile | string): VideoSource {
		const existing = this.sources.get(file);
		if (existing) return existing;

		const input = new Input({
			source: typeof file === "string" ? new UrlSource(file, { getRetryDelay: () => null }) : mediaSource(file),
			formats: ALL_FORMATS,
		});
		const track = getDecodableVideoTrack(input).catch((error) => {
			if (this.sources.get(file)?.input === input) {
				this.sources.delete(file);
				if (typeof file !== "string") this.failedSources.set(file, { error });
				input.dispose();
				console.warn(`Failed to open video "${typeof file === "string" ? file : file.name}":`, error);
			}
			throw error;
		});
		const source: VideoSource = { input, track, cursors: [], requests: new Map(), used: new Set(), ahead: new Map() };
		this.sources.set(file, source);
		return source;
	}

	private closeSource({ cursors, ahead, input }: VideoSource): void {
		for (const cursor of cursors) cursor.dispose();
		for (const { cursor } of ahead.values()) cursor?.dispose();
		ahead.clear();
		input.dispose();
	}

	private dropCursor(source: VideoSource, cursor: VideoCursor) {
		cursor.dispose();
		source.cursors = source.cursors.filter((candidate) => candidate !== cursor);
		source.used.delete(cursor);
		for (const [time, request] of source.requests) if (request.cursor === cursor) source.requests.delete(time);
	}

	discardSource(file: MediaFile | string) {
		const source = this.sources.get(file);
		if (!source) return;
		this.sources.delete(file);
		this.closeSource(source);
	}

	finishFrame(): void {
		for (const [file, drawn] of this.warm) {
			if (drawn.used === 0) this.warm.delete(file);
			drawn.canvases.length = drawn.used;
			drawn.used = 0;
		}
		for (const [file, source] of this.sources) {
			for (const cursor of source.cursors) {
				if (source.used.has(cursor)) cursor.finishFrame();
				else cursor.dispose();
			}
			source.cursors = source.cursors.filter((cursor) => source.used.has(cursor));
			source.requests.clear();
			source.used.clear();
			if (!source.cursors.length && !source.ahead.size) {
				source.input.dispose();
				this.sources.delete(file);
			}
		}
	}

	/** Closes every decoder. With keepSoftwareFiles, files that needed software decoding skip the hardware try next time. */
	clear({ keepSoftwareFiles = false }: { keepSoftwareFiles?: boolean } = {}): void {
		for (const source of this.sources.values()) this.closeSource(source);
		this.sources.clear();
		this.warm.clear();
		this.failedSources = new WeakMap();
		if (keepSoftwareFiles) return;
		this.softwareFiles.clear();
		this.aheadRefused.clear();
	}
}
