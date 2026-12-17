import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { TScene } from "@/timeline";
import { copyMix, mixCanvas } from "@/timeline/mixes";

/**
 * Copies a Mix (a user scene) into a new one with the same clips and its own frame: the frame the
 * source shows now, so changing either one's aspect ratio later leaves the other as it is. `empty`: the new
 * one has the frame and no clips (Make another clip).
 */
export class CopyMixCommand extends Command {
	private savedScenes: TScene[] | null = null;
	private created: TScene[] | null = null;

	constructor(
		private readonly sourceId: string,
		private readonly name: string,
		private readonly empty = false,
	) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const project = editor.project.getActiveOrNull();
		this.savedScenes = [...editor.scenes.getScenes()];
		// Redo brings back the same scenes (same ids), so later commands recorded in them still find them.
		if (!this.created) {
			const source = this.savedScenes.find(({ id }) => id === this.sourceId);
			if (!source || !project) return { changed: false };
			const canvasSize = mixCanvas(source, project.settings.canvasSize);
			const { mix, nested } = copyMix({ scenes: this.savedScenes, source, name: this.name, canvasSize, empty: this.empty });
			this.created = [mix, ...nested];
		}
		editor.scenes.setScenes({ scenes: [...this.savedScenes, ...this.created] });
		return undefined;
	}

	undo(): void {
		if (!this.savedScenes) return;
		EditorCore.getInstance().scenes.setScenes({ scenes: this.savedScenes });
	}

	/** The new Mix's id ("" before it is made). */
	getMixId(): string {
		return this.created?.[0]?.id ?? "";
	}
}
