import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { TProject, TProjectSettings } from "@/project/types";
import type { TScene } from "@/timeline/types";

export class UpdateProjectSettingsCommand extends Command {
	private savedSettings: Partial<TProjectSettings> | null = null;
	private savedUpdatedAt: Date | null = null;
	private savedFpsEditRevision: symbol | undefined;
	private readonly fpsEditRevision: symbol | undefined;
	/**
	 * The Mix whose own canvas a canvas size change sets: the Mix being edited when it is not the
	 * main one (null: the project's canvas). Chosen on the first run, so redo sets the same one.
	 */
	private mixId: string | null | undefined;
	private savedMixCanvas: TScene["canvasSize"];

	constructor(
		private updates: Partial<TProjectSettings>,
		private settingsBeforePreview?: Partial<TProjectSettings>,
		explicitEdit = false,
	) {
		super();
		this.fpsEditRevision = explicitEdit && updates.fps ? Symbol() : undefined;
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		if (!editor.project.getActiveOrNull()) return;

		const { canvasSize, ...rest } = this.updates;
		if (canvasSize && this.mixId === undefined) {
			const mix = editor.project.getActiveMix();
			this.mixId = mix && !mix.isMain ? mix.id : null;
		}
		const mixCanvas = this.mixId ? canvasSize : undefined;
		if (mixCanvas) {
			const scenes = editor.scenes.getScenes();
			const mix = scenes.find((scene) => scene.id === this.mixId);
			if (mix) {
				this.savedMixCanvas = this.settingsBeforePreview?.canvasSize ?? mix.canvasSize;
				editor.scenes.setScenes({ scenes: scenes.map((scene) => (scene === mix ? { ...mix, canvasSize: { ...mixCanvas } } : scene)) });
			}
		}
		this.applySettings(editor, mixCanvas ? rest : this.updates);
	}

	/**
	 * The project's settings this change sets: all of them but a Mix's own canvas, which is a scene field
	 * (live sync moves it with the scene changes).
	 */
	private projectUpdates(): Partial<TProjectSettings> {
		if (!this.mixId || !this.updates.canvasSize) return this.updates;
		const { canvasSize: _canvas, ...rest } = this.updates;
		return rest;
	}

	private applySettings(editor: EditorCore, updates: Partial<TProjectSettings>): void {
		const activeProject = editor.project.getActive();
		const before = this.settingsBeforePreview
			? { ...activeProject.settings, ...this.settingsBeforePreview }
			: activeProject.settings;
		this.savedSettings = Object.fromEntries(
			(Object.keys(updates) as (keyof TProjectSettings)[]).map((key) => [key, before[key]]),
		);
		this.settingsBeforePreview = undefined;
		this.savedUpdatedAt = activeProject.metadata.updatedAt;

		const updatedProject: TProject = {
			...activeProject,
			settings: { ...activeProject.settings, ...updates },
			metadata: { ...activeProject.metadata, updatedAt: new Date() },
		};

		if (this.fpsEditRevision) {
			this.savedFpsEditRevision = editor.project.getFpsEditRevision();
			editor.project.setFpsEditRevision(this.fpsEditRevision);
		}
		editor.project.setActiveProject({ project: updatedProject });
		editor.save.markDirty();
	}

	undo(): void {
		if (!this.savedSettings || !this.savedUpdatedAt) return;
		const editor = EditorCore.getInstance();
		if (!editor.project.getActiveOrNull()) return;

		if (this.mixId && this.updates.canvasSize) {
			const scenes = editor.scenes.getScenes();
			const mix = scenes.find((scene) => scene.id === this.mixId);
			if (mix) {
				const { canvasSize: _canvas, ...rest } = mix;
				const restored: TScene = this.savedMixCanvas ? { ...rest, canvasSize: this.savedMixCanvas } : rest;
				editor.scenes.setScenes({ scenes: scenes.map((scene) => (scene === mix ? restored : scene)) });
			}
		}
		this.restoreSettings(editor, this.savedSettings, this.savedUpdatedAt);
	}

	private restoreSettings(editor: EditorCore, saved: Partial<TProjectSettings>, updatedAt: Date): void {
		const activeProject = editor.project.getActive();
		const updatedProject: TProject = {
			...activeProject,
			settings: { ...activeProject.settings, ...saved },
			metadata: { ...activeProject.metadata, updatedAt },
		};

		if (this.fpsEditRevision) editor.project.setFpsEditRevision(this.savedFpsEditRevision);
		editor.project.setActiveProject({ project: updatedProject });
		editor.save.markDirty();
	}

	// After another tab's change came in, Undo and Redo move only the scene changes (a Mix's own canvas);
	// the project's settings are taken back and set again here (live sync, see CommandManager.undo).
	override undoOutsideScenes(): void {
		const editor = EditorCore.getInstance();
		if (!this.savedSettings || !this.savedUpdatedAt || !editor.project.getActiveOrNull()) return;
		if (Object.keys(this.savedSettings).length === 0) return;
		this.restoreSettings(editor, this.savedSettings, this.savedUpdatedAt);
	}

	override redoOutsideScenes(): void {
		const editor = EditorCore.getInstance();
		const updates = this.projectUpdates();
		if (!editor.project.getActiveOrNull() || Object.keys(updates).length === 0) return;
		this.applySettings(editor, updates);
	}
}
