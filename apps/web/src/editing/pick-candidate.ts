// The Candidates tab's Pick: the candidate's file into Media (once), then its clip at the goal's time, or
// in the place of the goal's earlier pick. One Undo step.
import type { EditorCore } from "@/core";
import { loadAgentAsset } from "@/agent/asset-loading";
import type { Command } from "@/commands/base-command";
import { BatchCommand } from "@/commands/batch-command";
import { DeleteElementsCommand, InsertElementCommand, SwapCandidateCommand } from "@/commands/timeline";
import { resolveTrackPlacement } from "@/timeline/placement";
import { getTrackTypeForElementType } from "@/timeline/placement/compatibility";
import type { Candidate, CandidateGoal } from "@/candidates/candidates";
import { candidateClip, findSlot, namedTrack } from "@/candidates/place";

/** Why a pick placed nothing; the tab says it in the person's language. */
export class PickError extends Error {
	constructor(readonly reason: "compound" | "locked" | "range" | "placement") {
		super(reason);
	}
}

/** Picks a candidate: answers whether it took the place of the goal's earlier clip. */
export async function pickCandidate({ editor, goal, candidate, load = loadAgentAsset }: {
	editor: EditorCore; goal: CandidateGoal; candidate: Candidate; load?: typeof loadAgentAsset;
}): Promise<{ swapped: boolean }> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) throw new PickError("placement");
	// Goal times are on the Mix's own timeline, not inside a compound clip.
	if (editor.scenes.getCompoundPath().length > 1) throw new PickError("compound");
	const session = { projectId, signal: editor.project.getSessionSignal() };
	const media = await load({ session, asset: { path: candidate.path, type: candidate.type, name: candidate.title } });
	session.signal.throwIfAborted();
	const clip = candidateClip({ goal, candidate, media });
	if (!clip) throw new PickError("range");
	const tracks = editor.scenes.getActiveScene().tracks;
	const slot = findSlot(tracks, goal.goalId);
	if (slot?.element.locked) throw new PickError("locked");
	const sameKind = slot && ["video", "image", "audio"].includes(slot.element.type) && (slot.element.type === "audio") === (clip.type === "audio");
	let command: Command;
	if (slot && sameKind) command = new SwapCandidateCommand({ trackId: slot.trackId, elementId: slot.element.id, element: clip });
	else {
		const named = namedTrack(tracks, goal.target.track);
		const trackType = getTrackTypeForElementType({ elementType: clip.type });
		const free = named && resolveTrackPlacement({ tracks, trackType, timeSpans: [{ startTime: clip.startTime, duration: clip.duration }], strategy: { type: "explicit", trackId: named.id } });
		const insert = new InsertElementCommand({ element: clip, placement: free ? { mode: "explicit", trackId: named.id } : { mode: "auto" } });
		command = slot ? new BatchCommand([new DeleteElementsCommand({ elements: [{ trackId: slot.trackId, elementId: slot.element.id }] }), insert]) : insert;
	}
	editor.command.execute({ command });
	const placed = findSlot(editor.scenes.getActiveScene().tracks, goal.goalId)?.element;
	if (!placed || !("mediaId" in placed) || placed.mediaId !== media.id) throw new PickError("placement");
	editor.playback.seek({ time: placed.startTime });
	return { swapped: !!slot };
}
