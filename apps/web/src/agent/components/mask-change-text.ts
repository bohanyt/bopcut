// What a change to a clip's mask says in **What changed**: the mask and its setting by the names the Masks
// tab shows ("Rectangle mask · Width: 60 → 40"), not by the path the change is stored under.
import { parseMaskParamPath } from "@/animation/mask-param-channel";
import type { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { getMaskDefinition, registerDefaultMasks } from "@/masks";
import { masksRegistry } from "@/masks/registry";
import { MASK_MODE_NAMES } from "@/masks/modes";
import type { MaskMode, MaskType } from "@/masks/types";
import type { ChangeRow } from "../applied-draft";

type Translate = ReturnType<typeof useI18n>["t"];

/** Settings of a mask that are no field of its shape. */
const OTHER_SETTINGS: Record<string, StaticMessageKey> = {
	inverted: "properties.maskInverted", canvasLocked: "properties.maskLocked", content: "params.content", fontFamily: "properties.font",
	letterSpacing: "params.letterSpacing", lineHeight: "params.lineHeight", path: "properties.maskPoints",
};

/** A mask by its shape. An id (the clip has several of that shape) is just "Mask". */
function maskNamed(name: string, t: Translate) {
	registerDefaultMasks();
	const definition = masksRegistry.has(name as MaskType) ? getMaskDefinition(name as MaskType) : undefined;
	const param = (key: string) => definition?.params.find((candidate) => candidate.key === key);
	return {
		label: definition ? t("properties.maskNamed", { name: t(definition.nameKey) }) : t("properties.mask"),
		setting: (key: string) => {
			const labelKey = key === "centerX" ? "params.positionX" : key === "centerY" ? "params.positionY" : param(key)?.labelKey ?? OTHER_SETTINGS[key];
			return labelKey ? t(labelKey) : key;
		},
		shown: (key: string, value: unknown) => {
			if (value === null || value === undefined) return "—";
			if (typeof value === "boolean") return t(value ? "draftCard.value.on" : "draftCard.value.off");
			const found = param(key);
			// As the field shows it: a position or a size in percent.
			if (typeof value === "number") return String(Math.round(value * (found?.type === "number" ? found.displayMultiplier ?? 1 : 1) * 100) / 100);
			return Array.isArray(value) ? String(value.length) : String(value);
		},
	};
}

/** The name of a mask's setting from its path (`masks.rectangle.params.centerX`), or null for another path. */
export function maskSettingName(path: string, t: Translate): string | null {
	const target = parseMaskParamPath({ propertyPath: path });
	if (!target) return null;
	const mask = maskNamed(target.maskId, t);
	return `${mask.label} · ${mask.setting(target.paramKey)}`;
}

/** The whole line of a change to a clip's masks, or null for a change to anything else. */
export function maskChangeText({ field, from, to }: ChangeRow, t: Translate): string | null {
	if (!field.startsWith("masks.")) return null;
	const target = parseMaskParamPath({ propertyPath: field });
	if (!target && field.endsWith(".mode")) {
		const [was, is] = [from, to].map((mode) => t(MASK_MODE_NAMES[mode as MaskMode]));
		return `${maskNamed(field.slice("masks.".length, -".mode".length), t).label} · ${t("properties.maskMode")}: ${was} → ${is}`;
	}
	if (!target) {
		const { label } = maskNamed(field.slice("masks.".length), t);
		return `${label}: ${t(to === null || to === undefined ? "draftCard.deleted" : "draftCard.added")}`;
	}
	const mask = maskNamed(target.maskId, t);
	const [was, is] = [from, to].map((value) => mask.shown(target.paramKey, value));
	return `${mask.label} · ${mask.setting(target.paramKey)}: ${Array.isArray(from) && was === is ? t("draftCard.changed") : `${was} → ${is}`}`;
}
