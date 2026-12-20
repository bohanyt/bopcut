// Alt+Left and Alt+Right (with Shift, five frames): the selected clips move by whole frames, as a drag
// would move them, so grouped clips go along, a clip never goes before 0, and one in the way stops it.
import type { FrameRate } from "opencut-wasm";
import type { ElementRef, SceneTracks } from "@/timeline";
import { buildMoveGroup, type PlannedElementMove, resolveGroupMove } from "@/timeline/group-move";
import { lockedRefs } from "@/timeline/lock";
import { findTrackInSceneTracks } from "@/timeline/track-element-update";
import { mediaTime, roundFrameTime, TICKS_PER_SECOND } from "@/wasm";

export type NudgePlan =
	| { moves: PlannedElementMove[] }
	/** Locked clips among them: nothing moves. */
	| { locked: number }
	/** Another clip is in the way. */
	| { blocked: true }
	/** Nothing selected, or already as far as it goes. */
	| null;

export function planNudge({ tracks, selected, frames, fps }: {
	tracks: SceneTracks;
	selected: readonly ElementRef[];
	frames: number;
	fps: FrameRate;
}): NudgePlan {
	const [anchorRef] = selected;
	if (!anchorRef) return null;
	const group = buildMoveGroup({ anchorRef, selectedElements: [...selected], tracks });
	const anchor = findTrackInSceneTracks({ tracks, trackId: anchorRef.trackId })?.elements.find(({ id }) => id === anchorRef.elementId);
	if (!group || !anchor) return null;
	const locked = lockedRefs(tracks, group.members);
	if (locked.length > 0) return { locked: locked.length };
	const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const anchorStartTime = roundFrameTime({ time: mediaTime({ ticks: Math.round(anchor.startTime + frames * frameTicks) }), fps });
	const result = resolveGroupMove({ group, tracks, anchorStartTime, target: { kind: "existingTrack", anchorTargetTrackId: anchorRef.trackId } });
	if (!result) return { blocked: true };
	const startOf = (move: PlannedElementMove) =>
		findTrackInSceneTracks({ tracks, trackId: move.sourceTrackId })?.elements.find(({ id }) => id === move.elementId)?.startTime;
	return result.moves.some((move) => move.newStartTime !== startOf(move)) ? { moves: result.moves } : null;
}
