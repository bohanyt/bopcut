import { Command, type CommandContext, type CommandResult } from "./base-command";
import { EditorCore } from "@/core";
import type { EditorSelectionPatch } from "@/selection/editor-selection";
import type { StaticMessageKey } from "@/i18n/translate";

export class BatchCommand extends Command {
	// Ripple (and transition parts following their clips) is applied per child below, so children
	// that opt out (compound create/ungroup) stay exempt, also inside nested batches.
	override readonly ripples = false;
	/**
	 * `label`, or else the name its named steps share (adding media and then its clip is "Add clip");
	 * none when they differ.
	 */
	override readonly label: StaticMessageKey | null;

	constructor(private commands: Command[], private selection?: EditorSelectionPatch, label?: StaticMessageKey) {
		super();
		const shared = new Set(commands.map((command) => command.label).filter((name) => name !== null));
		this.label = label ?? (shared.size === 1 ? [...shared][0] : null);
	}

	execute(context = this.getContext()): CommandResult | undefined {
		return this.runAll(context, (command) => command.execute(context));
	}

	// A batch that deletes the open scene (deleting several scenes) brings it back on undo, like one delete does.
	override restoresScene(target: { sceneId: string; direction: "undo" | "redo" }): boolean {
		return this.commands.some((command) => command.restoresScene(target));
	}

	undo(): void {
		for (const command of [...this.commands].reverse()) {
			command.undo();
		}
	}

	redo(context = this.getContext()): CommandResult | undefined {
		return this.runAll(context, (command) => command.redo(context));
	}

	override undoOutsideScenes(): void {
		for (const command of [...this.commands].reverse()) command.undoOutsideScenes();
	}

	override redoOutsideScenes(): void {
		for (const command of this.commands) command.redoOutsideScenes();
	}

	override changesProjectSettings(): boolean {
		return this.commands.some((command) => command.changesProjectSettings());
	}

	private getContext(): CommandContext {
		return { rippleEnabled: EditorCore.getInstance().command.isRippleEnabled };
	}

	// All or nothing: if one command throws (e.g. a compound cycle), the earlier ones are undone.
	private runAll(
		context: CommandContext,
		run: (command: Command) => CommandResult | undefined,
	): CommandResult | undefined {
		let latestSelectionResult: CommandResult | undefined;
		const done: Command[] = [];

		const editor = EditorCore.getInstance();
		try {
			for (const command of this.commands) {
				const sceneTracks = command.ripples ? (editor.scenes.getActiveSceneOrNull()?.tracks ?? null) : null;
				const result = editor.command.run(command, () => run(command));
				if (result?.changed === false) continue;
				done.push(command);
				editor.command.applyRipple({ beforeTracks: context.rippleEnabled ? sceneTracks : null });
				editor.command.followTransitions({ beforeTracks: sceneTracks });
				if (result?.selection !== undefined) {
					latestSelectionResult = result;
				}
			}
		} catch (error) {
			for (const command of done.reverse()) {
				command.undo();
			}
			throw error;
		}

		if (done.length === 0) return { changed: false };
		return this.selection ? { selection: this.selection } : latestSelectionResult;
	}
}
