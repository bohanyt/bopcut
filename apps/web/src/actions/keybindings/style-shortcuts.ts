import { getDefaultShortcuts, type TActionWithOptionalArgs } from "@/actions";
import type { ShortcutKey } from "@/actions/keybinding";
import type { EditorStyle } from "@/editor/editor-style";

type StyleKeys = ReadonlyArray<readonly [TActionWithOptionalArgs, readonly ShortcutKey[]]>;

/**
 * Each editor style's keys, as that app has them for the same tool. An action listed here gets these
 * keys instead of bopcut's; a key bopcut gives another action goes to the listed one. Every other action
 * keeps bopcut's keys. Keys the browser keeps for itself (Ctrl+T, Ctrl+W, Ctrl+N, Ctrl+Tab) and keys
 * bopcut cannot read yet (such as ' and ;) are left out.
 */
export const STYLE_SHORTCUTS: Record<EditorStyle, StyleKeys> = {
	bopcut: [],
	premiere: [
		// Add Edit, and Add Edit to All Tracks.
		["split-selected", ["ctrl+k"]],
		["split", ["ctrl+shift+k"]],
		// Trim Previous Edit to Playhead, its ripple version on Q, and Trim Next Edit to Playhead.
		["split-left", ["alt+q"]],
		["split-left-close", ["q"]],
		["split-right", ["ctrl+alt+w"]],
		["toggle-snapping", ["s"]],
		["toggle-bookmark", ["m"]],
		// Clear In and Out.
		["clear-range-marks", ["ctrl+shift+x"]],
		["paste-attributes", ["ctrl+alt+v"]],
		["deselect-all", ["ctrl+shift+a"]],
		// Enable: a clip switched off is not shown or heard.
		["toggle-elements-visibility-selected", ["shift+e"]],
	],
	"after-effects": [
		["split-selected", ["ctrl+shift+d"]],
		// Trim In Point and Trim Out Point to Current Time.
		["split-left", ["alt+["]],
		["split-right", ["alt+]"]],
		["create-compound", ["ctrl+shift+c"]],
		["deselect-all", ["ctrl+shift+a"]],
	],
	filmora: [
		["split-selected", ["ctrl+b"]],
		// Trim Start and Trim End to Playhead.
		["split-left", ["alt+["]],
		["split-right", ["alt+]"]],
		["toggle-bookmark", ["m"]],
	],
	capcut: [
		["split-selected", ["ctrl+b"]],
		// Delete left and Delete right.
		["split-left", ["q"]],
		["split-right", ["w"]],
		["toggle-bookmark", ["m"]],
	],
};

/** The default shortcuts in an editor style: bopcut's, with the style's keys for the tools it lists. */
export function styleDefaultShortcuts(style: EditorStyle): Map<ShortcutKey, TActionWithOptionalArgs> {
	const shortcuts = getDefaultShortcuts();
	const styleKeys = STYLE_SHORTCUTS[style];
	const listed = new Set(styleKeys.map(([action]) => action));
	for (const [key, action] of shortcuts) if (listed.has(action)) shortcuts.delete(key);
	for (const [action, keys] of styleKeys) for (const key of keys) shortcuts.set(key, action);
	return shortcuts;
}
