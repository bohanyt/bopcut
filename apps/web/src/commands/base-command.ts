import type { EditorSelectionPatch } from "@/selection/editor-selection";
import type { ElementRef } from "@/timeline/types";
import type { StaticMessageKey } from "@/i18n/translate";
import type { RippleScope } from "@/ripple/scope";

export interface CommandResult {
	selection?: EditorSelectionPatch;
	/** Explicitly false when the command made no edit. */
	changed?: false;
}

export interface CommandContext {
	ripple: RippleScope;
}

export function createElementSelectionResult(
	selectedElements: ElementRef[],
): CommandResult {
	return {
		selection: {
			selectedElements,
			selectedKeyframes: [],
			keyframeSelectionAnchor: null,
			selectedMaskPoints: null,
		},
	};
}

export abstract class Command {
	/**
	 * False for commands that move elements between scenes: ripple, and transition parts following
	 * their clips, would read that as a delete.
	 */
	readonly ripples: boolean = true;
	/** The step's name in Undo and Redo ("Undo Split"); unset, they say only Undo and Redo. */
	readonly label: StaticMessageKey | null = null;
	readonly recordsHumanFields: boolean = false;
	/** The scene it changes, when another one can be open by then: Undo and Redo show it. */
	readonly historySceneId: string | null = null;

	abstract execute(context?: CommandContext): CommandResult | undefined;

	/**
	 * True if undoing/redoing this command brings back `sceneId` itself (e.g. undoing the
	 * deletion of that scene). History only runs a command whose scene is missing in that case.
	 */
	restoresScene(_: { sceneId: string; direction: "undo" | "redo" }): boolean {
		return false;
	}

	/**
	 * Why this command cannot be undone/redone right now (e.g. a scene it changed is gone), or
	 * null. History refuses the step with this message and keeps itself as it is.
	 */
	getBlockedReason(_: { direction: "undo" | "redo" }): string | null {
		return null;
	}

	undo(): void {
		throw new Error("Undo not implemented for this command");
	}

	/**
	 * Its changes outside the scenes (the media bin, files on the server), taken back when Undo moves only
	 * its scene changes: after another tab's changes came in (live sync, see CommandManager.undo).
	 */
	undoOutsideScenes(): void {}

	/** As `undoOutsideScenes`, made again for a Redo that moves only its scene changes. */
	redoOutsideScenes(): void {}

	/** Whether it changed the project's settings: then another tab's settings change since makes its Undo
	 * and Redo move only its own changes (see CommandManager.noteExternalSettingsChange). */
	changesProjectSettings(): boolean {
		return false;
	}

	redo(context?: CommandContext): CommandResult | undefined {
		return this.execute(context);
	}
}
