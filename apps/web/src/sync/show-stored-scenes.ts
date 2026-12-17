import type { EditorCore } from "@/core";
import { withoutEditLog } from "@/agent/bridge-core";
import { scenesUpToDate } from "@/timeline/property-follow";
import type { TScene } from "@/timeline/types";

/**
 * Shows scenes the stored project already has (other tabs' changes, or the stored timeline read
 * again). They are not this tab's edit: no save of this tab's for them, and no entry in the edit log.
 * What follows a property of another clip goes along with it, also where only one of the two came in.
 */
export function showStoredScenes({ editor, scenes }: { editor: EditorCore; scenes: TScene[] }): void {
	editor.save.applyStored(() => withoutEditLog(() => editor.scenes.setScenes({ scenes: scenesUpToDate(scenes) })));
}
