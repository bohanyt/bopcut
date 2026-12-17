import type { Locale } from "@/i18n/locale";
import type { TScene } from "@/timeline";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { Words } from "./definition";

const inLocale = (name: string, words: Words | undefined, locale: Locale) =>
	words && Object.values(words).includes(name) ? words[locale] : name;

/** Which version a design bopcut comes with has now; undefined for one of the person's own. */
export const builtInVersion = (id: string): string | undefined => {
	const definition = BUILT_IN_TEMPLATES.find((candidate) => candidate.id === id);
	return definition && String(definition.version);
};

/**
 * The template with the names of a design bopcut comes with, and of its fields, in the language of the interface:
 * they are stored in the language it was placed in, and an agent places it in English. Other names stay.
 */
export function localizeTemplate(scene: TScene, locale: Locale): TScene {
	const { template } = scene;
	const definition = template && BUILT_IN_TEMPLATES.find(({ id }) => id === template.from?.id);
	if (!template || !definition) return scene;
	return { ...scene, template: {
		...template,
		name: inLocale(template.name, definition.name, locale),
		fields: template.fields.map((field) => ({ ...field, name: inLocale(field.name, definition.fields.find(({ id }) => id === field.id)?.name, locale) })),
	} };
}
