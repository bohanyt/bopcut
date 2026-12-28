// The movement of a hand-held camera, taken out of a video: the first pass of Stabilize (vid.stab's vidstabdetect,
// agent/stabilize.ts) measures it, and held-path.ts makes the curve of its shake from that. Nothing else measures.
import { promises as fs } from "node:fs";
import path from "node:path";
import { heldSeconds, heldText } from "@/rendering/held";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { heldOfSteps, readMotions, stepsOf } from "./held-path";
import { hasVidstab, stabilizeFilters } from "./stabilize";
import { hasOneSource, mediaName, type ToolSource, toolFailure, toolSourceFile } from "./tool-source";
import { probeVideo } from "./video-probe";

/** The longest part of a video that is measured, the shortest that says something, and what is taken when nothing is asked, in seconds. */
export const MOST_HELD_SECONDS = 20, LEAST_HELD_SECONDS = 1, USUAL_HELD_SECONDS = 6;

export type HeldInput = ToolSource & { /** Where in the video the movement starts, in seconds (default 0). */ start?: number; /** How much of it is taken (6 s when left out, at most 20). */ seconds?: number };
export type MeasuredHeld = { curve: string; source: string; start: number; seconds: number; loops: number; frames: number; /** The largest turn to a side and up or down, in degrees. */ most: { turn: number; up: number; roll: number } };

/** A camera that never shakes further than this (degrees), nor nears by more than this, was in nobody's hands. */
const STANDS = { turn: 0.05, near: 0.002 };
const kept = new Map<string, MeasuredHeld>();
const round = (value: number) => Math.round(value * 1000) / 1000;

