// The `freeze` draft op: a video clip holds the frame at a moment for a while, as the editor's Freeze
// frame does. The bridge reads the frame and imports it before the timeline changes (pure).
import type { FrameRate } from "opencut-wasm";
import { getSourceTimeAtClipTime } from "@/retime";
import type { VideoElement } from "@/timeline";
import { DEFAULT_FREEZE_SECONDS } from "@/timeline/freeze-frame";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { AgentElement } from "./elements";
import type { AgentMatch } from "./scene-graph";

export type FreezeOp = {
	op: "freeze"; match: AgentMatch;
	/** Root timeline seconds, inside the clip (put on the nearest frame). */
	at: number;
	/** How long the frame holds (seconds, default 2, at most 60). */
	duration?: number;
};

/** The longest hold a draft asks for (seconds). */
export const MAX_FREEZE_SECONDS = 60;

type Still = AgentElement & { sourceSeconds?: number };
const stills = new WeakMap<object, Still>();

/**
 * The op's still: the same object on every call, so the image the bridge imported for it can be found
 * again, with the moment of the file it shows (`sourceSeconds`, set once read).
 */
export function freezeStill(op: FreezeOp): Still {
	let still = stills.get(op);
	if (!still) {
		still = { name: "Freeze frame", start: 0, duration: 1 };
		stills.set(op, still);
	}
	return still;
}

/**
 * Where the clip freezes: `at` on the nearest frame (timeline ticks), the hold on whole frames, and the
 * moment of the file shown there (seconds, after trims and speed changes). Throws when `at` is not
 * inside the clip or the hold is out of range.
 */
export function freezePoint({ op, clip, fps }: { op: FreezeOp; clip: VideoElement; fps: FrameRate }): { at: MediaTime; duration: MediaTime; sourceSeconds: number } {
	if (typeof op.at !== "number" || !Number.isFinite(op.at) || op.at < 0) throw new Error("freeze needs at (root timeline seconds)");
	const seconds = op.duration ?? DEFAULT_FREEZE_SECONDS;
	if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_FREEZE_SECONDS) {
		throw new Error(`freeze: duration is seconds, more than 0 and at most ${MAX_FREEZE_SECONDS}`);
	}
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const at = Math.round(Math.round((op.at * TICKS_PER_SECOND) / frame) * frame) as MediaTime;
	if (at < clip.startTime || at >= clip.startTime + clip.duration) throw new Error("freeze: at is not inside the clip");
	const duration = Math.round(Math.max(1, Math.round((seconds * TICKS_PER_SECOND) / frame)) * frame) as MediaTime;
	const sourceSeconds = (clip.trimStart + getSourceTimeAtClipTime({ clipTime: at - clip.startTime, trimStart: clip.trimStart, retime: clip.retime })) / TICKS_PER_SECOND;
	return { at, duration, sourceSeconds };
}
