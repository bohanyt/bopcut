// Before a draft or bundle that gives a clip a green screen without a color runs, the editor (or the
// server, with ffmpeg) looks at the clip's own picture for the screen's color and fills it in, as adding
// the effect by hand does. Without a green or blue screen in the picture it keeps its usual green.
import { GREEN_SCREEN_EFFECT } from "@/effects/definitions/green-screen";
import type { TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import type { DraftOp } from "./draft";
import type { AgentEffect } from "./effects";
import type { AgentElement } from "./elements";
import { resolveMatch } from "./scene-graph";

/** The screen's color in a media file's picture at `seconds` of it, or null when it shows none. */
export type ScreenColorReader = (source: { mediaId: string; seconds: number }) => Promise<string | null>;

/** Into the clip, past a fade from black. */
const LOOK_AT_SECONDS = 1;

/** The new green screens of a list of effects that name no color. */
const withoutColor = (effects: unknown): AgentEffect[] => Array.isArray(effects)
	? (effects as AgentEffect[]).filter((effect) => effect && typeof effect === "object" && effect.type === GREEN_SCREEN_EFFECT && effect.id === undefined &&
		(effect.params === undefined || (effect.params && typeof effect.params === "object" && effect.params.color === undefined)))
	: [];

async function fill(effects: AgentEffect[], source: Parameters<ScreenColorReader>[0], read: ScreenColorReader): Promise<void> {
	// A picture that cannot be read does not stop the draft.
	const color = await read(source).catch(() => null);
	if (color) for (const effect of effects) effect.params = { ...effect.params, color };
}

/** Fills in the color of the green screens of new clips, whose media `mediaIdOf` knows. */
export async function fillNewScreenColors({ elements, mediaIdOf, read }: {
	elements: Iterable<AgentElement>; mediaIdOf: (element: AgentElement) => string | undefined; read: ScreenColorReader;
}): Promise<void> {
	for (const element of elements) {
		const open = withoutColor(element?.effects);
		const mediaId = open.length ? mediaIdOf(element) : undefined;
		if (!mediaId) continue;
		const into = Math.min(LOOK_AT_SECONDS, (Number(element.duration) || 2 * LOOK_AT_SECONDS) / 2);
		await fill(open, { mediaId, seconds: (Number(element.trimStart) || 0) + into }, read);
	}
}

/**
 * Fills in the color of the green screens `op` adds without one: on the clips it builds (`elements`) and on
 * the clip a `set` matches. A clip that has a green screen keeps its color.
 */
export async function fillScreenColors({ op, elements, mediaIdOf, scenes, rootSceneId, read }: {
	op: DraftOp; elements: readonly AgentElement[]; mediaIdOf: (element: AgentElement) => string | undefined;
	scenes: TScene[]; rootSceneId: string; read: ScreenColorReader;
}): Promise<void> {
	await fillNewScreenColors({ elements, mediaIdOf, read });
	if (op.op !== "set") return;
	const open = withoutColor(op.effects);
	if (!open.length) return;
	const found = resolveMatch(scenes, rootSceneId, op.match);
	const clip = "hit" in found ? found.hit.element : null;
	if (clip?.type !== "video" && clip?.type !== "image") return;
	if (op.effectsMode !== "replace" && clip.effects?.some((effect) => effect.type === GREEN_SCREEN_EFFECT)) return;
	const into = Math.min(LOOK_AT_SECONDS, clip.duration / TICKS_PER_SECOND / 2);
	await fill(open, { mediaId: clip.mediaId, seconds: clip.trimStart / TICKS_PER_SECOND + into }, read);
}
