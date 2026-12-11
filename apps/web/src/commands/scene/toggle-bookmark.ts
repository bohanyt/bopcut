import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { TScene } from "@/timeline";
import { updateSceneInArray } from "@/timeline/scenes";
import {
	getFrameTime,
	toggleBookmarkInArray,
} from "@/timeline/bookmarks/index";
import { generateUUID } from "@/utils/id";
import { type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";

export class ToggleBookmarkCommand extends Command {
	override readonly label = "history.bookmark" as const;
	private savedScenes: TScene[] | null = null;
	/** The scenes this command produced, so Redo restores them even when the bookmark object it addressed was replaced. */
	private appliedScenes: TScene[] | null = null;
	private frameTime: MediaTime = ZERO_MEDIA_TIME;
	private readonly bookmarkId = generateUUID();
	private readonly createdAt = new Date().toISOString();
	private elementIds: string[] | null = null;

	constructor(private time: MediaTime) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const activeScene = editor.scenes.getActiveScene();
		const activeProject = editor.project.getActive();

		if (!activeScene || !activeProject) {
			return;
		}

		const scenes = editor.scenes.getScenes();
		this.savedScenes = [...scenes];

		this.frameTime = getFrameTime({
			time: this.time,
			fps: activeProject.settings.fps,
		});

		const updatedBookmarks = toggleBookmarkInArray({
			bookmarks: activeScene.bookmarks,
			frameTime: this.frameTime,
		});

		const added = updatedBookmarks.find((b) => b.time === this.frameTime);
		if (added && !activeScene.bookmarks.some((b) => b.time === this.frameTime)) {
			this.elementIds ??= editor.selection.getSelectedElements().map((e) => e.elementId);
			Object.assign(added, { id: this.bookmarkId, author: "user", resolved: false, createdAt: this.createdAt, elementIds: this.elementIds });
		}

		const updatedScenes = updateSceneInArray({
			scenes,
			sceneId: activeScene.id,
			updates: { bookmarks: updatedBookmarks },
		});

		editor.scenes.setScenes({ scenes: updatedScenes });
		this.appliedScenes = updatedScenes;
	}

	redo(): CommandResult | undefined {
		// Redo follows the undo of this command, so the timeline is as it was when this command first ran.
		if (!this.appliedScenes) return this.execute();
		EditorCore.getInstance().scenes.setScenes({ scenes: this.appliedScenes });
		return undefined;
	}

	undo(): void {
		if (this.savedScenes) {
			const editor = EditorCore.getInstance();
			editor.scenes.setScenes({ scenes: this.savedScenes });
		}
	}
}
