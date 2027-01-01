// Reads the pictures of a filmstrip: from the recording's scrub proxy when it is ready (every frame of it can be read by
// itself), else from the recording, where a key frame of the stretch is taken when it has one: only that frame is decoded.
import { EncodedPacketSink, VideoSampleSink } from "mediabunny";
import { useProxyStore } from "@/services/proxies/client";
import { proxySpan } from "@/services/proxies/mapping";
import { acquireKeyFrames } from "@/services/video-cache/key-frames";
import { type Filmstrips, HAIR, roundMoment, type Stretch, type StripPicture } from "./filmstrip";
import { drawFrame } from "./hdr-picture";
import { hdrTransfer } from "./hdr-tone";
import { type MediaFile, MediaReadError } from "./media-file";
import { getDecodableVideoTrack, withSoftwareRetry, withVideoInput } from "./video-probe";

/** Sharp in the tallest row on a dense screen. */
const PICTURE_HEIGHT = 64;
const MOST_PICTURE_WIDTH = 192;
/** Seconds of video decoded at most to reach a moment that no key frame is near. */
const LONGEST_RUN = 12;

type KeyPackets = {
	getKeyPacket(time: number, options: { metadataOnly: true }): Promise<{ timestamp: number } | null>;
};

/** The moment to read for a stretch: a key frame's when the stretch has one. Null when it would take too long to get to. */
export async function momentToRead(packets: KeyPackets, stretch: Stretch): Promise<number | null> {
	const round = roundMoment(stretch);
	const before = await packets.getKeyPacket(round, { metadataOnly: true });
	if (before && before.timestamp >= stretch.from) return before.timestamp;
	const last = await packets.getKeyPacket(stretch.to - HAIR, { metadataOnly: true });
	if (last && last.timestamp >= stretch.from) return last.timestamp;
	return before && round - before.timestamp <= LONGEST_RUN ? round : null;
}

function smallPicture({ width, height }: { width: number; height: number }, draw: (context: OffscreenCanvasRenderingContext2D, width: number, height: number) => void): ImageBitmap {
	const canvas = new OffscreenCanvas(Math.max(1, Math.min(MOST_PICTURE_WIDTH, Math.round(PICTURE_HEIGHT * width / height))), PICTURE_HEIGHT);
	const context = canvas.getContext("2d");
	if (!context) throw new Error("No canvas for a small picture");
	context.imageSmoothingQuality = "medium";
	draw(context, canvas.width, canvas.height);
	return canvas.transferToImageBitmap();
}

/** Puts the pictures of `stretches` in `strips`, one by one. Each gets one, or a null picture where there is none to read. */
export async function readFilmstrip({ media: { id, file }, stretches, strips, signal }: {
	media: { id: string; file: MediaFile };
	stretches: Stretch[];
	strips: Filmstrips;
	signal: AbortSignal;
}): Promise<void> {
	const add = (picture: StripPicture) => strips.add(file, picture);
	const wanted = () => stretches.filter((stretch) => !strips.find(file, stretch));
	await readFromProxy({ id, file, stretches: wanted(), add, signal });
	const left = wanted();
	if (left.length) await readFromRecording({ file, stretches: left, add, signal });
}

type Read = { file: MediaFile; stretches: Stretch[]; add: (picture: StripPicture) => void; signal: AbortSignal };

async function readFromProxy({ id, file, stretches, add, signal }: Read & { id: string }): Promise<void> {
	const proxy = useProxyStore.getState().ready.get(id);
	if (!stretches.length || proxy?.file !== file) return;
	// In software: the frames are small, and a device's few hardware decoders are the preview's.
	const { frames, release } = acquireKeyFrames(new URL(`/api/proxies?key=${proxy.info.key}`, location.origin).href, { software: true });
	try {
		for (const stretch of stretches) {
			signal.throwIfAborted();
			const moment = roundMoment(stretch);
			const span = proxySpan(proxy.info, moment);
			const frame = span && await frames.frameAt(span.time);
			// The rest is read from the recording.
			if (!span || !frame) return;
			try {
				const image = smallPicture({ width: proxy.info.width, height: proxy.info.height }, (context, width, height) => context.drawImage(frame, 0, 0, width, height));
				add({ from: span.from, to: Math.max(span.to, moment + 2 * HAIR), image });
			} finally {
				frame.close();
			}
		}
	} finally {
		release();
	}
}

async function readFromRecording({ file, stretches, add, signal }: Read): Promise<void> {
	const left = new Set(stretches);
	const done = (stretch: Stretch, picture: StripPicture) => {
		left.delete(stretch);
		add(picture);
	};
	try {
		await withVideoInput(file, signal, async (input) => {
			const track = await getDecodableVideoTrack(input);
			const packets = new EncodedPacketSink(track);
			const reads: { stretch: Stretch; moment: number }[] = [];
			for (const stretch of stretches) {
				signal.throwIfAborted();
				const moment = await momentToRead(packets, stretch);
				if (moment === null) done(stretch, { ...stretch, image: null });
				else reads.push({ stretch, moment });
			}
			reads.sort((a, b) => a.moment - b.moment);
			// A second try in software goes on with what the first left.
			await withSoftwareRetry(track, signal, async (decoded) => {
				const samples = new VideoSampleSink(decoded).samplesAtTimestamps(reads.map(({ moment }) => moment));
				try {
					for await (const sample of samples) {
						try {
							signal.throwIfAborted();
							const { stretch, moment } = reads[0];
							const image = sample && smallPicture({ width: sample.displayWidth, height: sample.displayHeight }, (context, width, height) =>
								drawFrame(context, hdrTransfer(sample.colorSpace?.transfer), (drawn) => sample.draw(drawn, 0, 0, width, height)));
							reads.shift();
							done(stretch, sample ? { from: sample.timestamp, to: Math.max(sample.timestamp + sample.duration, moment + 2 * HAIR), image } : { ...stretch, image: null });
						} finally {
							sample?.close();
						}
					}
				} finally {
					// A loop whose next frame failed (the file was let go while it was read) does not end the reading by
					// itself: what the decoder still gives would stay open.
					await samples.return();
				}
			});
		});
	} catch (error) {
		signal.throwIfAborted();
		// The server may answer again later; a video that cannot be decoded stays so.
		if (error instanceof MediaReadError) throw error;
		for (const stretch of left) add({ ...stretch, image: null });
	}
}
