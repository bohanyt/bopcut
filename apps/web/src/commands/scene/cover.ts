import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { SceneTracks, TScene } from "@/timeline";

/** Adds a scene made elsewhere (a cover, cover/scene). Undo removes it. */
export class AddCoverCommand extends Command {
	override readonly label = "history.makeCover" as const;
	override readonly ripples = false;
	private before: TScene[] | null = null;

	constructor(private readonly cover: TScene) {
		super();
	}

	execute(): CommandResult | undefined {
		const { scenes } = EditorCore.getInstance();
		this.before = scenes.getScenes();
		scenes.setScenes({ scenes: [...this.before, this.cover] });
		return undefined;
	}

	undo(): void {
		if (this.before) EditorCore.getInstance().scenes.setScenes({ scenes: this.before });
	}
}

/** Puts a cover's cut-out subject in, also while another scene is open. */
export class CoverSubjectCommand extends Command {
	override readonly label = "history.coverSubject" as const;
	override readonly ripples = false;
	private before: SceneTracks | null = null;
	private after: SceneTracks | null = null;
	override readonly historySceneId: string;

	constructor(private readonly params: { sceneId: string; change: (tracks: SceneTracks) => SceneTracks | null }) {
		super();
		this.historySceneId = params.sceneId;
	}

	execute(): CommandResult | undefined {
		const scene = EditorCore.getInstance().scenes.getScenes().find(({ id }) => id === this.params.sceneId);
		if (!scene) return { changed: false };
		this.before = scene.tracks;
		// Redo brings back the same clips (same ids).
		this.after ??= this.params.change(scene.tracks);
		if (!this.after) return { changed: false };
		this.put(this.after);
		return undefined;
	}

	undo(): void {
		if (this.before) this.put(this.before);
	}

	private put(tracks: SceneTracks): void {
		const { scenes, timeline } = EditorCore.getInstance();
		if (scenes.getActiveSceneOrNull()?.id === this.params.sceneId) timeline.updateTracks(tracks);
		else scenes.setScenes({ scenes: scenes.getScenes().map((scene) => (scene.id === this.params.sceneId ? { ...scene, tracks, updatedAt: new Date() } : scene)) });
	}
}
