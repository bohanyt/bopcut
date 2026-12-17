// The person's own templates that the ops of a draft place or update from, read before the draft runs (it runs at once).
import type { OwnTemplate } from "@/templates/build-own";
import { BUILT_IN_TEMPLATES } from "@/templates/built-in";
import type { TScene } from "@/timeline";
import type { DraftOp } from "./draft";
import { resolveMatch } from "./scene-graph";

/** The template with this id, why it cannot be used, or undefined when the person has none by that id. */
export type OwnTemplateOf = (id: string) => OwnTemplate | string | undefined;

/** The design an op needs: the one it places, or the one the clip it updates was made from. */
function designOf(op: DraftOp, { scenes, rootSceneId }: { scenes: TScene[]; rootSceneId: string }): unknown {
	if (op?.op === "template") return op.template;
	if (op?.op !== "set" || op.template !== "update") return undefined;
	const found = resolveMatch(scenes, rootSceneId, op.match);
	const clip = "hit" in found ? found.hit.element : undefined;
	return clip?.type === "compound" ? scenes.find(({ id }) => id === clip.sceneId)?.template?.from?.id : undefined;
}

export async function ownTemplatesForDraft(ops: readonly DraftOp[], where: { scenes: TScene[]; rootSceneId: string }, read: (id: string) => Promise<OwnTemplate | null>): Promise<OwnTemplateOf> {
	const found = new Map<string, OwnTemplate | string | null>();
	for (const op of ops) {
		const design = designOf(op, where);
		if (typeof design !== "string" || found.has(design) || BUILT_IN_TEMPLATES.some(({ id }) => id === design)) continue;
		found.set(design, await read(design).catch((error: unknown) => `template ${design} cannot be used: ${error instanceof Error ? error.message : String(error)}`));
	}
	return (id) => found.get(id) ?? undefined;
}
