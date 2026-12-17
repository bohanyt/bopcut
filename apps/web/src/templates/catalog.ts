// The designs an agent chooses from (pure).
import type { ParamValue } from "@/params";
import type { TScene } from "@/timeline";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { TemplateDefinition } from "./definition";
import { readTemplateFields } from "./fields";
import type { TemplateHead } from "./own-types";
import { shortestWhole } from "./stretch";

export const TEMPLATE_GROUPS = ["names", "titles", "cards", "other", "own"] as const;

/** The design with this id; an unknown one is an error that says which there are. */
export function templateDefinition(id: unknown): TemplateDefinition {
	const definition = BUILT_IN_TEMPLATES.find((candidate) => candidate.id === id);
	if (!definition) throw new Error(`no template ${JSON.stringify(id) ?? "given"}; there are ${BUILT_IN_TEMPLATES.map((candidate) => candidate.id).join(", ")} and the person's own (list_templates)`);
	return definition;
}

/** "text 30: Name": about 30 characters fit at full size. Others by their kind: "color: Accent". */
const written = ({ kind, fits, name }: { kind: string; fits?: number; name: string }) => `${kind}${fits ? ` ${fits}` : ""}: ${name}`;

function fieldsOf(definition: TemplateDefinition): Record<string, string> {
	const { scene } = buildTemplate({ definition, frame: { width: 1920, height: 1080 }, locale: "en" });
	return Object.fromEntries(readTemplateFields(scene).map(({ field, kind }) => [field.id, written({ ...field, kind })]));
}

type Own = { templates: readonly TemplateHead[]; problems: readonly { file: string; problem: string }[] };

/**
 * The designs, in few tokens, the person's `own` first. `len` is how long one is when no duration is given, `min` the
 * shortest that keeps its whole start and end (seconds). `problems`: files of theirs that cannot be read.
 */
export function listTemplates(group?: string, own: Own = { templates: [], problems: [] }) {
	if (group !== undefined && !TEMPLATE_GROUPS.some((known) => known === group)) throw new Error(`group is one of ${TEMPLATE_GROUPS.join(", ")}`);
	return {
		templates: [
			...own.templates.filter((head) => group === undefined || (group === "own" ? !head.pack : head.group === group)).map((head) => ({
				id: head.id, ...(head.pack ? { pack: head.pack } : { own: true }), name: head.name, group: head.group, ...(head.about && { about: head.about }),
				len: head.duration, min: shortestWhole(head),
				fields: Object.fromEntries(head.fields.map((field) => [field.id, written(field)])),
			})),
			...BUILT_IN_TEMPLATES.filter((definition) => group === undefined || definition.group === group).map((definition) => ({
				id: definition.id, group: definition.group, about: definition.about.en,
				len: definition.duration, min: shortestWhole(definition),
				fields: fieldsOf(definition),
			})),
		],
		...((group === undefined || group === "own") && own.problems.length > 0 && { problems: own.problems }),
	};
}
