import { getDefaultShortcuts, type TActionWithOptionalArgs } from "@/actions";
import type { ShortcutKey } from "@/actions/keybinding";
import type { EditorStyle } from "@/editor/editor-style";

type StyleKeys = ReadonlyArray<readonly [TActionWithOptionalArgs, readonly ShortcutKey[]]>;

/**
 * Each editor style's keys, as that app has them for the same tool. An action listed here gets these
 * keys instead of bopcut's; a key bopcut gives another action goes to the listed one. Every other action
 * keeps bopcut's keys, even where the app gives that key another tool. Left out: keys the browser keeps
 * for itself (Ctrl+T, Ctrl+W, Ctrl+N, Ctrl+Tab), Ctrl+Shift+A (Premiere and After Effects' Deselect
 * All, Chrome's tab search), and keys bopcut cannot read yet (such as ;).
 */
export const STYLE_SHORTCUTS: Record<EditorStyle, StyleKeys> = {
	bopcut: [],
	premiere: [
		// Add Edit, and Add Edit to All Tracks.
		["split-selected", ["ctrl+k"]],
		["split", ["ctrl+shift+k"]],
		// Trim Previous and Next Edit to Playhead, as Adobe's dynamic trimming page gives them on Windows
		// (Alt+W opens Premiere's Window menu there), and their ripple versions on Q and W.
		["split-left", ["alt+q"]],
		["split-right", ["ctrl+alt+w"]],
		["ripple-trim-left", ["q"]],
		["ripple-trim-right", ["w"]],
		// Ripple Delete, from the Edit menu and the Timeline panel.
		["ripple-delete-selected", ["shift+delete", "alt+backspace"]],
		["toggle-snapping", ["s"]],
		// Rolling Edit, Slip and Slide. U showed bopcut's keyframe lanes: they move to Shift+U.
		["roll-tool", ["n"]],
		["slip-tool", ["y"]],
		["slide-tool", ["u"]],
		["toggle-keyframe-lanes", ["shift+u"]],
		["toggle-bookmark", ["m"]],
		// Clear In and Out, and Extract: the marked range out of every track, closing the gap.
		["clear-range-marks", ["ctrl+shift+x"]],
		["cut-marked-range", ["'"]],
		["paste-attributes", ["ctrl+alt+v"]],
		// Apply Default Transitions. T is its Type tool.
		["add-transition", ["shift+d"]],
		// Enable: a clip switched off is not shown or heard.
		["toggle-elements-visibility-selected", ["shift+e"]],
	],
	"after-effects": [
		["split-selected", ["ctrl+shift+d"]],
		// Trim In Point and Trim Out Point to Current Time.
		["split-left", ["alt+["]],
		["split-right", ["alt+]"]],
		["create-compound", ["ctrl+shift+c"]],
	],
	resolve: [
		// Razor. Split Clip is Ctrl+\, a key bopcut cannot read yet: split keeps S.
		["split-selected", ["ctrl+b"]],
		// Trim Start and Trim End, and Trim > Ripple > Start and End to Playhead.
		["split-left", ["shift+["]],
		["split-right", ["shift+]"]],
		["ripple-trim-left", ["ctrl+shift+["]],
		["ripple-trim-right", ["ctrl+shift+]"]],
		// On Windows Backspace leaves the gap and Delete closes it. Shift+Delete and Shift+Backspace stay on
		// bopcut's marked range (or the selection), which is what they do there too.
		["delete-selected", ["backspace"]],
		["ripple-delete-selected", ["delete"]],
		// Selection Mode. A was bopcut's deselect: Resolve has it on Ctrl+Shift+A, Chrome's tab search.
		["pointer-tool", ["a"]],
		["deselect-all", ["alt+a"]],
		// Trim Edit Mode: dragging a clip there slips it.
		["slip-tool", ["t"]],
		// Select Clips Forward and Backward, on this track and on all tracks. Redo stays on Ctrl+Shift+Z.
		["select-right-on-selected-tracks", ["y"]],
		["select-left-on-selected-tracks", ["ctrl+y"]],
		["select-right-of-playhead", ["alt+y"]],
		["select-left-of-playhead", ["ctrl+alt+y"]],
		// Next and Previous Marker.
		["next-marker", ["shift+down"]],
		["previous-marker", ["shift+up"]],
		["paste-attributes", ["alt+v"]],
		// Add Video Only Transition: Add Transition is Ctrl+T, which the browser keeps.
		["add-transition", ["alt+t"]],
		// Enable Clip.
		["toggle-elements-visibility-selected", ["d"]],
		// Freeze Frame. Recording a voice gives way.
		["freeze-frame", ["shift+r"]],
		["record-voice-over", ["alt+r"]],
	],
	filmora: [
		["split-selected", ["ctrl+b"]],
		// Trim Start and Trim End to Playhead.
		["split-left", ["alt+["]],
		["split-right", ["alt+]"]],
		["toggle-bookmark", ["m"]],
	],
	capcut: [
		// Split, and Split all: S is no tool of its timeline.
		["split-selected", ["ctrl+b"]],
		["split", ["ctrl+shift+b"]],
		// Delete left and Delete right.
		["split-left", ["q"]],
		["split-right", ["w"]],
		// Select mode. Deselect moves off it.
		["pointer-tool", ["a"]],
		["deselect-all", ["alt+a"]],
		// Deactivate clip.
		["toggle-elements-visibility-selected", ["v"]],
		// Main track magnet.
		["toggle-ripple-editing", ["p"]],
		["toggle-source-audio", ["ctrl+shift+s"]],
		["timeline-zoom-in", ["ctrl+=", "="]],
		["timeline-zoom-out", ["ctrl+-", "-"]],
		["toggle-keyframe-lanes", ["alt+k", "u"]],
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
