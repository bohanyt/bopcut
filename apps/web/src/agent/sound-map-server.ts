// Listens to a stored recording with ffmpeg for sound-map (server only). Nothing is written or sent anywhere.
import { spawn } from "node:child_process";
import { ffmpegAudioMap } from "@/media/audio-track";
import type { SourceWord } from "@/media/words";
import { toolsFromEnv } from "@/retrieval/server";
import { ffmpegShare, inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";
import { soundListener, type SoundSpan, SOUND_RATE, withLaughs } from "./sound-map";

export type ListenTo = (file: string, words: readonly SourceWord[], options: { from: number; to: number; track: number; signal: AbortSignal }) => Promise<{ spans: SoundSpan[]; music: boolean }>;

/** What is heard between two seconds of a file's audio track. */
export const listenTo: ListenTo = (file, words, { from, to, track, signal }) => {
	const { ffmpeg } = toolsFromEnv(process.env), listener = soundListener(words, from);
	return withJobSlot(signal, () => new Promise((resolve, reject) => {
		const child = inBackground(spawn(ffmpeg[0], [...ffmpeg.slice(1), "-hide_banner", "-nostats", "-loglevel", "error", ...ffmpegShare(), ...(from > 0 ? ["-ss", from.toFixed(3)] : []), "-i", file, ...(Number.isFinite(to) ? ["-t", (to - from).toFixed(3)] : []),
			...ffmpegAudioMap(track), "-vn", "-af", "highpass=f=120", "-ac", "1", "-ar", String(SOUND_RATE), "-f", "s16le", "-"], { windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"] }));
		let log = "";
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (text: string) => { log = (log + text).slice(-2000); });
		child.stdout.on("data", (bytes: Buffer) => listener.add(bytes));
		child.on("error", (error: NodeJS.ErrnoException) => reject(signal.aborted ? signal.reason : new Error(error.code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : error.message)));
		child.on("close", (code) => {
			if (signal.aborted) return reject(signal.reason);
			if (code !== 0) return reject(new Error(`ffmpeg failed: ${log.trim().split(/\r?\n/).slice(-2).join(" ")}`));
			const { spans, music } = listener.heard(), end = Number.isFinite(to) ? to : Number.POSITIVE_INFINITY;
			resolve({ spans: withLaughs(spans, words.filter((word) => word.end > from && word.start < end)), music });
		});
	}));
};
