// The picture a video goes by in Media, on its clips and in lists: its first frame, or, when the video opens on one flat
// color (a fade-in, a black card), the first moment looked at that shows something.
import { EncodedPacketSink, type InputVideoTrack, type VideoSample, VideoSampleSink } from "mediabunny";
import { drawFrame } from "./hdr-picture";
import { hdrTransfer } from "./hdr-tone";
import { renderThumbnailDataUrl } from "./thumbnail";
import { withFirstSample, withFirstVideoFrame, withSoftwareRetry } from "./video-probe";

type Picture = { url: string | null; flat: boolean };

/** Seconds after the start whose very frame is read: near enough to decode up to from the start. */
const SOON = [1, 3];
/** Later looks, a time and shares of the length: only the key frame there is decoded, whatever the file's size. */
const LATER_SECONDS = 10;
const LATER_SHARES = [0.25, 0.5];

/** Most by which a color channel (0–255) of a flat picture varies: noise and compression, not something to see. */
const FLAT = 24;
/** A picture is judged this small, so grain and stray pixels average out. */
const LOOK = { width: 32, height: 18 };

export function isFlat(pixels: ArrayLike<number>): boolean {
	for (let channel = 0; channel < 3; channel++) {
		let low = 255, high = 0;
		for (let i = channel; i < pixels.length; i += 4) {
			low = Math.min(low, pixels[i]);
			high = Math.max(high, pixels[i]);
		}
		if (high - low > FLAT) return false;
	}
	return true;
}

function looksFlat(drawn: HTMLCanvasElement): boolean {
	const small = document.createElement("canvas");
	small.width = LOOK.width;
	small.height = LOOK.height;
	const context = small.getContext("2d");
	if (!context) return false;
	context.imageSmoothingQuality = "high";
	context.drawImage(drawn, 0, 0, LOOK.width, LOOK.height);
	return isFlat(context.getImageData(0, 0, LOOK.width, LOOK.height).data);
}

function pictureOf(track: InputVideoTrack, frame: VideoSample): Picture {
	let flat = false;
	try {
		const url = renderThumbnailDataUrl({
			width: track.displayWidth, height: track.displayHeight,
			draw: ({ context, width, height }) => {
				drawFrame(context, hdrTransfer(frame.colorSpace?.transfer), (drawn) => frame.draw(drawn, 0, 0, width, height));
				flat = looksFlat(context.canvas);
			},
		});
		return { url, flat };
	} catch {
		return { url: null, flat: false };
	}
}

/** The times to look at after a flat first frame, in the order they are tried. */
async function* laterTimes(track: InputVideoTrack): AsyncGenerator<number, void, unknown> {
	const start = await track.getFirstTimestamp();
	const length = await track.computeDuration() - start;
	for (const seconds of SOON) if (seconds < length) yield start + seconds;
	const packets = new EncodedPacketSink(track);
	let last = start + SOON[SOON.length - 1];
	for (const seconds of [LATER_SECONDS, ...LATER_SHARES.map((share) => share * length)].sort((a, b) => a - b)) {
		const packet = seconds < length ? await packets.getKeyPacket(start + seconds, { metadataOnly: true }) : null;
		if (!packet || packet.timestamp <= last) continue;
		last = packet.timestamp;
		yield packet.timestamp;
	}
}

export function videoPicture(track: InputVideoTrack, signal?: AbortSignal): Promise<string | null> {
	return withSoftwareRetry(track, signal, async (decoded) => {
		const first = await withFirstVideoFrame(decoded, signal, (frame) => pictureOf(track, frame));
		if (!first.flat) return first.url;
		try {
			for await (const time of laterTimes(decoded)) {
				signal?.throwIfAborted();
				const later = await withFirstSample(new VideoSampleSink(decoded).samples(time), signal, (frame) => frame && pictureOf(track, frame));
				if (later?.url && !later.flat) return later.url;
			}
		} catch {
			// The first frame is still a picture of the video.
			signal?.throwIfAborted();
		}
		return first.url;
	});
}
