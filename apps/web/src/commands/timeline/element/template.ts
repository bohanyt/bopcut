import type { ElementRef, TScene } from "@/timeline";
import { buildCompoundFromElements } from "@/timeline/compound";
import { asMade, type TemplateFieldState } from "@/templates/fields";
import { type ClipParams, clipList, withClipParams } from "@/templates/tracks";
import type { SceneTemplate } from "@/templates/types";
import { ScenesChangeCommand } from "./compound";

/** Adds the content of a template to the project: the clip that shows it is placed right after, in the same step. */
export class AddTemplateContentCommand extends ScenesChangeCommand {
	constructor(private scene: TScene) {
		super();
	}

	protected compute({ scenes }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		return [...scenes, this.scene];
	}
}

/** Changes the content of templates: a field filled in, or how long their start and end are. Keeps the selection. */
export class ChangeTemplateCommand extends ScenesChangeCommand {
	override readonly label = "history.changeTemplate" as const;

	constructor(private contents: readonly TScene[]) {
		super();
	}

	override execute(): undefined {
		super.execute();
	}

	protected compute({ scenes }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		return scenes.map((scene) => this.contents.find(({ id }) => id === scene.id) ?? scene);
	}
}

/** Marks what was saved as a template: the compound clip it is, or a new one in place of the clips it was made of. */
export class SaveTemplateCommand extends ScenesChangeCommand {
	override readonly label = "history.saveTemplate" as const;

	constructor(private params: { clips: ElementRef[]; template: SceneTemplate; /** What its texts get, as in the file (`templates/text-room`). */ room?: ClipParams }) {
		super();
		this.selection = params.clips;
	}

	protected compute({ scenes, hostSceneId }: { scenes: TScene[]; hostSceneId: string }): TScene[] {
		const { clips, template, room = {} } = this.params;
		const host = scenes.find(({ id }) => id === hostSceneId);
		const only = clips.length === 1 && host ? clipList(host.tracks).find(({ id }) => id === clips[0].elementId) : undefined;
		let sceneId = only?.type === "compound" ? only.sceneId : undefined;
		if (sceneId === undefined) {
			const made = buildCompoundFromElements({ scenes, hostSceneId, elements: clips, name: template.name });
			this.selection = [made.compound];
			sceneId = made.sceneId;
			scenes = made.scenes;
		}
		// Its words and pictures are what this video says, though the design starts with them.
		const isFilled = ({ kind }: TemplateFieldState) => kind === "text" || kind === "picture";
		return scenes.map((scene) => (scene.id === sceneId ? asMade({ ...scene, template, tracks: withClipParams(scene.tracks, room), updatedAt: new Date() }, isFilled) : scene));
	}
}
