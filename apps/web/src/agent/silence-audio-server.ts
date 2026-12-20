// The pauses in a media file's sound, read with ffmpeg's silencedetect (server only). silence-plan refines
// the stored words' edges with them and keeps voice out of its cuts (#1159).
import { execFile } from "node:child_process";
import { ffmpegAudioMap } from "@/media/audio-track";
import { toolsFromEnv } from "@/retrieval/server";
import { parseSilences, type Silence } from "@/transcription/hosted-words";
import { inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";

/** Quieter than -40 dB (as for recorded takes) for at least 0.05 s: short pauses keep voice out of cuts; the 0.18 s ones also move word edges. */
export const PAUSE_FILTER = "silencedetect=noise=-40dB:d=0.05";

/**
 * The pauses in silencedetect's log. One that lasts to the end of the sound has a start and no end, and
 * past the end of the sound (a video that runs on after its audio, at ffmpeg's last `time=`) nothing is
 * heard either.
 */
export function pausesFromLog(log: string): Silence[] {
	const pauses = parseSilences(log);
	const marks = [...log.matchAll(/silence_(start|end): (-?[\d.]+)/g)];
	const last = marks.at(-1);
	if (last?.[1] === "start") pauses.push([Math.max(0, Number(last[2])), Infinity]);
	const time = [...log.matchAll(/\btime=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/g)].at(-1);
	if (time && pauses.at(-1)?.[1] !== Infinity) pauses.push([Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]), Infinity]);
	return pauses;
}

/** The pauses of one audio track of the file (`track`, 0-based among its audio tracks). */
export type ReadPauses = (file: string, signal: AbortSignal, track?: number) => Promise<Silence[]>;

/** Reads the track's sound once, decoding nothing else; nothing is written. */
export function ffmpegPauses(env: Record<string, string | undefined> = process.env): ReadPauses {
	const { ffmpeg } = toolsFromEnv(env);
	return async (file, signal, track = 0) => {
		const { error, log } = await withJobSlot(signal, () => new Promise<{ error: Error | null; log: string }>((resolve) => {
			inBackground(execFile(ffmpeg[0], [...ffmpeg.slice(1), "-hide_banner", "-nostats", "-loglevel", "info", "-i", file, ...ffmpegAudioMap(track),
				"-af", PAUSE_FILTER, "-f", "null", "-"],
			{ windowsHide: true, signal, maxBuffer: 64 * 1024 * 1024 }, (error, _stdout, stderr) => resolve({ error, log: String(stderr) })));
		}));
		if (error) {
			signal.throwIfAborted();
			const code = (error as NodeJS.ErrnoException).code;
			throw new Error(code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : `ffmpeg failed: ${log.trim().split(/\r?\n/).slice(-2).join(" ")}`);
		}
		return pausesFromLog(log);
	};
}
