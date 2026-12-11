// Splits from the editor's keys and buttons. A split needs the playhead inside a clip, at least a frame from
// either edge; when nothing is cut (on an edge, at the end of the timeline, or off every clip) the person is told
// so instead of the key doing nothing.
import { toast } from "sonner";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { shortcutOf } from "@/actions/shortcut-label";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";

type SplitArgs = Parameters<EditorCore["timeline"]["splitElements"]>[0];

/** Splits like `editor.timeline.splitElements` and returns its right parts; says why when nothing was cut. */
export function splitWithFeedback(editor: EditorCore, args: SplitArgs): ElementRef[] {
	const before = editor.scenes.getActiveScene().tracks;
	const right = args.elements.length ? editor.timeline.splitElements(args) : [];
	if (editor.scenes.getActiveScene().tracks !== before) return right;
	// Locked clips already have their own message.
	const allLocked = args.elements.length > 0 && lockedRefs(before, args.elements).length === args.elements.length;
	if (!allLocked) toast.info(getBrowserTranslator()("timeline.splitNothing"), { id: "split-nothing" });
	return right;
}

/**
 * The keys that split only the selected clips (in bopcut's style W, Q, Shift+Q, E), with none selected: says so instead of doing
 * nothing, with the key that splits the clips under the playhead as the person set it (none when it has no key).
 */
export function splitNeedsSelection(): void {
	const t = getBrowserTranslator();
	const key = shortcutOf({ keybindings: useKeybindingsStore.getState().keybindings, action: "split" });
	toast.info(key ? t("timeline.splitSelectFirstKey", { key }) : t("timeline.splitSelectFirst"), { id: "split-nothing" });
}
