import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { followClipLinks } from "@/timeline/caption-link";
import { agentIdsOf } from "@/timeline/range-cut";
import { generateUUID } from "@/utils/id";
import { applyTightenPauses, type PausePlan } from "./tighten-pauses";

/** Makes a plan's cuts on the open timeline as one Undo step, the takes' captions with them; false when there is nothing to cut. */
export function applyPausePlan(editor: EditorCore, plan: PausePlan): boolean {
	if (!plan.cuts.length) return false;
	const { tracks: before, space } = editor.scenes.getActiveScene();
	const cut = applyTightenPauses(before, plan, generateUUID, agentIdsOf(editor.scenes.getScenes().map((scene) => scene.tracks)));
	const after = followClipLinks({ before, after: cut, space: space === "3d" });
	editor.command.named("history.tightenPauses", () => editor.command.execute({ command: new TracksSnapshotCommand({ before, after, ripples: false }) }));
	return true;
}
