import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ffmpegScan } from "@/agent/clean-takes-server";
import { ffmpegMusic } from "@/agent/music-beats-server";
import { ffmpegPauses } from "@/agent/silence-audio-server";
import { ffmpegSpeechEncoder } from "@/transcription/hosted-words-server";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { audioTrackKey, audioTrackOf, chosenAudioTrack, ffmpegAudioMap } from "./audio-track";

test("the first audio track is heard unless another one is chosen", () => {
	expect([undefined, null, {}, { audioTrack: 0 }, { audioTrack: -1 }, { audioTrack: 1.5 }, { audioTrack: "2" }].map(audioTrackOf))
		.toEqual([0, 0, 0, 0, 0, 0, 0]);
	expect(audioTrackOf({ audioTrack: 2 })).toBe(2);
	expect(ffmpegAudioMap(2)).toEqual(["-map", "0:a:2"]);
	expect(ffmpegAudioMap(0, 3)).toEqual(["-map", "3:a:0"]);
});

test("each chosen track keeps its own decoded audio and waveform, and the first is read as before", async () => {
	expect([audioTrackKey("m", 0), audioTrackKey("m", 2)]).toEqual(["m", "m#audio2"]);
	expect(buildWaveformSourceKey({ kind: "media", id: "m" })).toBe("media:m");
	expect(buildWaveformSourceKey({ kind: "media", id: "m", track: 1 })).toBe("media:m#audio1");
	const read: string[] = [];
	const input = {
		getPrimaryAudioTrack: async () => (read.push("primary"), "first"),
		getAudioTracks: async () => (read.push("all"), ["first", "second"]),
	};
	expect(await Promise.all([0, 1, 2].map((track) => chosenAudioTrack(input, track)))).toEqual(["first", "second", null]);
	expect(read).toEqual(["primary", "all", "all"]);
});

const ffmpeg = Bun.which("ffmpeg");
test.skipIf(!ffmpeg)("pauses, loudness scans, speech and music read only the chosen track of a recording", async () => {
	const folder = await fs.mkdtemp(path.join(tmpdir(), "audio-tracks-"));
	const file = path.join(folder, "recording.mkv");
	try {
		// Track 0: a stereo mix that is silent; track 1: a mono microphone with a tone from 1 to 2 s.
		const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y",
			"-f", "lavfi", "-i", "anullsrc=r=16000:cl=stereo", "-f", "lavfi", "-i", "sine=f=440:r=16000:d=3,volume='between(t,1,2)':eval=frame",
			"-map", "0:a", "-map", "1:a", "-t", "3", "-c:a", "pcm_s16le", file]);
		expect(made.exitCode).toBe(0);
		const input = new Input({ source: new BufferSource(await fs.readFile(file)), formats: ALL_FORMATS });
		try {
			// The editor counts tracks as FFmpeg does: track 0 is the stereo mix, track 1 the mono microphone.
			expect(await input.getAudioTracks()).toHaveLength(2);
			expect((await chosenAudioTrack(input, 0))?.numberOfChannels).toBe(2);
			expect((await chosenAudioTrack(input, 1))?.numberOfChannels).toBe(1);
			expect(await chosenAudioTrack(input, 2)).toBeNull();
		} finally {
			input.dispose();
		}
		const signal = new AbortController().signal;
		const pauses = ffmpegPauses();
		expect((await pauses(file, signal))[0]).toEqual([0, 3]);
		const voiced = await pauses(file, signal, 1);
		expect(voiced[0][1]).toBeCloseTo(1, 1);
		expect(voiced[1][0]).toBeCloseTo(2, 1);
		const scan = await ffmpegScan(file, { loudness: true, track: 1 }, signal);
		expect(scan.pauses[0][1]).toBeCloseTo(1, 1);
		expect((await ffmpegScan(file, { loudness: false }, signal)).pauses).toEqual([[0, 3]]);
		const speech = ffmpegSpeechEncoder();
		expect((await speech(file, signal, 1)).silences.length).toBe(2);
		const music = ffmpegMusic();
		const loudest = (samples: Float32Array) => samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);
		expect(loudest(await music(file, signal))).toBe(0);
		expect(loudest(await music(file, signal, 1))).toBeGreaterThan(0.1);
		await expect(pauses(file, signal, 2)).rejects.toThrow("ffmpeg failed");
	} finally {
		await fs.rm(folder, { recursive: true, force: true });
	}
});
