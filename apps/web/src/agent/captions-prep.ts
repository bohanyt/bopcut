// What a `captions` op needs that only the editor can read: the text preset its captions take and the project's glossary.
import type { DraftOp } from "./draft";
import type { CaptionsPrep } from "./draft-ops/captions";
import { loadGlossary } from "@/subtitles/load-glossary";
import { loadDefaultTextPreset, refreshDefaultTextPreset } from "@/text/default-preset";
import { loadTextPresets } from "@/text/presets";
import { FONT_WAIT_MS } from "@/fonts/google-fonts";
import { waitAtMost } from "@/utils/abort";

/** The font of the looks captions get when nobody chose one (see the op). */
const STARTER_FONT = "Montserrat";

/** For each `captions` op: its preset (the named one, else the person's default), the glossary and the font it is set in; why not, as a message. */
export async function captionsForDraft(ops: readonly DraftOp[], projectId: string): Promise<Map<DraftOp, (CaptionsPrep & { family: string }) | string>> {
	const preps = new Map<DraftOp, (CaptionsPrep & { family: string }) | string>();
	const wanted = ops.filter((op): op is Extract<DraftOp, { op: "captions" }> => op?.op === "captions");
	if (!wanted.length) return preps;
	const named = wanted.some(({ preset }) => preset);
	const [glossary, saved] = await Promise.all([
		loadGlossary(projectId),
		named ? loadTextPresets().catch((error: unknown) => (error instanceof Error ? error.message : String(error))) : [],
		wanted.every(({ preset }) => preset) ? undefined : waitAtMost(refreshDefaultTextPreset(), FONT_WAIT_MS),
	]);
	for (const op of wanted) {
		const preset = op.preset ? (typeof saved === "string" ? saved : saved.find(({ name }) => name === op.preset)) : await loadDefaultTextPreset();
		if (typeof preset === "string" || preset === undefined) preps.set(op, preset ?? `Text preset not found: ${op.preset}`);
		else preps.set(op, { preset, glossary, family: String(op.params?.fontFamily ?? op.style?.fontFamily ?? preset?.style.fontFamily ?? (op.style ? "Arial" : STARTER_FONT)) });
	}
	return preps;
}
