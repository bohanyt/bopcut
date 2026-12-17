import type { Locale } from "@/i18n/locale";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { mediaTimeToSeconds } from "@/wasm";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";

/** The content as the design had it when it was placed, at the length it has now; null when that design is not known here. */
export function resetTemplate(scene: TScene, locale: Locale): TScene | null {
	const definition = BUILT_IN_TEMPLATES.find(({ id }) => id === scene.template?.from?.id);
	if (!definition || !scene.template) return null;
	const { scene: fresh } = buildTemplate({
		definition, frame: scene.template.frame, locale,
		duration: mediaTimeToSeconds({ time: calculateTotalDuration({ tracks: scene.tracks }) }),
	});
	return { ...scene, tracks: fresh.tracks, template: fresh.template, updatedAt: new Date() };
}
