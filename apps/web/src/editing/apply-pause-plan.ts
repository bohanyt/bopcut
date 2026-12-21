import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { agentIdsOf } from "@/timeline/range-cut";
import { generateUUID } from "@/utils/id";
import { applyTightenPauses, type PausePlan } from "./tighten-pauses";

/** Makes a plan's cuts on the open timeline as one Undo step; false when there is nothing to cut. */
export function applyPausePlan(editor: EditorCore, plan: PausePlan): boolean {
	if (!plan.cuts.length) return false;
	const before = editor.scenes.getActiveScene().tracks;
	const after = applyTightenPauses(before, plan, generateUUID, agentIdsOf(editor.scenes.getScenes().map((scene) => scene.tracks)));
	editor.command.named("history.tightenPauses", () => editor.command.execute({ command: new TracksSnapshotCommand({ before, after, ripples: false }) }));
	return true;
}
