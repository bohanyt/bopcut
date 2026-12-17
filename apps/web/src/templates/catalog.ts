// The designs an agent chooses from (pure).
import type { ParamValue } from "@/params";
import type { TScene } from "@/timeline";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { TemplateDefinition } from "./definition";
import { readTemplateFields } from "./fields";
import { MIN_MIDDLE } from "./stretch";

export const TEMPLATE_GROUPS = ["names", "titles", "cards"] as const;

/** The design with this id; an unknown one is an error that says which there are. */
export function templateDefinition(id: unknown): TemplateDefinition {
	const definition = BUILT_IN_TEMPLATES.find((candidate) => candidate.id === id);
	if (!definition) throw new Error(`no template ${JSON.stringify(id) ?? "given"}; there are ${BUILT_IN_TEMPLATES.map((candidate) => candidate.id).join(", ")}`);
	return definition;
}

/** "text 30: Name": about 30 characters fit at full size. Others by their kind: "color: Accent". */
function fieldsOf(definition: TemplateDefinition): Record<string, string> {
	const { scene } = buildTemplate({ definition, frame: { width: 1920, height: 1080 }, locale: "en" });
	return Object.fromEntries(readTemplateFields(scene).map(({ field, kind }) => [field.id, `${kind}${field.fits ? ` ${field.fits}` : ""}: ${field.name}`]));
}

/** The designs, in few tokens. `len` is how long one is when no duration is given, `min` the shortest that keeps its whole start and end (seconds). */
export function listTemplates(group?: string) {
	if (group !== undefined && !TEMPLATE_GROUPS.some((known) => known === group)) throw new Error(`group is one of ${TEMPLATE_GROUPS.join(", ")}`);
	return {
		templates: BUILT_IN_TEMPLATES.filter((definition) => group === undefined || definition.group === group).map((definition) => ({
			id: definition.id, group: definition.group, about: definition.about.en,
			len: definition.duration, min: Math.ceil(((definition.in + definition.out) / (1 - MIN_MIDDLE)) * 10) / 10,
			fields: fieldsOf(definition),
		})),
	};
}
