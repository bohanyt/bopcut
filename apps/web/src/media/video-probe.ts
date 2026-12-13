import {
	ALL_FORMATS,
	type EncodedPacket,
	EncodedPacketSink,
	Input,
	VideoSampleSink,
	type InputTrack,
	type InputVideoTrack,
	type VideoSample,
} from "mediabunny";
import { waitWithAbort } from "@/utils/abort";
import { mediaSource, type MediaFile } from "@/media/media-file";

export async function withVideoInput<T>(
	file: MediaFile,
	signal: AbortSignal | undefined,
	read: (input: Input) => Promise<T>,
): Promise<T> {
	signal?.throwIfAborted();
	const input = new Input({ source: mediaSource(file), formats: ALL_FORMATS });
	try {
		return await waitWithAbort(read(input), signal);
	} finally {
		input.dispose();
	}
}

/** What a converted copy would be: VP9 WebM with alpha, VP9 WebM (a browser with no H.264 decoder), or H.264 MP4. */
export type VideoTarget = "vp9-webm-alpha" | "vp9-webm" | "h264-mp4";

/**
 * What an agent reads of a video the browser could not decode, beside the reason (see the draft results in
 * docs/agent/media.md). `codec` is as the reason names it, null when the file does not say; `hasAlpha` is
 * true for a codec that can carry transparency, and `target` is then VP9 WebM with alpha (an opaque file of that
 * codec still converts to H.264 MP4); `ffmpegAvailable` is null when the editor's server was not asked or did not answer.
 */
export type UndecodableVideoDetails = { codec: string | null; hasAlpha: boolean; target: VideoTarget; ffmpegAvailable: boolean | null };

/** A video track the browser has no decoder for: the editor's server can convert the file (see processing). */
export class UndecodableVideo extends Error {
	readonly codec: string | null;
	readonly hasAlpha: boolean;
	readonly target: VideoTarget;
	constructor(message: string, { codec, hasAlpha, target }: { codec: string | null; hasAlpha: boolean; target: VideoTarget }) {
		super(message);
		this.codec = codec;
		this.hasAlpha = hasAlpha;
		this.target = target;
	}
}

/**
 * QuickTime codecs that can carry an alpha channel: SpeedHQ with alpha (SHQ1, 3, 5, 7, 9, as NDI records),
 * ProRes 4444 (and XQ), QuickTime Animation, PNG and HAP with alpha (Alpha, Q Alpha, Alpha-Only, R).
 * Their sample entry does not say whether this file uses it, so the advice names both targets.
 */
const ALPHA_CAPABLE_CODEC = /^(shq[13579]|ap4h|ap4x|rle|png|hap5|hapm|hapa|hap7)$/i;

/** Whether a track's codec can carry transparency, read without decoding it (see split-probe). */
export async function mayCarryAlpha(track: InputVideoTrack): Promise<boolean> {
	return ALPHA_CAPABLE_CODEC.test(String(track.internalCodecId ?? "").trim()) || await Promise.resolve().then(() => track.canBeTransparent()).catch(() => false);
}

/** Why a file with no picture track at all is refused as video; it may still be sound (see processing). */
export const NO_VIDEO_TRACK = "No video track found in the file";

export async function getDecodableVideoTrack(input: Input): Promise<InputVideoTrack> {
	const track = await input.getPrimaryVideoTrack();
	if (!track) throw new Error(NO_VIDEO_TRACK);
	if (!await track.canDecode()) {
		const codec = track.codec ?? track.internalCodecId;
		// Some Chromium builds (such as the one test tools install) have no H.264 decoder.
		if (codec === "avc") {
			throw new UndecodableVideo("H.264 cannot be decoded in this browser. Open the editor in Chrome, Edge or Safari, or convert the file to VP9 WebM.",
				{ codec: "H.264", hasAlpha: false, target: "vp9-webm" });
		}
		const named = codec == null ? null : String(codec).trim().toUpperCase();
		const label = named ?? "The video codec";
		// H.264 has no alpha: following "convert it to H.264" would turn a transparent background black.
		const alpha = ALPHA_CAPABLE_CODEC.test(String(track.internalCodecId ?? "").trim()) ||
			await Promise.resolve().then(() => track.canBeTransparent()).catch(() => false);
		if (alpha) {
			throw new UndecodableVideo(`${label} cannot be decoded in this browser. Convert it to VP9 WebM with alpha to keep its transparency, or to H.264 MP4 if it has none.`,
				{ codec: named, hasAlpha: true, target: "vp9-webm-alpha" });
		}
		const advice = codec === "hevc" ? " or try importing it in Safari" : "";
		throw new UndecodableVideo(`${label} cannot be decoded in this browser. Convert it to H.264 MP4${advice}.`, { codec: named, hasAlpha: false, target: "h264-mp4" });
	}
	return track;
}

/**
 * The same track, decoded in software. A phone has few hardware video decoders (some have one), so a
 * second video open at the same time, or a check while the preview holds the decoder, fails to decode
 * in hardware ("Decoding error") although software decoding works.
 */
export function softwareVideoTrack(track: InputVideoTrack): InputVideoTrack {
	return Object.create(track, {
		getDecoderConfig: {
			value: async (): Promise<VideoDecoderConfig | null> => {
				const config = await track.getDecoderConfig();
				return config && { ...config, hardwareAcceleration: "prefer-software" };
			},
		},
	});
}

