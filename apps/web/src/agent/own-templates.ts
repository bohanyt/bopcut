// The person's own templates that the `template` ops of a draft name, read before the draft runs (it runs at once).
import type { OwnTemplate } from "@/templates/build-own";
import { BUILT_IN_TEMPLATES } from "@/templates/built-in";
import type { DraftOp } from "./draft";

/** The template with this id, why it cannot be used, or undefined when the person has none by that id. */
export type OwnTemplateOf = (id: string) => OwnTemplate | string | undefined;

export async function ownTemplatesForDraft(ops: readonly DraftOp[], read: (id: string) => Promise<OwnTemplate | null>): Promise<OwnTemplateOf> {
	const found = new Map<string, OwnTemplate | string | null>();
	for (const op of ops) {
		if (op?.op !== "template" || typeof op.template !== "string" || found.has(op.template) || BUILT_IN_TEMPLATES.some(({ id }) => id === op.template)) continue;
		found.set(op.template, await read(op.template).catch((error: unknown) => `template ${op.template} cannot be used: ${error instanceof Error ? error.message : String(error)}`));
	}
	return (id) => found.get(id) ?? undefined;
}
