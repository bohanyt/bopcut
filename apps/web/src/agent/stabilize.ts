// Steadying shaky footage: FFmpeg writes a video's range steadier into AGENT_FILES_ROOT/stabilized/<name>.mp4, with its
// sound, so second 0 of the file is the range's start. Where the FFmpeg build has vid.stab, it runs in two passes: the
// first measures how the camera moves (vidstabdetect, into a small file), the second smooths that path and moves each
// frame back onto it (vidstabtransform). Otherwise FFmpeg's own deshake does it in one pass, less smoothly. Moving the
// frames shows their edges, so by default the picture is zoomed in just enough to hide them.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { exists, hasOneSource, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { probeVideo, SQUARE_VIDEO } from "./video-probe";
import { agentFilesFolder, relativeOut } from "./voice";

export const stabilizedName = /^[\w-]{1,64}$/;
/** The longest range one run steadies: every frame is read twice and written again. */
export const MAX_STABILIZE_SECONDS = 60 * 60;
export const STABILIZE_STRENGTHS = ["light", "medium", "strong"] as const;
export type StabilizeStrength = (typeof STABILIZE_STRENGTHS)[number];
export const isStabilizeStrength = (value: unknown): value is StabilizeStrength => STABILIZE_STRENGTHS.includes(value as StabilizeStrength);

/**
 * How much shake each strength looks for and how many frames on each side the camera's path is smoothed over (vid.stab),
 * or how far deshake looks (pixels, at most 64).
 */
const STRENGTHS: Record<StabilizeStrength, { shakiness: number; smoothing: number; reach: number }> = {
	light: { shakiness: 4, smoothing: 10, reach: 16 },
	medium: { shakiness: 7, smoothing: 20, reach: 32 },
	strong: { shakiness: 10, smoothing: 40, reach: 64 },
};

export type StabilizeInput = ToolSource & {
	/** Names the file: stabilized/<name>.mp4. */
	name: string;
	/** Source seconds of the range (default: the whole file). */
	start?: number;
	end?: number;
	/** Default medium. */
	strength?: StabilizeStrength;
	/** false keeps the whole picture, and the edges that move into it are filled; default true: zoom in to hide them. */
	crop?: boolean;
	replace: boolean;
};

