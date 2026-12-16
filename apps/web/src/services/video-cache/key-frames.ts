// Single frames of a scrub proxy, a few a second and at any place (#1816). Every frame of a proxy is a key
// frame, so one decoder that stays open decodes just the frame asked for. (`VideoCursor`, for recordings, would
// decode the ones between too, or start a new decoder for each step.)
import { ALL_FORMATS, EncodedPacketSink, Input, UrlSource } from "mediabunny";
import { waitWithAbort } from "@/utils/abort";

/** A read that takes longer has stalled. */
const LIMIT_MS = 1000;
/** Failures in a row after which the file is left alone for a while. One can be a decoder the browser took back while idle. */
const MOST_FAILURES = 2;
const RETRY_MS = 10_000;
/** Enough to read on in: the file is on this computer or in the browser's own cache. */
const CACHE_BYTES = 8 * 2 ** 20;

type Options = {
	/** Leaves the device's hardware decoders, which can be very few on a phone, to the picture itself. */
	software?: boolean;
};

const shared = new Map<string, { frames: KeyFrames; users: number }>();

/** The reader of the proxy at `url`, opened once for all that use it. Each calls `release` once. */
export function acquireKeyFrames(url: string, options?: Options): { frames: KeyFrames; release: () => void } {
	const entry = shared.get(url) ?? { frames: new KeyFrames(url, options), users: 0 };
	shared.set(url, entry);
	entry.users++;
	return {
		frames: entry.frames,
		release() {
			if (--entry.users > 0) return;
			shared.delete(url);
			entry.frames.dispose();
		},
	};
}

/** The reader of the proxy at `url` while something uses it: it answers without opening the file first. */
export const openKeyFrames = (url: string): KeyFrames | undefined => shared.get(url)?.frames;

export class KeyFrames {
	private readonly input: Input;
	private readonly opened: Promise<{ packets: EncodedPacketSink; config: VideoDecoderConfig } | null>;
	private decoder: VideoDecoder | null = null;
	private decoded: VideoFrame | null = null;
	private last: Promise<unknown> = Promise.resolve();
	private failures = 0;
	/** When the last one was (ms). */
	private failed = 0;
	private turn = 0;
	private disposed = false;

	constructor(url: string, { software = false }: Options = {}) {
		this.input = new Input({ source: new UrlSource(url, { getRetryDelay: () => null, maxCacheSize: CACHE_BYTES }), formats: ALL_FORMATS });
		this.opened = this.open(software);
		this.opened.catch(() => {});
	}

	private async open(software: boolean) {
		const track = await this.input.getPrimaryVideoTrack();
		const config = await track?.getDecoderConfig();
		// A decoder of the browser drops the transparency.
		if (!track || !config || await track.canBeTransparent()) return null;
		return { packets: new EncodedPacketSink(track), config: { ...config, optimizeForLatency: true, ...(software && { hardwareAcceleration: "prefer-software" as const }) } };
	}

	/** The frame that shows at `time` (seconds), for the caller to close. Null when it cannot be read so. One is read after the other. */
	frameAt(time: number): Promise<VideoFrame | null> {
		const read = this.last.then(() => this.read(time));
		this.last = read;
		return read;
	}

	private async read(time: number): Promise<VideoFrame | null> {
		if (this.disposed || (this.failures >= MOST_FAILURES && performance.now() - this.failed < RETRY_MS)) return null;
		const turn = ++this.turn;
		const work = this.decode(time, turn);
		try {
			const frame = await waitWithAbort(work, AbortSignal.timeout(LIMIT_MS));
			if (frame) this.failures = 0;
			return frame;
		} catch {
			void work.then((late) => late?.close(), () => {});
			this.turn++;
			this.failures++;
			this.failed = performance.now();
			this.close();
			return null;
		}
	}

	/** `turn`: one that came too late stops where it is. */
	private async decode(time: number, turn: number): Promise<VideoFrame | null> {
		const opened = await this.opened;
		const packet = await opened?.packets.getPacket(time);
		if (!opened || !packet || turn !== this.turn || this.disposed) return null;
		const decoder = (this.decoder ??= this.start(opened.config));
		decoder.decode(packet.toEncodedVideoChunk());
		await decoder.flush();
		const frame = this.decoded;
		this.decoded = null;
		return frame;
	}

	private start(config: VideoDecoderConfig): VideoDecoder {
		const decoder = new VideoDecoder({
			output: (frame) => {
				this.decoded?.close();
				this.decoded = frame;
			},
			// The read that waits for it fails with it.
			error: () => {},
		});
		decoder.configure(config);
		return decoder;
	}

	private close(): void {
		if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
		this.decoder = null;
		this.decoded?.close();
		this.decoded = null;
	}

	/** Closes the decoder, after what was asked for before, until the next read. */
	rest(): void {
		const asked = this.last;
		this.last = asked.then(() => this.close());
	}

	dispose(): void {
		this.disposed = true;
		this.close();
		this.input.dispose();
	}
}
