import { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { isModelFile } from "@/media/media-utils";
import { loadedGroundHeight } from "@/model3d/graphics";
import { putIn3dScene } from "@/space3d/into-scene";
import type { ElementRef, TScene } from "@/timeline";
import { ScenesChangeCommand } from "./compound";

/** Moves clips into a 3D scene of their own that looks as they did, in one undo step (see putIn3dScene). */
export class PutIn3dSceneCommand extends ScenesChangeCommand {
	override readonly label = "history.putIn3dScene" as const;
	private sceneId = "";

	constructor(private params: { elements: ElementRef[]; name?: string }) {
		super();
	}

	protected compute({ scenes, hostSceneId }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		const editor = EditorCore.getInstance();
		const models = new Map(editor.media.getAssets().flatMap(({ id, type, file }) => (type === "image" && isModelFile(file) ? [[id, file] as const] : [])));
		const t = getBrowserTranslator();
		const result = putIn3dScene({
			scenes, hostSceneId, elements: this.params.elements, name: this.params.name,
			canvas: editor.project.getCanvasSize(), isModel: (mediaId) => models.has(mediaId),
			groundUnder: (mediaId, params) => loadedGroundHeight(mediaId, models.get(mediaId), params),
			names: { camera: t("shapes.camera3d"), light: t("shapes.light3d"), ambient: t("params.ambientIntensity"), ground: t("shapes.ground3d") },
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

/**
 * Changes one scene (the open one, or one inside a compound clip) in one undo step: a camera, light or ground
 * more, other lights, or a 3D scene in place of flat layers. `added` is selected when that scene is open.
 */
export class Change3dSceneCommand extends ScenesChangeCommand {
	override readonly label = "history.change3dScene" as const;
	private keepsSelection = true;

	constructor(private params: { sceneId: string; change: (scene: TScene) => { scene: TScene; added?: ElementRef[] } }) {
		super();
	}

	override execute() {
		const result = super.execute();
		return this.keepsSelection ? undefined : result;
	}

	protected compute({ scenes, hostSceneId }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		const { sceneId, change } = this.params;
		const before = scenes.find(({ id }) => id === sceneId);
		if (!before) throw new Error(`Scene not found: ${sceneId}`);
		const { scene, added } = change(before);
		if (added && sceneId === hostSceneId) {
			this.selection = added;
			this.keepsSelection = false;
		}
		return scenes.map((each) => (each === before ? scene : each));
	}
}
