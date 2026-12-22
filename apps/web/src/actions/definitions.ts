import { en } from "@/i18n/en";
import type { ShortcutKey } from "@/actions/keybinding";
import type { TActionWithOptionalArgs } from "./types";

export type TActionCategory =
	| "playback"
	| "navigation"
	| "editing"
	| "selection"
	| "history"
	| "timeline"
	| "controls"
	| "assets";

export interface TActionBaseDefinition {
	description: string;
	category: TActionCategory;
	args?: Record<string, unknown>;
}

export interface TActionDefinition extends TActionBaseDefinition {
	defaultShortcuts?: readonly ShortcutKey[];
}

export const ACTIONS = {
	"record-voice-over": {
		description: en["shortcuts.action.record-voice-over"],
		category: "timeline",
	},
	"toggle-play": {
		description: en["shortcuts.action.toggle-play"],
		category: "playback",
	},
	"stop-playback": {
		description: en["shortcuts.action.stop-playback"],
		category: "playback",
	},
	"shuttle-forward": {
		description: en["shortcuts.action.shuttle-forward"],
		category: "playback",
	},
	"shuttle-backward": {
		description: en["shortcuts.action.shuttle-backward"],
		category: "playback",
	},
	"shuttle-stop": {
		description: en["shortcuts.action.shuttle-stop"],
		category: "playback",
	},
	"seek-forward": {
		description: en["shortcuts.action.seek-forward"],
		category: "playback",
		args: { seconds: "number" },
	},
	"seek-backward": {
		description: en["shortcuts.action.seek-backward"],
		category: "playback",
		args: { seconds: "number" },
	},
	"frame-step-forward": {
		description: en["shortcuts.action.frame-step-forward"],
		category: "navigation",
	},
	"frame-step-backward": {
		description: en["shortcuts.action.frame-step-backward"],
		category: "navigation",
	},
	"jump-forward": {
		description: en["shortcuts.action.jump-forward"],
		category: "navigation",
		args: { seconds: "number" },
	},
	"jump-backward": {
		description: en["shortcuts.action.jump-backward"],
		category: "navigation",
		args: { seconds: "number" },
	},
	"goto-start": {
		description: en["shortcuts.action.goto-start"],
		category: "navigation",
	},
	"goto-end": {
		description: en["shortcuts.action.goto-end"],
		category: "navigation",
	},
	"next-cut": {
		description: en["shortcuts.action.next-cut"],
		category: "navigation",
	},
	"previous-cut": {
		description: en["shortcuts.action.previous-cut"],
		category: "navigation",
	},
	"next-marker": {
		description: en["shortcuts.action.next-marker"],
		category: "navigation",
	},
	"previous-marker": {
		description: en["shortcuts.action.previous-marker"],
		category: "navigation",
	},
	split: {
		description: en["shortcuts.action.split"],
		category: "editing",
	},
	"split-selected": {
		description: en["shortcuts.action.split-selected"],
		category: "editing",
	},
	"split-left": {
		description: en["shortcuts.action.split-left"],
		category: "editing",
	},
	"split-left-close": {
		description: en["shortcuts.action.split-left-close"],
		category: "editing",
	},
	"mark-in": {
		description: en["shortcuts.action.mark-in"],
		category: "editing",
	},
	"mark-out": {
		description: en["shortcuts.action.mark-out"],
		category: "editing",
	},
	"clear-range-marks": {
		description: en["shortcuts.action.clear-range-marks"],
		category: "editing",
	},
	"cut-marked-range": {
		description: en["shortcuts.action.cut-marked-range"],
		category: "editing",
	},
	"split-right": {
		description: en["shortcuts.action.split-right"],
		category: "editing",
	},
	"ripple-trim-left": {
		description: en["shortcuts.action.ripple-trim-left"],
		category: "editing",
	},
	"ripple-trim-right": {
		description: en["shortcuts.action.ripple-trim-right"],
		category: "editing",
	},
	"freeze-frame": {
		description: en["shortcuts.action.freeze-frame"],
		category: "editing",
	},
	"make-cover": {
		description: en["shortcuts.action.make-cover"],
		category: "editing",
	},
	"add-transition": {
		description: en["shortcuts.action.add-transition"],
		category: "editing",
	},
	"slow-down-here": {
		description: en["shortcuts.action.slow-down-here"],
		category: "editing",
	},
	"close-gap": {
		description: en["shortcuts.action.close-gap"],
		category: "editing",
	},
	"delete-selected": {
		description: en["shortcuts.action.delete-selected"],
		category: "editing",
	},
	"ripple-delete-selected": {
		description: en["shortcuts.action.ripple-delete-selected"],
		category: "editing",
	},
	"copy-selected": {
		description: en["shortcuts.action.copy-selected"],
		category: "editing",
	},
	"cut-selected": {
		description: en["shortcuts.action.cut-selected"],
		category: "editing",
	},
	"paste-copied": {
		description: en["shortcuts.action.paste-copied"],
		category: "editing",
	},
	"paste-attributes": {
		description: en["shortcuts.action.paste-attributes"],
		category: "editing",
	},
	"nudge-right": {
		description: en["shortcuts.action.nudge-right"],
		category: "editing",
	},
	"nudge-left": {
		description: en["shortcuts.action.nudge-left"],
		category: "editing",
	},
	"nudge-right-more": {
		description: en["shortcuts.action.nudge-right-more"],
		category: "editing",
	},
	"nudge-left-more": {
		description: en["shortcuts.action.nudge-left-more"],
		category: "editing",
	},
	"toggle-snapping": {
		description: en["shortcuts.action.toggle-snapping"],
		category: "editing",
	},
	"toggle-keyframe-lanes": {
		description: en["shortcuts.action.toggle-keyframe-lanes"],
		category: "editing",
	},
	"roll-tool": {
		description: en["shortcuts.action.roll-tool"],
		category: "editing",
	},
	"slip-tool": {
		description: en["shortcuts.action.slip-tool"],
		category: "editing",
	},
	"slide-tool": {
		description: en["shortcuts.action.slide-tool"],
		category: "editing",
	},
	"pointer-tool": {
		description: en["shortcuts.action.pointer-tool"],
		category: "editing",
	},
	"scene3d-move": {
		description: en["shortcuts.action.scene3d-move"],
		category: "editing",
	},
	"scene3d-turn": {
		description: en["shortcuts.action.scene3d-turn"],
		category: "editing",
	},
	"scene3d-scale": {
		description: en["shortcuts.action.scene3d-scale"],
		category: "editing",
	},
	"scene3d-frame": {
		description: en["shortcuts.action.scene3d-frame"],
		category: "navigation",
	},
	"scene3d-free-view": {
		description: en["shortcuts.action.scene3d-free-view"],
		category: "navigation",
	},
	"toggle-ripple-editing": {
		description: en["shortcuts.action.toggle-ripple-editing"],
		category: "editing",
	},
	"toggle-source-audio": {
		description: en["shortcuts.action.toggle-source-audio"],
		category: "editing",
	},
	"select-all": {
		description: en["shortcuts.action.select-all"],
		category: "selection",
	},
	"select-right-of-playhead": {
		description: en["shortcuts.action.select-right-of-playhead"],
		category: "selection",
	},
	"select-left-of-playhead": {
		description: en["shortcuts.action.select-left-of-playhead"],
		category: "selection",
	},
	"select-right-on-selected-tracks": {
		description: en["shortcuts.action.select-right-on-selected-tracks"],
		category: "selection",
	},
	"select-left-on-selected-tracks": {
		description: en["shortcuts.action.select-left-on-selected-tracks"],
		category: "selection",
	},
	"cancel-interaction": {
		description: en["shortcuts.action.cancel-interaction"],
		category: "controls",
	},
	"deselect-all": {
		description: en["shortcuts.action.deselect-all"],
		category: "selection",
	},
	"duplicate-selected": {
		description: en["shortcuts.action.duplicate-selected"],
		category: "selection",
	},
	"toggle-elements-muted-selected": {
		description: en["shortcuts.action.toggle-elements-muted-selected"],
		category: "selection",
	},
	"toggle-elements-visibility-selected": {
		description: en["shortcuts.action.toggle-elements-visibility-selected"],
		category: "selection",
	},
	"create-compound": {
		description: en["shortcuts.action.create-compound"],
		category: "editing",
	},
	"put-in-3d-scene": {
		description: en["shortcuts.action.put-in-3d-scene"],
		category: "editing",
	},
	"break-apart-compound": {
		description: en["shortcuts.action.break-apart-compound"],
		category: "editing",
	},
	"group-selected": {
		description: en["shortcuts.action.group-selected"],
		category: "editing",
	},
	"ungroup-selected": {
		description: en["shortcuts.action.ungroup-selected"],
		category: "editing",
	},
	"attach-selected": {
		description: en["shortcuts.action.attach-selected"],
		category: "editing",
	},
	"detach-selected": {
		description: en["shortcuts.action.detach-selected"],
		category: "editing",
	},
	"exit-compound": {
		description: en["shortcuts.action.exit-compound"],
		category: "navigation",
	},
	"toggle-bookmark": {
		description: en["shortcuts.action.toggle-bookmark"],
		category: "timeline",
	},
	"timeline-zoom-in": {
		description: en["shortcuts.action.timeline-zoom-in"],
		category: "timeline",
	},
	"timeline-zoom-out": {
		description: en["shortcuts.action.timeline-zoom-out"],
		category: "timeline",
	},
	"timeline-zoom-fit": {
		description: en["shortcuts.action.timeline-zoom-fit"],
		category: "timeline",
	},
	undo: {
		description: en["shortcuts.action.undo"],
		category: "history",
	},
	redo: {
		description: en["shortcuts.action.redo"],
		category: "history",
	},
	"remove-media-asset": {
		description: en["shortcuts.action.remove-media-asset"],
		category: "assets",
		args: { projectId: "string", assetId: "string" },
	},
	"remove-media-assets": {
		description: en["shortcuts.action.remove-media-assets"],
		category: "assets",
		args: { projectId: "string", assetIds: "string[]" },
	},
} as const satisfies Record<string, TActionBaseDefinition>;

