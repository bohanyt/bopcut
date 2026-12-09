// Where a picked candidate goes on the timeline: the clip it becomes, the goal's clip already there, and
// which candidate that clip is. Shared by the Candidates tab and its tests.
import type { MediaAsset } from "@/media/types";
import { buildElementFromMedia } from "@/timeline/element-utils";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { CandidateClip } from "@/commands/timeline/element/swap-candidate";
import { maxMediaTime, mediaTimeFromSeconds, mediaTimeToSeconds, subMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { type Candidate, type CandidateGoal, candidateSeconds, goalSlot } from "./candidates";

/** The media a candidate's file became in the project. */
export type CandidateMedia = { id: string; type: string; duration?: number };

const seconds = (value: number) => mediaTimeFromSeconds({ seconds: value });

/**
 * The clip a pick places at the goal's start: the candidate's range of its file (handles before and after it
 * stay trimmed off, for trimming longer), or an image for the goal's length. Null when the range is past the
 * file's end or the media is of another kind.
 */
export function candidateClip({ goal, candidate, media }: { goal: CandidateGoal; candidate: Candidate; media: CandidateMedia }): CandidateClip | null {
	const startTime = seconds(goal.target.start);
	const agentId = goalSlot(goal.goalId);
	if (media.type === "image") {
		const duration = seconds(candidateSeconds({ type: "image" }, goal.target) ?? 5);
		return { ...buildElementFromMedia({ mediaId: media.id, mediaType: "image", name: candidate.title, duration, startTime }), agentId } as CandidateClip;
	}
	if (media.type !== "video" && media.type !== "audio") return null;
	const file = media.duration ?? 0;
	const from = Math.min(candidate.start ?? 0, file);
	const play = Math.min(candidateSeconds(candidate, goal.target) ?? file - from, file - from);
	if (!(play > 0)) return null;
	const sourceDuration = seconds(file), trimStart = seconds(from), duration = seconds(play);
	const element = buildElementFromMedia({ mediaId: media.id, mediaType: media.type, name: candidate.title, duration: sourceDuration, startTime });
	return {
		...element, agentId, trimStart, duration, sourceDuration,
		trimEnd: maxMediaTime({ a: ZERO_MEDIA_TIME, b: subMediaTime({ a: subMediaTime({ a: sourceDuration, b: trimStart }), b: duration }) }),
	} as CandidateClip;
}

/** The clip with this agent id, and its track. */
export function findAgentElement(tracks: SceneTracks, agentId: string): { trackId: string; element: TimelineElement } | null {
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		const element = track.elements.find((each) => each.agentId === agentId);
		if (element) return { trackId: track.id, element };
	}
	return null;
}

/** The goal's picked clip on the timeline, if it is still there. */
export const findSlot = (tracks: SceneTracks, goalId: string) => findAgentElement(tracks, goalSlot(goalId));

/** Which of the goal's candidates its clip plays: the same file, from the same point. */
export function placedCandidate({ goal, tracks, media }: { goal: CandidateGoal; tracks: SceneTracks; media: Pick<MediaAsset, "id" | "importedFrom">[] }): string | null {
	const slot = findSlot(tracks, goal.goalId)?.element;
	if (!slot || !("mediaId" in slot)) return null;
	const file = media.find((each) => each.id === slot.mediaId)?.importedFrom?.name;
	if (!file) return null;
	const from = mediaTimeToSeconds({ time: slot.trimStart });
	const same = goal.candidates.filter((candidate) => candidate.path === file);
	return (same.find((candidate) => Math.abs((candidate.start ?? 0) - from) < 0.05) ?? (same.length === 1 ? same[0] : undefined))?.id ?? null;
}

/** The track a goal names, when the clip may go on it: one of its kind, with room at that time. */
export function namedTrack(tracks: SceneTracks, name: string | undefined): { id: string; type: string; elements: TimelineElement[] } | null {
	if (!name) return null;
	const wanted = name.trim().toLowerCase();
	return [...tracks.overlay, tracks.main, ...tracks.audio].find((track) => track.name.trim().toLowerCase() === wanted) ?? null;
}
