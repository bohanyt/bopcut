import { ALL_FORMATS, AudioSampleSink, Input } from "mediabunny";
import { PeakAccumulator, type StreamPeaksReply } from "./stream-peaks";
import { chosenAudioTrack } from "@/media/audio-track";
import { MediaReadError, mediaSource, type MediaFileHandle } from "@/media/media-file";

/**
 * Decodes a file's sound packet by packet and answers its peaks (`StreamPeaksReply`): one packet is in
 * memory at a time, where a whole-file decode holds every sample (about 660 MB for 30 minutes of
 * 48 kHz stereo). "none" when the file has no sound this browser can decode.
 */
self.onmessage = async ({ data }: MessageEvent<{ file: MediaFileHandle; track?: number }>) => {
	const input = new Input({ source: mediaSource(data.file), formats: ALL_FORMATS });
	const reply = (message: StreamPeaksReply, transfer: Transferable[] = []) => self.postMessage(message, { transfer });
	try {
		const track = await chosenAudioTrack(input, data.track ?? 0);
		if (!track || !(await track.canDecode())) {
			reply({ type: "none" });
			return;
		}
		const peaks = new PeakAccumulator();
		// The decoded rate, which can differ from the container's (HE-AAC doubles it).
		let sampleRate = 0;
		let planes: Float32Array<ArrayBuffer>[] = [];
		for await (const sample of new AudioSampleSink(track).samples()) {
			try {
				sampleRate ||= sample.sampleRate;
				if (sample.sampleRate !== sampleRate) throw new Error("The sample rate changed while decoding");
				const frames = sample.numberOfFrames;
				if (planes.length !== sample.numberOfChannels || planes[0].length !== frames) {
					planes = Array.from({ length: sample.numberOfChannels }, () => new Float32Array(frames));
				}
				for (const [planeIndex, plane] of planes.entries()) sample.copyTo(plane, { planeIndex, format: "f32-planar" });
				peaks.add(planes, frames, Math.round(sample.timestamp * sampleRate));
			} finally {
				sample.close();
			}
		}
		if (!sampleRate) {
			reply({ type: "none" });
			return;
		}
		const result = peaks.result(sampleRate);
		reply({ type: "done", ...result }, [result.amplitudes.buffer]);
	} catch (error) {
		reply({
			type: "error",
			message: error instanceof Error ? error.message : String(error),
			unreadable: error instanceof MediaReadError,
		});
	} finally {
		input.dispose();
	}
};