export type TAction = keyof typeof ACTIONS;

const ACTIONS_REQUIRING_ARGS = {
	"remove-media-asset": true,
	"remove-media-assets": true,
} satisfies Record<Exclude<TAction, TActionWithOptionalArgs>, true>;

export function isActionWithOptionalArgs(
	value: string,
): value is TActionWithOptionalArgs {
	return (
		Object.hasOwn(ACTIONS, value) &&
		!Object.hasOwn(ACTIONS_REQUIRING_ARGS, value)
	);
}

const ACTION_DEFAULT_SHORTCUTS = [
	["record-voice-over", ["shift+r"]],
	["toggle-play", ["space"]],
	// J/K/L shuttle as in other editors; the 1 s steps move to Shift.
	["shuttle-backward", ["j"]],
	["shuttle-stop", ["k"]],
	["shuttle-forward", ["l"]],
	["seek-forward", ["shift+l"]],
	["seek-backward", ["shift+j"]],
	["frame-step-forward", ["right"]],
	["frame-step-backward", ["left"]],
	["jump-forward", ["shift+right"]],
	["jump-backward", ["shift+left"]],
	["goto-start", ["home", "enter"]],
	["goto-end", ["end"]],
	// Cuts and markers, as Premiere Pro has them: Down and Up go to the next and the previous cut.
	["next-cut", ["down"]],
	["previous-cut", ["up"]],
	["next-marker", ["shift+m"]],
	["previous-marker", ["ctrl+shift+m"]],
	["split", ["s"]],
	["split-selected", ["w"]],
	["split-left", ["q"]],
	// Q, then the rest moves back to close the hole: tidying a take without ripple editing.
	["split-left-close", ["shift+q"]],
	["split-right", ["e"]],
	// In and Out marks, then cut the range out of every track, as in other editors.
	["mark-in", ["i"]],
	["mark-out", ["o"]],
	["clear-range-marks", ["alt+x"]],
	["cut-marked-range", ["shift+delete", "shift+backspace"]],
	["delete-selected", ["backspace", "delete"]],
	// The selected clips one frame (with Shift five) later or earlier.
	["nudge-right", ["alt+right"]],
	["nudge-left", ["alt+left"]],
	["nudge-right-more", ["alt+shift+right"]],
	["nudge-left-more", ["alt+shift+left"]],
	["copy-selected", ["ctrl+c"]],
	["cut-selected", ["ctrl+x"]],
	["paste-copied", ["ctrl+v"]],
	["paste-attributes", ["ctrl+shift+v"]],
	["toggle-snapping", ["n"]],
	["toggle-bookmark", ["m"]],
	["timeline-zoom-in", ["="]],
	["timeline-zoom-out", ["-"]],
	["timeline-zoom-fit", ["shift+z"]],
	// As in other editors that reveal a clip's keyframed properties with U.
	["toggle-keyframe-lanes", ["u"]],
	// Tools stay on until Escape, V or their own key again. N and U are taken here: their Shift keys stand in.
	["roll-tool", ["shift+n"]],
	["slip-tool", ["y"]],
	["slide-tool", ["shift+u"]],
	["pointer-tool", ["v"]],
	// In an open 3D scene only: what the handles in the preview do, and looking around.
	["scene3d-move", ["1"]],
	["scene3d-turn", ["2"]],
	["scene3d-scale", ["3"]],
	["scene3d-frame", ["f"]],
	["scene3d-free-view", ["shift+f"]],
	["select-all", ["ctrl+a"]],
	["select-right-of-playhead", ["]"]],
	["select-left-of-playhead", ["["]],
	["select-right-on-selected-tracks", ["shift+]"]],
	["select-left-on-selected-tracks", ["shift+["]],
	["cancel-interaction", ["escape"]],
	["deselect-all", ["a"]],
	["duplicate-selected", ["ctrl+d"]],
	["add-transition", ["t"]],
	["create-compound", ["alt+g"]],
	["break-apart-compound", ["alt+shift+g"]],
	// Clips that move together, as in other editors.
	["group-selected", ["ctrl+g"]],
	["ungroup-selected", ["ctrl+shift+g"]],
	["undo", ["ctrl+z"]],
	["redo", ["ctrl+shift+z", "ctrl+y"]],
] as const satisfies ReadonlyArray<
	readonly [TActionWithOptionalArgs, readonly ShortcutKey[]]
>;

const ACTION_DEFAULT_SHORTCUTS_BY_ACTION = new Map<
	TAction,
	readonly ShortcutKey[]
>(ACTION_DEFAULT_SHORTCUTS);

export function getActionDefinition({
	action,
}: {
	action: TAction;
}): TActionDefinition {
	return {
		...ACTIONS[action],
		defaultShortcuts: ACTION_DEFAULT_SHORTCUTS_BY_ACTION.get(action),
	};
}

export function getDefaultShortcuts(): Map<
	ShortcutKey,
	TActionWithOptionalArgs
> {
	const shortcuts = new Map<ShortcutKey, TActionWithOptionalArgs>();

	for (const [action, defaultShortcuts] of ACTION_DEFAULT_SHORTCUTS) {
		for (const shortcut of defaultShortcuts) {
			shortcuts.set(shortcut, action);
		}
	}

	return shortcuts;
}
