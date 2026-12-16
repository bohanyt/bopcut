import { Command, createElementSelectionResult, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import { outOf3dScene } from "@/space3d/into-scene";
import type { ElementRef, TScene } from "@/timeline";
import {
	buildCompoundFromElements,
	renameCompoundScene,
	ungroupCompoundElement,
} from "@/timeline/compound";
import { scene3dOptions } from "./scene3d-options";

// Both commands swap the whole scene list (host tracks + nested scene) in one undo step.
export abstract class ScenesChangeCommand extends Command {
	override readonly ripples = false;
	private before: TScene[] | null = null;
	private after: TScene[] | null = null;
	private hostSceneId: string | null = null;
	protected selection: ElementRef[] = [];

	protected abstract compute({
		scenes,
		hostSceneId,
	}: {
		scenes: TScene[];
		hostSceneId: string;
	}): TScene[];

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.before = editor.scenes.getScenes();
		this.hostSceneId ??= editor.scenes.getActiveScene().id;
		// Redo replays the first result so ids stay stable.
		this.after ??= this.compute({
			scenes: this.before,
			hostSceneId: this.hostSceneId,
		});
		this.apply(this.after);
		return createElementSelectionResult(this.selection);
	}

	undo(): void {
		if (this.before) this.apply(this.before);
	}

	private apply(scenes: TScene[]): void {
		const editor = EditorCore.getInstance();
		const hostSceneId = this.hostSceneId ?? undefined;
		editor.scenes.setScenes({ scenes, activeSceneId: hostSceneId });
		const host = scenes.find((scene) => scene.id === hostSceneId);
		if (host) editor.timeline.updateTracks(host.tracks);
	}
}

export class CreateCompoundCommand extends ScenesChangeCommand {
	override readonly label = "history.createCompound" as const;
	private sceneId = "";

	constructor(
		private params: { elements: ElementRef[]; name?: string },
	) {
		super();
	}

	protected compute({
		scenes,
		hostSceneId,
	}: {
		scenes: TScene[];
		hostSceneId: string;
	}): TScene[] {
		const result = buildCompoundFromElements({
			scenes,
			hostSceneId,
			elements: this.params.elements,
			name: this.params.name,
		});
		this.selection = [result.compound];
		this.sceneId = result.sceneId;
		return result.scenes;
	}

	getCompound(): ElementRef | null {
		return this.selection[0] ?? null;
	}

	getSceneId(): string {
		return this.sceneId;
	}
}

export class UngroupCompoundCommand extends ScenesChangeCommand {
	override readonly label = "history.breakApart" as const;
	/** Several at once are pieces of multicam clips on one timeline. */
	constructor(private refs: readonly ElementRef[]) {
		super();
	}

	protected compute({
		scenes,
		hostSceneId,
	}: {
		scenes: TScene[];
		hostSceneId: string;
	}): TScene[] {
		let after = scenes;
		this.selection = [];
		for (const ref of this.refs) {
			const result = ungroupCompoundElement({
				scenes: after,
				hostSceneId,
				ref,
				fps: EditorCore.getInstance().project.getActiveOrNull()?.settings.fps,
				flat: (scene) => outOf3dScene(scene, scene3dOptions(EditorCore.getInstance())),
			});
			this.selection.push(...result.elements);
			after = result.scenes;
		}
		return after;
	}

	getElements(): ElementRef[] {
		return this.selection;
	}
}

/** Renames the nested scene and every compound clip showing it. Keeps the current selection. */
export class RenameCompoundCommand extends ScenesChangeCommand {
	constructor(private params: { sceneId: string; name: string }) {
		super();
	}

	override execute(): CommandResult | undefined {
		super.execute();
		return undefined;
	}

	protected compute({ scenes }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		return renameCompoundScene({
			scenes,
			sceneId: this.params.sceneId,
			name: this.params.name,
		});
	}
}
