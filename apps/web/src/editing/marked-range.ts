// Cutting the range between the In and Out marks out of a scene: every track loses what plays in it,
// everything after it moves up, and notes and transitions follow (pure; the same cut as the agent's
// `cut` op).
import type { FrameRate } from "opencut-wasm";
import type { TScene } from "@/timeline";
import { lockedElementIds } from "@/timeline/lock";
import { cutRange, cutRangeBookmarks } from "@/timeline/range-cut";
import { followClipLinks } from "@/timeline/caption-link";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

export type MarkedRangeCut =
	| { scene: TScene; start: MediaTime; end: MediaTime; removed: number; trimmed: number }
	| { error: "compound" | "short" | "locked" | "empty"; name?: string };

/**
 * Cuts [inTime, outTime) out of `scene`, on whole frames: the start rounds up and the end down, so
 * what stays on either side is never cut into. A locked clip may move up with the timeline but is never
 * cut away or trimmed; a compound clip's own scene is not cut (cut the compound clip on its timeline).
 */
export function cutMarkedRange({ scene, inTime, outTime, fps, newId, takenAgentIds }: {
	scene: TScene;
	inTime: MediaTime;
	outTime: MediaTime;
	fps: FrameRate;
	newId: () => string;
	/** AgentIds of the other scenes (compound contents): a piece's new agentId is none of them. */
	takenAgentIds?: Iterable<string>;
}): MarkedRangeCut {
	if (scene.kind === "compound") return { error: "compound" };
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const from = Math.min(inTime, outTime);
	const to = Math.max(inTime, outTime);
	const start = Math.round(Math.ceil(from / frame - 1e-9) * frame) as MediaTime;
	const end = Math.round(Math.floor(to / frame + 1e-9) * frame) as MediaTime;
	if (end <= start) return { error: "short" };
	const out = cutRange({ tracks: scene.tracks, start, end, newId, takenAgentIds });
	const locked = lockedElementIds(scene.tracks);
	const hit = [...out.removed, ...out.trimmed].find(({ id }) => locked.has(id));
	if (hit) return { error: "locked", name: hit.name };
	const bookmarks = cutRangeBookmarks(scene.bookmarks, start, end, Math.round(frame) as MediaTime);
	const notesMoved = bookmarks.some((bookmark, index) => bookmark.time !== scene.bookmarks[index].time);
	if (!out.removed.length && !out.trimmed.length && !out.shifted.length && !notesMoved) return { error: "empty" };
	return {
		// A transition goes with the clip it leads into: cut away with it, or cut to its end.
		scene: { ...scene, tracks: followClipLinks({ before: scene.tracks, after: out.tracks, space: scene.space === "3d" }), bookmarks },
		start,
		end,
		removed: out.removed.length,
		trimmed: out.trimmed.length,
	};
}
