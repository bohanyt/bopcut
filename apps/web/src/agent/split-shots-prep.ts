// Before a draft with `split-shots` ops runs, the editor (or the server, with ffmpeg) reads each clip's
// frames and finds where it changes shot: the op then splits it there (draft-ops/split-shots), or fails
// alone with the reason.
import type { FrameRate } from "opencut-wasm";
import { clipFrames, sceneCutsOfClip, SCENE_SENSITIVITY, SCENE_SHORTEST, type SceneSignal } from "@/timeline/scene-cuts";
import { sameRetime } from "@/retime/ramp";
import type { VideoElement } from "@/timeline/types";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

/** The cuts found (timeline times), and the clip as it was when its frames were read. */
export type ShotPlan = {
	cuts: MediaTime[];
	/** Cuts found before `skip` took some out. */
	found: number;
	read: Pick<VideoElement, "mediaId" | "startTime" | "duration" | "trimStart" | "retime">;
};
/** Reads what the detector needs of the clip's media at these source times (seconds). */
export type ShotReader = (times: number[]) => Promise<SceneSignal>;

const inRange = (value: unknown, { min, max }: { min: number; max: number }): value is number =>
	typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

/** Whether the clip is now as it was when its frames were read, so the cuts are still where the shots change. */
export function sameAsRead(clip: VideoElement, read: ShotPlan["read"]): boolean {
	return clip.mediaId === read.mediaId && clip.startTime === read.startTime && clip.duration === read.duration
		&& clip.trimStart === read.trimStart && sameRetime(clip.retime, read.retime);
}

/**
 * Where `clip` (a root video clip) changes shot, with the op's settings, or why that cannot be found, as a
 * message. `skip` takes out each cut within a frame of one of its root-timeline seconds.
 */
export async function shotsForDraft({ op, clip, fps, read }: {
	op: { sensitivity?: unknown; shortest?: unknown; skip?: unknown };
	clip: VideoElement;
	fps: FrameRate;
	/** Null: the clip's media is not there to read. */
	read: ShotReader | null;
}): Promise<ShotPlan | string> {
	const sensitivity = op.sensitivity ?? SCENE_SENSITIVITY.default;
	const shortest = op.shortest ?? SCENE_SHORTEST.default;
	if (!inRange(sensitivity, SCENE_SENSITIVITY)) return `sensitivity must be a number from ${SCENE_SENSITIVITY.min} to ${SCENE_SENSITIVITY.max}`;
	if (!inRange(shortest, SCENE_SHORTEST)) return `shortest must be seconds from ${SCENE_SHORTEST.min} to ${SCENE_SHORTEST.max}`;
	const skip = op.skip ?? [];
	if (!Array.isArray(skip) || !skip.every((at) => typeof at === "number" && Number.isFinite(at))) return "skip must be a list of root timeline seconds";
	if (!read) return "the clip's media is not loaded";
	const frames = clipFrames(clip, fps);
	try {
		const signal = await read(frames.times);
		const found = sceneCutsOfClip({ signal, frames, fps, sensitivity, shortest });
		const near = frames.frameTicks / TICKS_PER_SECOND;
		const cuts = found.filter((at) => !skip.some((second: number) => Math.abs(at / TICKS_PER_SECOND - second) < near));
		return {
			cuts, found: found.length,
			read: { mediaId: clip.mediaId, startTime: clip.startTime, duration: clip.duration, trimStart: clip.trimStart, ...(clip.retime && { retime: clip.retime }) },
		};
	} catch (error) {
		return `the clip's frames could not be read: ${error instanceof Error ? error.message : String(error)}`;
	}
}
