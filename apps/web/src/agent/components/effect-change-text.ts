// What a change to a clip's own effects says in **What changed**: the effect and its setting by the names
// the Effects tab shows ("Blur · Intensity: 15 → 40"), not by the path the change is stored under.
import { parseEffectParamPath } from "@/animation";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import type { useI18n } from "@/i18n/provider";
import type { ChangeRow } from "../applied-draft";

type Translate = ReturnType<typeof useI18n>["t"];

const shown = (value: unknown, t: Translate): string => {
	if (value === null || value === undefined) return "—";
	if (typeof value === "boolean") return t(value ? "draftCard.value.on" : "draftCard.value.off");
	return typeof value === "number" ? String(Math.round(value * 100) / 100) : String(value);
};

/** An effect by its type. An id (the clip has several of that type) is just "Effect". */
function effectNamed(name: string, t: Translate) {
	registerDefaultEffects();
	const definition = effectsRegistry.has(name) ? effectsRegistry.get(name) : undefined;
	const setting = (key: string) => {
		const param = definition?.params.find((candidate) => candidate.key === key);
		return param ? t(param.labelKey) : key;
	};
	return { definition, label: definition ? t(definition.nameKey) : t("properties.effect"), setting };
}

/** The name of an effect's setting from its path (`effects.blur.params.intensity`), or null for another path. */
export function effectSettingName(path: string, t: Translate): string | null {
	const target = parseEffectParamPath({ propertyPath: path });
	if (!target) return null;
	const effect = effectNamed(target.effectId, t);
	return `${effect.label} · ${effect.setting(target.paramKey)}`;
}

/** The whole line of a change to a clip's effects, or null for a change to anything else. */
export function effectChangeText({ field, from, to }: ChangeRow, t: Translate): string | null {
	if (field === "effects") {
		const names = (value: unknown) => (Array.isArray(value) ? value.map((name) => effectNamed(String(name), t).label).join(", ") : "—");
		return `${t("draftCard.field.effectOrder")}: ${names(from)} → ${names(to)}`;
	}
	if (!field.startsWith("effects.")) return null;
	const setting = effectSettingName(field, t);
	if (setting) return `${setting}: ${shown(from, t)} → ${shown(to, t)}`;
	if (field.endsWith(".enabled")) return `${effectNamed(field.slice("effects.".length, -".enabled".length), t).label}: ${shown(from, t)} → ${shown(to, t)}`;
	// The effect came or went. Its settings are named where they are not what it starts with.
	const effect = effectNamed(field.slice("effects.".length), t);
	if (to === null || to === undefined) return `${effect.label}: ${t("draftCard.deleted")}`;
	const { params = {}, enabled } = to as { params?: Record<string, unknown>; enabled?: boolean };
	const settings = Object.entries(params)
		.filter(([key, value]) => effect.definition?.params.find((param) => param.key === key)?.default !== value)
		.map(([key, value]) => `${effect.setting(key)} ${shown(value, t)}`);
	return [`${effect.label}: ${t("draftCard.added")}`, ...(enabled === false ? [t("draftCard.value.off")] : []), ...settings].join(" · ");
}
