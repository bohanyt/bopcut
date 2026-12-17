import type { Locale } from "@/i18n/locale";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { mediaTimeToSeconds } from "@/wasm";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { buildOwnTemplate } from "./build-own";
import { ownTemplate } from "./own";

/**
 * The content as its design has it, at the length it has now; null when it came from none. Throws when it came
 * from one of the person's own that is gone.
 */
export async function resetTemplate(scene: TScene, locale: Locale): Promise<TScene | null> {
	const { template } = scene;
	if (!template?.from) return null;
	const { frame, from } = template;
	const duration = mediaTimeToSeconds({ time: calculateTotalDuration({ tracks: scene.tracks }) });
	const definition = BUILT_IN_TEMPLATES.find(({ id }) => id === from.id);
	const { scene: fresh } = definition ? buildTemplate({ definition, frame, locale, duration }) : buildOwnTemplate({ ...await ownTemplate(from.id), frame, duration });
	return { ...scene, tracks: fresh.tracks, template: fresh.template, updatedAt: new Date() };
}
