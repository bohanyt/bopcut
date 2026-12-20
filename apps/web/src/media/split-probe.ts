// What split-recording reads of a file in the browser, without decoding a frame (#1621). mediabunny reads the
// container's index, so a codec the browser cannot decode (SpeedHQ, ProRes) still gives its format and length;
// the start timecode and the creation time QuickTime keeps are read from the same index (quicktime-times, #1622).
import { readQuickTimeTimes } from "./quicktime-times";
import type { SplitProbe } from "./split-recording";
import { mayCarryAlpha, withVideoInput } from "./video-probe";

/** How many packets the frame rate is measured over: read from the index, not decoded. */
const FPS_PACKETS = 120;

/** `file`'s format, length and times for split-recording; `readable: false` when it has no video or its index does not read. */
export async function probeFileForSplit(file: File, signal?: AbortSignal): Promise<SplitProbe> {
	const lastModified = Number.isFinite(file.lastModified) && file.lastModified > 0 ? file.lastModified : null;
	const unreadable: SplitProbe = { name: file.name, readable: false, lastModified };
	try {
		return await withVideoInput(file, signal, async (input) => {
			const track = await input.getPrimaryVideoTrack();
			if (!track) return unreadable;
			const [duration, stats, alpha, playable, sound, tags, times] = await Promise.all([
				// The picture's own length: sound that runs on past it would move the next part's start.
				track.computeDuration(),
				track.computePacketStats(FPS_PACKETS),
				mayCarryAlpha(track),
				track.canDecode().catch(() => false),
				input.getPrimaryAudioTrack(),
				// A date tag is a bonus: a file without one still joins by its other times.
				input.getMetadataTags().catch(() => null),
				// Not QuickTime or MP4, or an index that does not read: no timecode, and the other times still count.
				readQuickTimeTimes(file, signal).catch(() => {
					signal?.throwIfAborted();
					return null;
				}),
			]);
			// No packets yet (a recording still being written): nothing to join by.
			if (!(duration > 0) || !(stats.averagePacketRate > 0)) return unreadable;
			const created = tags?.date?.getTime();
			return {
				name: file.name, readable: true, lastModified,
				codec: String(track.codec ?? track.internalCodecId ?? "").trim() || null,
				width: track.displayWidth, height: track.displayHeight, fps: stats.averagePacketRate, alpha, playable, duration,
				audio: sound ? { channels: sound.numberOfChannels, sampleRate: sound.sampleRate } : null,
				timecode: times?.timecode ?? null,
				// The movie header's time is when the recording was made; a date tag can be any date the file was given.
				createdAt: times?.createdAt ?? (created !== undefined && Number.isFinite(created) && created > 0 ? created : null),
			};
		});
	} catch {
		signal?.throwIfAborted();
		return unreadable;
	}
}
