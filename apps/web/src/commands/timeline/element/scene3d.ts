import { EditorCore } from "@/core";
import { putIn3dScene, type SceneOptions } from "@/space3d/into-scene";
import type { ElementRef, TScene } from "@/timeline";
import { ScenesChangeCommand } from "./compound";
import { scene3dOptions } from "./scene3d-options";

/** Moves clips into a 3D scene of their own that looks as they did, in one undo step (see putIn3dScene). */
export class PutIn3dSceneCommand extends ScenesChangeCommand {
	override readonly label = "history.putIn3dScene" as const;
	private sceneId = "";

	/** `elements` may be asked for when the command runs, after ones that add them; `finish` gives the new scene more. */
	constructor(private params: { elements: ElementRef[] | (() => ElementRef[]); name?: string; finish?: (scene: TScene, canvas: SceneOptions["canvas"]) => TScene }) {
		super();
	}

	protected compute({ scenes, hostSceneId }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		const { elements, name, finish } = this.params;
		const options = scene3dOptions(EditorCore.getInstance());
		const result = putIn3dScene({ scenes, hostSceneId, elements: typeof elements === "function" ? elements() : elements, name, ...options });
		this.selection = [result.compound];
		this.sceneId = result.sceneId;
		return finish ? result.scenes.map((scene) => (scene.id === result.sceneId ? finish(scene, options.canvas) : scene)) : result.scenes;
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