/** Measures how the camera of a video moves and gives the curve of its shake. The same part of the same file is measured once. */
export async function measureHeld(input: HeldInput, filesRoot: string, signal: AbortSignal, {
	runner = runHeavyTool, ffmpeg = toolsFromEnv().ffmpeg, ffprobe = fileProbeCommand(ffmpeg[0]),
}: { runner?: Runner; ffmpeg?: string[]; ffprobe?: string[] } = {}): Promise<MeasuredHeld> {
	if (!hasOneSource(input)) throw new Error("held.video: a video file under the agent files folder, or a project's media.");
	const start = input.start ?? 0, asked = input.seconds ?? USUAL_HELD_SECONDS;
	if (!(Number.isFinite(start) && start >= 0)) throw new Error("held.start: the second of the video its movement starts at, 0 or more.");
	if (!(Number.isFinite(asked) && asked >= LEAST_HELD_SECONDS)) throw new Error(`held.seconds: how much of the video is taken, ${LEAST_HELD_SECONDS} to ${MOST_HELD_SECONDS}.`);
	const found = await toolSourceFile(input, filesRoot), stat = await fs.stat(found.file);
	// A person picks one of the project's videos by its ID: what is said of it has its name.
	const source = { ...found, label: (input.media !== undefined && await mediaName(input.projectId!, input.media)) || found.label };
	const key = [source.file, stat.size, stat.mtimeMs, start, asked].join("|"), known = kept.get(key);
	if (known) return known;
	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const video = await probeVideo(ffprobe, source.file, source.audioTrack, runner, active, filesRoot);
		if (!video) throw new Error(`No video in ${source.label}.`);
		if (video.still) throw new Error(`${source.label} is a picture: a picture does not move. Give a video, or one of the movements calm, walk, run, jolt.`);
		const span = Math.min(asked, MOST_HELD_SECONDS, (video.seconds ?? Infinity) - start);
		if (!(span >= LEAST_HELD_SECONDS)) throw new Error(`${source.label} has less than ${LEAST_HELD_SECONDS} s after ${start} s: give an earlier start, or a longer video.`);
		if (!(await hasVidstab(ffmpeg, runner, active, filesRoot))) throw new Error("This FFmpeg has no vid.stab, which measures how a camera moves. Take one of the movements calm, walk, run, jolt, or set BOPENCUT_FFMPEG to a build with libvidstab.");
		const motions = path.join(scratch, "motions.trf"), { detect } = stabilizeFilters({ strength: "strong", crop: true, motions });
		const run = (filter: string) => runner(ffmpeg[0], [...ffmpeg.slice(1), "-nostdin", "-hide_banner", "-loglevel", "error", "-ss", String(start), "-t", String(round(span)), "-i", source.file,
			"-map", "0:v:0", "-an", "-sn", "-dn", "-vf", filter, "-f", "null", "-"], active, filesRoot);
		try {
			// As text: a newer vid.stab writes numbers a file reader cannot follow unless told, an older one knows only text and not the option.
			await run(`${detect}:fileformat=ascii`).catch((error) => { if (error instanceof Cancelled || active.aborted) throw error; return run(detect!); });
		} catch (error) {
			if (error instanceof Cancelled || active.aborted) throw error;
			throw toolFailure(ffmpeg[0], error, "ffmpeg run that measures how the camera moves", "BOPENCUT_FFMPEG");
		}
		const frames = readMotions(await fs.readFile(motions, "latin1"));
		if (frames.length < 2 || frames.length / video.fps < LEAST_HELD_SECONDS / 2) throw new Error(`${source.label} has too few pictures there to measure (${frames.length}): give an earlier start, or a longer video.`);
		// In the first picture there is nothing to compare with.
		const followed = frames.filter((fields) => fields.length >= 3).length / (frames.length - 1);
		if (followed < 0.5) throw new Error(`There is too little to follow in ${source.label}: it is dark, blurred, or shows something plain. Take a brighter part with more in it, or one of the movements calm, walk, run, jolt.`);
		// A phone's video may be stored on its side: the middle of the picture is where the fields say it is (stepsOf).
		const curve = heldOfSteps(stepsOf(frames), { fps: video.fps > 0 ? video.fps : frames.length / span, width: video.width, height: video.height });
		const most = (part: number) => { let far = 0; for (let i = part; i < curve.values.length; i += 4) far = Math.max(far, Math.abs(curve.values[i])); return far / 100; };
		const nearest = most(3) / 100;
		if (Math.max(most(0), most(1), most(2)) < STANDS.turn && nearest < STANDS.near) throw new Error(`The camera of ${source.label} does not shake from ${round(start)} s to ${round(start + span)} s, so there is no movement to take. Take a part that was filmed by hand, or one of the movements calm, walk, run, jolt.`);
		const measured: MeasuredHeld = { curve: heldText({ ...curve, from: { name: path.basename(source.label), at: round(start) } }), source: source.label, start: round(start), seconds: round(span), loops: round(heldSeconds(curve)), frames: frames.length, most: { turn: most(0), up: most(1), roll: most(2) } };
		if (kept.size >= 16) kept.clear();
		kept.set(key, measured);
		return measured;
	});
}

/** The movement of a video named in a `held` field: a file under the agent files folder, else one of the project's media by name or ID. */
export async function heldOfVideo({ video, start, seconds }: { video: string; start?: number; seconds?: number }, { filesRoot, projectId, signal }: { filesRoot: string; projectId?: string; signal: AbortSignal },
	tools?: Parameters<typeof measureHeld>[3]): Promise<MeasuredHeld> {
	const range = { ...(start !== undefined && { start }), ...(seconds !== undefined && { seconds }) };
	const file = await toolSourceFile({ file: video }, filesRoot).then(() => true, () => false);
	if (file || !projectId) return measureHeld({ file: video, ...range }, filesRoot, signal, tools);
	return measureHeld({ projectId, media: video, ...range }, filesRoot, signal, tools).catch((error: unknown) => {
		if (error instanceof Cancelled || signal.aborted) throw error;
		const said = error instanceof Error ? error.message : String(error);
		// Not one of the media either: say both places it was looked for.
		throw /no stored media named|No such project/.test(said) ? new Error(`held.video: no file at ${video} under the agent files folder, and the project has no media of that name.`) : error;
	});
}
