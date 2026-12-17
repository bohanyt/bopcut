import type { TScene } from "@/timeline";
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
