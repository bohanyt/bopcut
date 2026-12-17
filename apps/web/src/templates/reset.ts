import type { AddMediaAssetCommand } from "@/commands";
import type { EditorCore } from "@/core";
import type { Locale } from "@/i18n/locale";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { mediaTimeToSeconds } from "@/wasm";
import { type BuiltTemplate, buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { buildOwnTemplate } from "./build-own";
import { ownTemplate } from "./own";
import { addTemplatePictures } from "./pictures";

/**
 * The content as its design has it, at the length it has now; null when it came from none. Throws when it came
 * from one of the person's own that is gone. `added` are the steps that brought pictures of it back to the project,
 * and `drop` takes those out again when the content is not used.
 */
export async function resetTemplate({ editor, scene, locale }: { editor: EditorCore; scene: TScene; locale: Locale }): Promise<{ scene: TScene; added: readonly AddMediaAssetCommand[]; drop: () => void } | null> {
	const { template } = scene;
	if (!template?.from) return null;
	const { frame, from } = template;
	const duration = mediaTimeToSeconds({ time: calculateTotalDuration({ tracks: scene.tracks }) });
	const definition = BUILT_IN_TEMPLATES.find(({ id }) => id === from.id);
	const whole = ({ scene: fresh }: BuiltTemplate) => ({ ...scene, tracks: fresh.tracks, template: fresh.template, updatedAt: new Date() });
	if (definition) return { scene: whole(buildTemplate({ definition, frame, locale, duration })), added: [], drop: () => {} };
	const own = await ownTemplate(from.id);
	const { media, added, drop } = await addTemplatePictures({ editor, file: own.file });
	return { scene: whole(buildOwnTemplate({ ...own, media, frame, duration })), added, drop };
}
