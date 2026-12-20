// Reads the print of a stored recording's sound with ffmpeg, piece by piece, so an hour of it is never held.
// The prints of the last few files are kept in memory; nothing is written.
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { ffmpegAudioMap } from "@/media/audio-track";
import { toolsFromEnv } from "@/retrieval/server";
import { inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";
import { PRINT_SAMPLE_RATE, type SoundPrint, soundPrinter } from "./sound-print";

/** Only the first four hours of a file are read. */
export const MAX_PRINT_SECONDS = 4 * 60 * 60;
const CACHE_SIZE = 16;

/** Reads one audio track of the file (`track`, 0-based among its audio tracks). */
export type ReadPrint = (file: string, signal: AbortSignal, track?: number) => Promise<SoundPrint>;

export function ffmpegPrint(env: Record<string, string | undefined> = process.env): ReadPrint {
	const { ffmpeg } = toolsFromEnv(env);
	return (file, signal, track = 0) => withJobSlot(signal, () => new Promise((resolve, reject) => {
		const printer = soundPrinter();
		// Sound that starts after the picture, or has gaps, keeps its place in the file's time.
		const child = inBackground(spawn(ffmpeg[0], [...ffmpeg.slice(1), "-hide_banner", "-nostats", "-loglevel", "error", "-i", file, ...ffmpegAudioMap(track),
			"-t", String(MAX_PRINT_SECONDS), "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", String(PRINT_SAMPLE_RATE), "-f", "s16le", "pipe:1"],
		{ windowsHide: true, signal, stdio: ["ignore", "pipe", "pipe"] }));
		let odd = Buffer.alloc(0);
		let log = "";
		child.stdout.on("data", (piece: Buffer) => {
			const bytes = odd.length ? Buffer.concat([odd, piece]) : piece;
			const whole = bytes.length - (bytes.length % 2);
			odd = Buffer.from(bytes.subarray(whole));
			// A copy, so the samples start on a 2-byte boundary.
			printer.push(new Int16Array(Uint8Array.from(bytes.subarray(0, whole)).buffer));
		});
		child.stderr.on("data", (piece: Buffer) => { log = (log + String(piece)).slice(-4000); });
		child.on("error", (error: NodeJS.ErrnoException) =>
			reject(signal.aborted ? signal.reason : new Error(error.code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : error.message)));
		child.on("close", (code) => {
			if (signal.aborted) reject(signal.reason);
			// A file without this track has no sound: its empty print matches nothing.
			else if (code !== 0 && /matches no streams/.test(log)) resolve(soundPrinter().finish());
			else if (code !== 0) reject(new Error(`ffmpeg could not read the sound: ${log.trim().split(/\r?\n/).slice(-2).join(" ")}`));
			else resolve(printer.finish());
		});
	}));
}

const cache = new Map<string, SoundPrint>();

/** The print of one file version (path, size and change time), read once while it is among the last few. */
export async function soundPrintOf(file: string, track: number, read: ReadPrint, signal: AbortSignal): Promise<SoundPrint> {
	const info = await stat(file);
	const key = `${file}\0${track}\0${info.size}\0${info.mtimeMs}`;
	const print = cache.get(key) ?? await read(file, signal, track);
	cache.delete(key);
	cache.set(key, print);
	while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
	return print;
}
