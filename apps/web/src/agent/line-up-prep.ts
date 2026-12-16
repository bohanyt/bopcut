// Before a draft with `line-up` or `multicam` ops runs, the server compares the sound of the recordings each one names
// (multicam/line-up-server): the op then moves the clips (draft-ops/line-up), or fails alone with the reason.
// Clips the same draft adds count too, so one draft can add recordings and line them up.
import { isRecordingClip } from "@/multicam/line-up-clips";
import type { LinedRecording } from "@/multicam/line-up-answer";
import type { TScene } from "@/timeline";
import type { DraftOp } from "./draft";
import type { AgentElement } from "./elements";
import { recordingElements } from "./multicam-media";
import { resolveMatch } from "./scene-graph";

/** The media ids an op's clips play, of those on the timeline and those this draft adds (`added`: by agentId). */
export function lineUpMediaIds({ match, scenes, rootSceneId, added }: { match: unknown; scenes: TScene[]; rootSceneId: string; added: ReadonlyMap<string, string> }): string[] {
	if (!Array.isArray(match)) return [];
	return [...new Set(match.flatMap((each) => {
		const found = resolveMatch(scenes, rootSceneId, each);
		if ("hit" in found) return isRecordingClip(found.hit.element) ? [found.hit.element.mediaId] : [];
		return added.get(String((each as { agentId?: unknown } | null)?.agentId)) ?? [];
	}))];
}

/** The media of each element the draft's `add` ops put in, by agentId. */
function addedMedia(ops: readonly DraftOp[], mediaIdOf: (element: AgentElement) => string | undefined): Map<string, string> {
	return new Map(ops.flatMap((op) => {
		const element = op.op === "add" ? op.element : undefined;
		const mediaId = element && mediaIdOf(element);
		return element?.agent_id && mediaId ? [[element.agent_id, mediaId] as const] : [];
	}));
}

/** What the server found about the recordings of each `line-up` and `multicam` op, or why it could not compare them. `mediaIdOf`: the media an op's element loaded. */
export async function lineUpsForDraft({ ops, compare, mediaIdOf, hasSound, ...where }: {
	ops: readonly DraftOp[]; scenes: TScene[]; rootSceneId: string; mediaIdOf: (element: AgentElement) => string | undefined;
	hasSound: (mediaId: string) => boolean; compare: (mediaIds: string[]) => Promise<LinedRecording[]>;
}): Promise<Map<DraftOp, LinedRecording[] | string>> {
	const answers = new Map<DraftOp, LinedRecording[] | string>();
	const added = addedMedia(ops, mediaIdOf);
	for (const op of ops) {
		if (op.op !== "line-up" && (op.op !== "multicam" || op.lineUp === false)) continue;
		const own = op.op === "multicam" && op.media !== undefined;
		const ids = (own ? [...new Set(recordingElements(op).flatMap((element) => mediaIdOf(element) ?? []))] : lineUpMediaIds({ match: op.match, added, ...where })).filter(hasSound);
		// Fewer than two to compare: the op says why.
		answers.set(op, ids.length < 2 ? [] : await compare(ids).catch((error: unknown) => `the sound could not be compared: ${error instanceof Error ? error.message : String(error)}`));
	}
	return answers;
}
