// What a change to a clip's own settings says in **What changed**: the setting by the name its panel shows and
// the value as its field shows it ("Position X: 0 → 120", "Scale: 100% → 150%"), not as they are stored.
import { PRESET_LABELS } from "@/animation/components/animation-tab";
import { PRESET_PARAM } from "@/animation/presets";
import { parseGraphicParamPath } from "@/animation/graphic-param-channel";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import { graphicsRegistry, registerDefaultGraphics } from "@/graphics";
import type { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { parsePartKey } from "@/model3d/parts";
import type { ParamDefinition } from "@/params";
import { getElementParam } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import type { ChangeRow } from "../applied-draft";

type Translate = ReturnType<typeof useI18n>["t"];

const PRESET_NAMES: Record<string, StaticMessageKey> = {
	[PRESET_PARAM.in]: "properties.animationIn", [PRESET_PARAM.out]: "properties.animationOut",
	[PRESET_PARAM.inDuration]: "properties.animationInLength", [PRESET_PARAM.outDuration]: "properties.animationOutLength",
};
const SCALE = ["transform.scaleX", "transform.scaleY"];
/** Both of them, when they changed together. */
const IN_PROPORTION = "transform.scale";

const round = (value: number) => Math.round(value * 100) / 100;

/** The setting of a clip a change is stored under: a shape's own, an adjustment layer's effect's, or one every clip of its kind has. */
function settingOf(element: TimelineElement, key: string): ParamDefinition | null {
	const own = (definitions: readonly ParamDefinition[]) => definitions.find((param) => param.key === key);
	if (element.type === "graphic") {
		registerDefaultGraphics();
		const found = graphicsRegistry.has(element.definitionId) && own(graphicsRegistry.get(element.definitionId).params);
		if (found) return found;
	}
	if (element.type === "effect") {
		registerDefaultEffects();
		return (effectsRegistry.has(element.effectType) && own(effectsRegistry.get(element.effectType).params)) || null;
	}
	return getElementParam({ element, key });
}

/** The name of a clip's setting, as its panel shows it, or null for a path that is none. */
export function settingName(path: string, element: TimelineElement, t: Translate): string | null {
	const key = parseGraphicParamPath({ propertyPath: path })?.paramKey ?? path;
	if (PRESET_NAMES[key]) return t(PRESET_NAMES[key]);
	const param = settingOf(element, key);
	if (!param) return null;
	// Of a part of a 3D model, or a letter of a 3D text: which one.
	const part = parsePartKey(key);
	return part ? `${part.name} · ${t(param.labelKey)}` : t(param.labelKey);
}

/** A value as its field shows it. */
function shownSetting(value: unknown, param: ParamDefinition, names: ReadonlyMap<string, string>, t: Translate): string {
	switch (param.type) {
		case "number": {
			if (typeof value !== "number") break;
			if (SCALE.includes(param.key)) return `${round(value * 100)}%`;
			return param.unit === "percent" ? `${round((value / (param.max || 1)) * 100)}%` : String(round(value * (param.displayMultiplier ?? 1)));
		}
		case "boolean":
			return t(value ? "draftCard.value.on" : "draftCard.value.off");
		case "select": {
			const option = param.options.find((each) => each.value === value);
			if (option) return t(option.labelKey);
			break;
		}
		case "picture":
		case "lut":
			return value ? names.get(String(value)) ?? "?" : "—";
		case "text":
			return typeof value !== "string" || !value ? "—" : `“${value.length > 32 ? `${value.slice(0, 31)}…` : value}”`;
	}
	return value === null || value === undefined ? "—" : typeof value === "object" ? "…" : String(value);
}

/** The whole line of a change to one of the clip's settings, or null for a change to anything else. */
export function settingChangeText({ field, from, to }: ChangeRow, element: TimelineElement, t: Translate, names: ReadonlyMap<string, string>): string | null {
	const name = field === IN_PROPORTION ? t("params.scale") : settingName(field, element, t);
	if (name === null) return null;
	if (field === PRESET_PARAM.in || field === PRESET_PARAM.out) {
		const preset = (value: unknown) => t(PRESET_LABELS[String(value)] ?? "params.none");
		return `${name}: ${preset(from)} → ${preset(to)}`;
	}
	if (PRESET_NAMES[field]) {
		const seconds = (value: unknown) => (typeof value === "number" ? `${round(value)} s` : "—");
		return `${name}: ${seconds(from)} → ${seconds(to)}`;
	}
	const param = settingOf(element, field === IN_PROPORTION ? SCALE[0] : field);
	if (!param) return null;
	// One that was never set is at its default.
	const [was, is] = [from, to].map((value) => shownSetting(value ?? param.default, param, names, t));
	return `${name}: ${was} → ${is}`;
}

/** The rows a person reads: a size that stays in proportion is one, and a setting only written down at its default is none. */
export function readableRows(rows: readonly ChangeRow[], element: TimelineElement | undefined): ChangeRow[] {
	const [x, y] = SCALE.map((field) => rows.find((row) => row.field === field));
	const inProportion = x && y && x.to === y.to && (x.from ?? 1) === (y.from ?? 1);
	return rows.filter((row) => {
		if (inProportion && row === y) return false;
		const base = element && !PRESET_NAMES[row.field] ? settingOf(element, row.field)?.default : undefined;
		return base === undefined || (row.from ?? base) !== (row.to ?? base);
	}).map((row) => (inProportion && row === x ? { ...row, field: IN_PROPORTION } : row));
}

/** A property's keyframes as a count: how many there were and are. */
export function keyframesShown(from: unknown, to: unknown, t: Translate): string {
	const count = (value: unknown) => (value && typeof value === "object" && Array.isArray((value as { keys?: unknown }).keys) ? (value as { keys: unknown[] }).keys.length : 0);
	const [was, is] = [count(from), count(to)];
	return was === is ? t("draftCard.changed") : `${was} → ${is}`;
}
