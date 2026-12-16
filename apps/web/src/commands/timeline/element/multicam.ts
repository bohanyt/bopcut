import { EditorCore } from "@/core";
import { buildMulticam, type BuiltMulticam } from "@/multicam/create";
import type { ElementRef, SceneTracks, TScene } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { ScenesChangeCommand } from "./compound";

/** Puts recordings in a multicam clip, in one undo step. `tracks`: the open timeline with them lined up. */
export class CreateMulticamCommand extends ScenesChangeCommand {
	override readonly label = "history.createMulticam" as const;
	private built: BuiltMulticam | null = null;

	constructor(private params: { tracks: SceneTracks; refs: ElementRef[]; sound: string[] }) {
		super();
	}

	protected compute({ scenes, hostSceneId }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		const { tracks, refs, sound } = this.params;
		const { fps } = EditorCore.getInstance().project.getActive().settings;
		this.built = buildMulticam({ scenes: scenes.map((scene) => (scene.id === hostSceneId ? { ...scene, tracks } : scene)), hostSceneId, refs, sound, fps, newId: generateUUID });
		this.selection = [this.built.compound];
		return this.built.scenes;
	}

	getBuilt(): BuiltMulticam | null {
		return this.built;
	}
}

/** Adds the content of a multicam clip made from Media to the project: the clip itself is placed right after, in the same step. */
export class AddMulticamContentCommand extends ScenesChangeCommand {
	constructor(private scene: TScene) {
		super();
	}

	protected compute({ scenes }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		return [...scenes, this.scene];
	}
}

/** Changes the angles or the sounds inside a multicam clip, for every piece of it. Keeps the selection. */
export class ChangeMulticamCommand extends ScenesChangeCommand {
	override readonly label = "history.changeMulticam" as const;

	constructor(private params: { sceneId: string; change: (scene: TScene) => TScene }) {
		super();
	}

	override execute(): undefined {
		super.execute();
	}

	protected compute({ scenes }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		return scenes.map((scene) => (scene.id === this.params.sceneId ? this.params.change(scene) : scene));
	}
}
