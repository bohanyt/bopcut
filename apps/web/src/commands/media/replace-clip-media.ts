import { Command, createElementSelectionResult, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { type ReplaceMediaOutcome, type ReplacementMedia, replaceMediaInScenes } from "@/timeline/replace-media";
import type { ElementRef, TScene } from "@/timeline";
import type { ForgottenMissing } from "@/core/managers/media-manager";

/** Replaces the file of clips as one Undo step: see replaceMediaInScenes. `outcome` is set once it ran. */
export class ReplaceClipMediaCommand extends Command {
	override readonly label = "history.replaceMedia" as const;
	// A clip the new file shortens leaves a gap: the clips after it stay where they are.
	override readonly ripples = false;
	private savedScenes: TScene[] | null = null;
	private forgotten: ForgottenMissing | null = null;
	outcome: ReplaceMediaOutcome = { replaced: [], locked: 0, mismatched: 0, mismatch: null };

	constructor(private readonly options: { fromId: string; media: ReplacementMedia; clips?: readonly string[]; skipMismatched?: boolean }) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const before = editor.scenes.getScenes();
		const { scenes, outcome } = replaceMediaInScenes({ scenes: before, ...this.options, fps: editor.project.getActiveOrNull()?.settings.fps });
		this.outcome = outcome;
		if (!outcome.replaced.length) return { changed: false };
		this.savedScenes = before;
		editor.scenes.setScenes({ scenes });
		editor.timeline.updateTracks(editor.scenes.getActiveScene().tracks);
		// Media that could not be loaded and that no clip uses now is no longer reported missing; Undo reports it again.
		this.forgotten = editor.media.forgetMissing({ id: this.options.fromId });
		// The replaced clips of the open scene are selected.
		const active = editor.scenes.getActiveScene();
		const ids = new Set(outcome.replaced.filter(({ sceneId }) => sceneId === active.id).map(({ elementId }) => elementId));
		const selection: ElementRef[] = [active.tracks.main, ...active.tracks.overlay, ...active.tracks.audio]
			.flatMap((track) => track.elements.filter(({ id }) => ids.has(id)).map(({ id }) => ({ trackId: track.id, elementId: id })));
		return createElementSelectionResult(selection);
	}

	undo(): void {
		if (!this.savedScenes) return;
		const editor = EditorCore.getInstance();
		editor.scenes.setScenes({ scenes: this.savedScenes });
		editor.timeline.updateTracks(editor.scenes.getActiveScene().tracks);
		if (this.forgotten) editor.media.restoreMissing(this.forgotten);
		this.forgotten = null;
		this.savedScenes = null;
	}
}
