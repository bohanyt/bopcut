// Clips made from a design, made again from the design as it is now.
import type { EditorCore } from "@/core";
import type { Locale } from "@/i18n/locale";
import type { TScene } from "@/timeline";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { ownTemplate } from "./own";
import { addTemplatePictures } from "./pictures";
import { renewedTemplate } from "./renew";
import { clipList } from "./tracks";

/**
 * Makes these contents, all of one design, again from what it is now, each at its own length and for its own frame:
 * as the design has it, or with what was filled in (`keep`). One Undo step; one that is changed while the design is
 * read stays as it is. Throws when the design is one of the person's own that is gone.
 */
export async function remakeTemplates({ editor, sceneIds, locale, keep = false }: { editor: EditorCore; sceneIds: readonly string[]; locale: Locale; keep?: boolean }): Promise<void> {
	const before = editor.scenes.getScenes().filter(({ id }) => sceneIds.includes(id));
	const id = before[0]?.template?.from?.id;
	if (id === undefined) return;
	const definition = BUILT_IN_TEMPLATES.find((candidate) => candidate.id === id);
	const own = definition ? undefined : await ownTemplate(id);
	const pictures = own && await addTemplatePictures({ editor, file: own.file });
	const scenes = editor.scenes.getScenes();
	// What an agent placed keeps the names it knows the clips inside by.
	const agents = new Map(scenes.flatMap(({ tracks }) => clipList(tracks)).flatMap((clip) => (clip.type === "compound" && clip.agentId ? [[clip.sceneId, clip.agentId]] : [])));
	const design = definition ?? { ...own!, media: pictures?.media };
	const made = new Map<string, TScene>();
	try {
		for (const scene of scenes) if (before.includes(scene)) made.set(scene.id, renewedTemplate({ scene, design, locale, agentId: agents.get(scene.id), keep }));
	} catch (error) {
		pictures?.drop();
		throw error;
	}
	if (made.size) editor.timeline.changeTemplates({ sceneIds: [...made.keys()], change: (scene) => made.get(scene.id) ?? scene }, pictures?.added);
	else pictures?.drop();
}
