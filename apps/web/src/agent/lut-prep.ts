// The LUT effect in a draft or bundle: its `.cube` file comes as `asset` beside its settings (on a clip) or as
// the element's own `asset` (an adjustment layer). Before the timeline changes, that file is loaded like a
// clip's and its media id goes into the effect's settings; a media id an agent wrote there itself must be a LUT.
import { LUT_EFFECT } from "@/effects/definitions/lut";
import type { DraftOp } from "./draft";
import type { AgentEffect } from "./effects";
import type { AgentElement, LoadedMedia } from "./elements";

export type LutSources = {
	/** Loads the file an effect names; absent where none can be loaded (the server applies no draft with one). */
	load?: (asset: NonNullable<AgentEffect["asset"]>) => Promise<LoadedMedia>;
	/** The type of a media file of the project; undefined when it has none with that id. */
	typeOf: (mediaId: string) => string | undefined;
};

type Settings = Record<string, unknown> | undefined;

function checkChosen(settings: Settings, { typeOf }: LutSources, where: string, orPicture = false): void {
	const id = settings?.mediaId;
	// Text only here; the settings' own check says what is wrong with anything else. "" takes the LUT off.
	if (typeof id !== "string" || !id) return;
	const type = typeOf(id);
	// A picture is what a light or the ground of a 3D scene takes: the op checks that against the clip it changes (checkSetMedia).
	if (orPicture && type === "image") return;
	if (type !== "lut") throw new Error(`${where}: mediaId ${id} is ${type ? `${type} media, not a LUT` : "not in the project"}; give a .cube file as asset`);
}

async function fillEffects(effects: unknown, sources: LutSources, label: string): Promise<void> {
	if (!Array.isArray(effects)) return;
	for (const [index, effect] of (effects as AgentEffect[]).entries()) {
		if (!effect || typeof effect !== "object") continue;
		const where = `effects[${index}] of ${label}`;
		if (effect.asset !== undefined) {
			if (effect.type !== LUT_EFFECT) throw new Error(`${where}: only the ${LUT_EFFECT} effect takes an asset`);
			if (!sources.load) throw new Error(`${where}: this LUT file has to be loaded in the editor`);
			const media = await sources.load(effect.asset);
			if (media.type !== "lut") throw new Error(`${where}: the asset is ${media.type} media, not a LUT; give a .cube file`);
			effect.params = { ...effect.params, mediaId: media.id };
			delete effect.asset;
		} else checkChosen(effect.params, sources, where);
	}
}

/** Loads and checks the LUTs of the clips and adjustment layers an op or a bundle builds. */
export async function fillElementLuts(elements: Iterable<AgentElement>, sources: LutSources): Promise<void> {
	for (const element of elements) {
		const label = element.agent_id ?? element.name;
		await fillEffects(element.effects, sources, label);
		if (element.effect === LUT_EFFECT) checkChosen(element.effectParams, sources, label);
	}
}

/** The same for `op`: the elements it builds, and the clip or adjustment layer a `set` changes. */
export async function fillLuts({ op, elements, ...sources }: { op: DraftOp; elements: Iterable<AgentElement> } & LutSources): Promise<void> {
	await fillElementLuts(elements, sources);
	if (op.op !== "set") return;
	await fillEffects(op.effects, sources, "set");
	checkChosen(op.params, sources, "set", true);
}

/** Whether a list of effects names a LUT file that still has to be loaded. */
export const namesLutFile = (effects: unknown): boolean =>
	Array.isArray(effects) && effects.some((effect) => effect && typeof effect === "object" && (effect as AgentEffect).asset !== undefined);
