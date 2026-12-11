import type { EditorCore } from "@/core";
import { withoutEditLog } from "@/agent/bridge-core";
import type { TScene } from "@/timeline/types";

/**
 * Shows scenes the stored project already has (other tabs' changes, or the stored timeline read
 * again). They are not this tab's edit: no save of this tab's for them, and no entry in the edit log.
 */
export function showStoredScenes({ editor, scenes }: { editor: EditorCore; scenes: TScene[] }): void {
	editor.save.applyStored(() => withoutEditLog(() => editor.scenes.setScenes({ scenes })));
}