/** A file path as the value of an FFmpeg filter option: escaped for the option, then again for the filter graph. */
export function filterPath(file: string): string {
	const option = file.replaceAll("\\", "/").replace(/[\\':]/g, "\\$&");
	return option.replace(/[\\'[\],;]/g, "\\$&");
}

/** The filters of each pass: vid.stab's two (measure, then move), or deshake's one. */
export function stabilizeFilters({ strength, crop, motions }: { strength: StabilizeStrength; crop: boolean; /** vid.stab's file of motions; null: deshake. */ motions: string | null }) {
	const { shakiness, smoothing, reach } = STRENGTHS[strength];
	if (motions !== null) {
		const file = filterPath(motions);
		return {
			detect: `${SQUARE_VIDEO},vidstabdetect=shakiness=${shakiness}:accuracy=15:result=${file}`,
			// optzoom 1: the least zoom that hides the edges all through; crop keep: else they show the frame before.
			transform: `${SQUARE_VIDEO},vidstabtransform=input=${file}:smoothing=${smoothing}:optzoom=${crop ? 1 : 0}:crop=keep:interpol=bicubic,unsharp=5:5:0.6:3:3:0.3`,
		};
	}
	// deshake moves a frame by up to `reach` pixels: cut that much off each side and scale back up.
	const cropped = crop ? `,crop=iw-${2 * reach}:ih-${2 * reach},scale=trunc((iw+${2 * reach})/2)*2:trunc((ih+${2 * reach})/2)*2` : "";
	return { detect: null, transform: `${SQUARE_VIDEO},deshake=rx=${reach}:ry=${reach}:edge=${crop ? "blank" : "mirror"}${cropped}` };
}

/** Whether each FFmpeg (by its command) has vid.stab: asked once. */
const vidstabOf = new Map<string, Promise<boolean>>();

export async function hasVidstab(ffmpeg: string[], runner: Runner, signal: AbortSignal, filesRoot: string): Promise<boolean> {
	const key = ffmpeg.join("\n");
	let known = vidstabOf.get(key);
	if (!known) {
		known = runner(ffmpeg[0], [...ffmpeg.slice(1), "-hide_banner", "-filters"], signal, filesRoot)
			.then(({ stdout }) => /\bvidstabdetect\b/.test(stdout) && /\bvidstabtransform\b/.test(stdout), () => false);
		vidstabOf.set(key, known);
		// A cancelled run says nothing of the build: ask again next time.
		known.then(() => { if (signal.aborted) vidstabOf.delete(key); });
	}
	return known;
}

/** Writes a video's range steadier, with its sound. A failed or cancelled run leaves an earlier file of the same name as it was. */
export async function stabilizeCommand(input: StabilizeInput, filesRoot: string, signal: AbortSignal, {
	runner = runHeavyTool, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]), vidstab,
}: { runner?: Runner; ffmpeg?: string[]; ffprobe?: string[]; /** Whether to use vid.stab (default: when the build has it). */ vidstab?: boolean } = {}) {
	if (!stabilizedName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	if (input.strength !== undefined && !isStabilizeStrength(input.strength)) throw new Error("Pass --strength light, medium or strong.");
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	const tooLong = `Stabilize at most ${MAX_STABILIZE_SECONDS / 60} minutes at a time: split the clip, or pass --start and --end.`;
	if (input.end !== undefined && input.end - start > MAX_STABILIZE_SECONDS) throw new Error(tooLong);
	const strength = input.strength ?? "medium";
	const crop = input.crop !== false;

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "stabilized");
	const target = path.join(folder, `${input.name}.mp4`);
	if (!input.replace && await exists(target)) throw new Error(`stabilized/${input.name}.mp4 already exists. Pass --replace to make it again, or choose another --name.`);

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const run = async (args: string[], what: string) => {
			try {
				await runner(ffmpeg[0], [...ffmpeg.slice(1), "-nostdin", "-hide_banner", "-loglevel", "error", ...args], active, filesRoot);
			} catch (error) {
				if (error instanceof Cancelled || active.aborted) throw error;
				throw toolFailure(ffmpeg[0], error, what, "BOPENCUT_FFMPEG");
			}
		};
		const original = await probeVideo(ffprobe, source.file, source.audioTrack, runner, active, filesRoot);
		if (!original) throw new Error(`No video in ${source.label}.`);
		if (original.still) throw new Error(`${source.label} is a picture: a picture does not shake.`);
		const end = Math.min(input.end ?? Infinity, original.seconds ?? Infinity);
		if (!Number.isFinite(end)) throw new Error(`The length of ${source.label} is not known: pass --start and --end.`);
		const span = end - start;
		if (!(span > 0)) throw new Error(`${source.label} has nothing after ${start} s.`);
		if (span > MAX_STABILIZE_SECONDS) throw new Error(tooLong);

		const twoPass = vidstab ?? await hasVidstab(ffmpeg, runner, active, filesRoot);
		const filters = stabilizeFilters({ strength, crop, motions: twoPass ? path.join(scratch, "motions.trf") : null });
		// The same range for both passes: -t before the input, so only the range goes into the filters.
		const range = ["-ss", String(start), "-t", String(round(span)), "-i", source.file];
		if (filters.detect) {
			await run([...range, "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", filters.detect, "-f", "null", "-"], "ffmpeg run that measures the shake");
		}
		const out = path.join(scratch, "stabilized.mp4");
		await run([...range, "-map", "0:v:0", ...(original.sound ? ["-map", `0:a:${source.audioTrack}`, "-c:a", "aac", "-b:a", "256k"] : ["-an"]), "-sn", "-dn",
			"-vf", filters.transform, "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y", out],
		"ffmpeg run that steadies the picture");
		// Into the files root only now, so a failed or cancelled run leaves the earlier file in place.
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			await fs.copyFile(out, staged);
			await renameWithRetry(staged, target, active);
		} finally {
			await fs.rm(staged, { force: true });
		}
		const stabilized = relativeOut(base, target);
		return {
			stabilized, source: source.label, start: round(start), end: round(end), duration: round(span), strength, crop,
			method: twoPass ? "vidstab" as const : "deshake" as const, sound: original.sound,
			asset: { path: stabilized, type: "video" as const, name: `${input.name} stabilized` },
		};
	});
}

const round = (value: number) => Math.round(value * 1000) / 1000;