/**
 * Decodes with the track as the browser prefers, and once more in software when that fails (see
 * softwareVideoTrack). An error from software is the one reported: the first is often only a busy decoder.
 */
export async function withSoftwareRetry<T>(
	track: InputVideoTrack,
	signal: AbortSignal | undefined,
	decode: (track: InputVideoTrack) => Promise<T>,
): Promise<T> {
	try {
		return await decode(track);
	} catch {
		signal?.throwIfAborted();
		return decode(softwareVideoTrack(track));
	}
}

/** Read the end of the encoded stream, including reordered packets after the last presentation timestamp. */
export const INCOMPLETE_TRACK = "The track has missing packet data";

export async function checkPacketTail(track: InputTrack, signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	const sink = new EncodedPacketSink(track);
	// In a file cut short, the read of a packet the index places past the end fails inside the reader.
	const read = (next: Promise<EncodedPacket | null>) => next.catch(() => {
		signal?.throwIfAborted();
		throw new Error(INCOMPLETE_TRACK);
	});
	let packet = await read(sink.getPacket(Infinity));
	if (!packet) throw new Error(INCOMPLETE_TRACK);
	while (packet) {
		signal?.throwIfAborted();
		if (!packet.data.length || packet.data.length !== packet.byteLength) {
			throw new Error(INCOMPLETE_TRACK);
		}
		packet = await read(sink.getNextPacket(packet));
	}
}

export async function withFirstSample<Sample extends { close(): void }, Result>(
	samples: AsyncGenerator<Sample, void, unknown>,
	signal: AbortSignal | undefined,
	use: (sample: Sample | null) => Result,
): Promise<Result> {
	try {
		const first = samples.next().then(({ value }) => {
			try {
				signal?.throwIfAborted();
				return use(value ?? null);
			} finally {
				value?.close();
			}
		});
		return await waitWithAbort(first, signal);
	} finally {
		await samples.return();
	}
}

export async function withFirstVideoFrame<T>(
	track: InputVideoTrack,
	signal: AbortSignal | undefined,
	use: (frame: VideoSample) => T,
): Promise<T> {
	const timestamp = await track.getFirstTimestamp();
	signal?.throwIfAborted();
	return withFirstSample(new VideoSampleSink(track).samples(timestamp), signal, (frame) => {
		if (!frame) throw new Error("No video frames could be decoded");
		return use(frame);
	});
}

export function verifyVideoFile(file: MediaFile, signal: AbortSignal): Promise<void> {
	return withVideoInput(file, signal, async (input) => {
		const track = await getDecodableVideoTrack(input);
		await checkPacketTail(track, signal);
		await withSoftwareRetry(track, signal, (decoded) => withFirstVideoFrame(decoded, signal, () => {}));
	});
}

/** Packets read from each sampled stretch of a video when estimating its frame rate. */
export const FRAME_RATE_WINDOW_PACKETS = 100;
/** Stretches sampled: the start of the video and evenly spaced points after it. */
export const FRAME_RATE_WINDOWS = 5;
/**
 * Frames left out at the start of a stretch that does not begin at the first packet. Read in decode
 * order from the middle of a video with reordered frames (B-frames), the first frames shown can miss
 * a few that were decoded before the stretch began, which would make the rate read slow.
 */
const REORDERED_LEAD_FRAMES = 16;

/**
 * The video's frame rate: the highest packet rate among a few stretches spread over it. A variable
 * frame rate video can change pace after its start (a phone switching to 60 fps, a screen recording
 * that begins on a still screen), so its first packets alone can read too low. Reads only packet
 * metadata, at most FRAME_RATE_WINDOWS stretches of about FRAME_RATE_WINDOW_PACKETS packets.
 */
export async function estimateFrameRate(track: InputVideoTrack, signal?: AbortSignal): Promise<number> {
	const sink = new EncodedPacketSink(track);
	const options = { metadataOnly: true };
	const first = await track.getFirstTimestamp();
	const end = await track.computeDuration();
	let best = 0;
	const started = new Set<number>();
	for (let window = 0; window < FRAME_RATE_WINDOWS; window++) {
		signal?.throwIfAborted();
		const startPacket = window === 0
			? await sink.getFirstPacket(options)
			: await sink.getPacket(first + ((end - first) * window) / FRAME_RATE_WINDOWS, options);
		if (!startPacket || started.has(startPacket.timestamp)) continue;
		started.add(startPacket.timestamp);
		const times: number[] = [];
		let to = -Infinity;
		for await (const packet of sink.packets(startPacket, undefined, options)) {
			// Reordered packets: keep reading until the stretch is whole at its end, in presentation order.
			if (times.length >= FRAME_RATE_WINDOW_PACKETS && packet.timestamp >= to) break;
			times.push(packet.timestamp);
			to = Math.max(to, packet.timestamp + packet.duration);
		}
		// A later stretch cut short by the end of a short video overlaps the one before it, and its few
		// packets give a noisy rate.
		if (window > 0 && times.length < FRAME_RATE_WINDOW_PACKETS / 2) continue;
		times.sort((a, b) => a - b);
		const lead = window === 0 ? 0 : REORDERED_LEAD_FRAMES;
		const from = times[lead];
		if (from !== undefined && to > from) best = Math.max(best, Number(((times.length - lead) / (to - from)).toPrecision(16)));
	}
	return best;
}
