// What a change to a clip's own effects says in **What changed**: the effect and its setting by the names
// the Effects tab shows ("Blur · Intensity: 15 → 40"), not by the path the change is stored under.
import { parseEffectParamPath } from "@/animation";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import { curvePoints, isStraight } from "@/effects/curves/curve";
import type { useI18n } from "@/i18n/provider";
import type { ParamDefinition } from "@/params";
import type { ChangeRow } from "../applied-draft";

type Translate = ReturnType<typeof useI18n>["t"];
type MediaNames = ReadonlyMap<string, string>;

const NO_NAMES: MediaNames = new Map();
/** A LUT by its name, not its id. */
const lutNamed = (id: unknown, names: MediaNames) => (typeof id === "string" && id ? names.get(id) ?? "?" : "—");

const shown = (value: unknown, t: Translate, { param, names = NO_NAMES }: { param?: ParamDefinition; names?: MediaNames } = {}): string => {
	if (value === null || value === undefined) return "—";
	if (param?.type === "lut") return lutNamed(value, names);
	if (param?.type === "curve") return t(isStraight(curvePoints(value)) ? "draftCard.value.straight" : "draftCard.value.bent");
	if (typeof value === "boolean") return t(value ? "draftCard.value.on" : "draftCard.value.off");
	return typeof value === "number" ? String(Math.round(value * 100) / 100) : String(value);
};

/** An effect by its type. An id (the clip has several of that type) is just "Effect". */
function effectNamed(name: string, t: Translate) {
	registerDefaultEffects();
	const definition = effectsRegistry.has(name) ? effectsRegistry.get(name) : undefined;
	const param = (key: string) => definition?.params.find((candidate) => candidate.key === key);
	const setting = (key: string) => {
		const found = param(key);
		return found ? t(found.labelKey) : key;
	};
	return { label: definition ? t(definition.nameKey) : t("properties.effect"), param, setting };
}

/** The name of an effect's setting from its path (`effects.blur.params.intensity`), or null for another path. */
export function effectSettingName(path: string, t: Translate): string | null {
	const target = parseEffectParamPath({ propertyPath: path });
	if (!target) return null;
	const effect = effectNamed(target.effectId, t);
	return `${effect.label} · ${effect.setting(target.paramKey)}`;
}

/** The whole line of a change to a clip's effects or to the LUT of an adjustment layer, or null for a change to anything else. */
export function effectChangeText({ field, from, to }: ChangeRow, t: Translate, names: MediaNames = NO_NAMES): string | null {
	if (field === "mediaId") return `${t("params.lut")}: ${lutNamed(from, names)} → ${lutNamed(to, names)}`;
	if (field === "effects") {
		const names = (value: unknown) => (Array.isArray(value) ? value.map((name) => effectNamed(String(name), t).label).join(", ") : "—");
		return `${t("draftCard.field.effectOrder")}: ${names(from)} → ${names(to)}`;
	}
	if (!field.startsWith("effects.")) return null;
	const setting = parseEffectParamPath({ propertyPath: field });
	if (setting) {
		const effect = effectNamed(setting.effectId, t);
		const param = effect.param(setting.paramKey);
		const [was, is] = [from, to].map((value) => shown(value, t, { param, names }));
		// A curve bent another way: there is no shorter way to say how.
		return `${effect.label} · ${effect.setting(setting.paramKey)}: ${param?.type === "curve" && was === is ? t("draftCard.changed") : `${was} → ${is}`}`;
	}
	if (field.endsWith(".enabled")) return `${effectNamed(field.slice("effects.".length, -".enabled".length), t).label}: ${shown(from, t)} → ${shown(to, t)}`;
	// The effect came or went. Its settings are named where they are not what it starts with.
	const effect = effectNamed(field.slice("effects.".length), t);
	if (to === null || to === undefined) return `${effect.label}: ${t("draftCard.deleted")}`;
	const { params = {}, enabled } = to as { params?: Record<string, unknown>; enabled?: boolean };
	const settings = Object.entries(params)
		.filter(([key, value]) => effect.param(key)?.default !== value)
		.map(([key, value]) => `${effect.setting(key)} ${shown(value, t, { param: effect.param(key), names })}`);
	return [`${effect.label}: ${t("draftCard.added")}`, ...(enabled === false ? [t("draftCard.value.off")] : []), ...settings].join(" · ");
}
