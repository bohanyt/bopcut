// A text's outline rings keep their width in one of two settings: in em, so it grows with the letters, or in
// pixels, which stay the same at any size. The drawing uses the pixels when they are set or have keyframes
// (text/style). In the editor each ring is one field with a switch between the two.
import { getChannel, setChannel } from "@/animation/keyframes";
import { mapKeyValues } from "@/animation/map-key-values";
import type { ElementAnimations } from "@/animation/types";
import type { ParamValues } from "@/params";

export const OUTLINE_UNITS = ["em", "px"] as const;
export type OutlineUnit = (typeof OUTLINE_UNITS)[number];
export type OutlineLayer = "outer" | "inner";
type Outlined = { params: ParamValues; animations?: ElementAnimations };

export const outlineWidthKeys = (layer: OutlineLayer): Record<OutlineUnit, string> => ({ em: `stroke.${layer}.width`, px: `stroke.${layer}.widthPx` });

/** The most a ring's width is in each unit, and the steps a converted one is rounded to: too fine to see. */
const MOST = { em: 2, px: 1000 };
const STEPS = { em: 10000, px: 100 };

/** The unit a ring is drawn in, or null when it has no width in either. */
export function outlineUnit({ params, animations }: Outlined, layer: OutlineLayer): OutlineUnit | null {
	const keys = outlineWidthKeys(layer);
	if (animations?.[keys.px] || Number(params[keys.px] ?? 0) > 0) return "px";
	return animations?.[keys.em] || Number(params[keys.em] ?? 0) > 0 ? "em" : null;
}

/** The ring's width, with its keyframes, in the other unit: it looks as it did. The setting it leaves is 0. */
export function outlineIn({ params, animations }: Outlined, layer: OutlineLayer, unit: OutlineUnit, fontSizePx: number): Outlined {
	const keys = outlineWidthKeys(layer);
	const from = unit === "px" ? "em" : "px";
	if (outlineUnit({ params, animations }, layer) !== from || !(fontSizePx > 0)) return { params, animations };
	const ratio = unit === "px" ? fontSizePx : 1 / fontSizePx;
	const convert = (width: number) => Math.min(MOST[unit], Math.max(0, Math.round(width * ratio * STEPS[unit]) / STEPS[unit]));
	const width = Number(params[keys[from]] ?? 0);
	const channel = getChannel({
		animations: mapKeyValues({ animations, propertyPath: keys[from], map: convert, slope: () => ratio, value: width }),
		propertyPath: keys[from],
	});
	const without = setChannel({ animations, propertyPath: keys[from], channel: undefined });
	return {
		params: { ...params, [keys[unit]]: convert(width), [keys[from]]: 0 },
		animations: setChannel({ animations: without, propertyPath: keys[unit], channel }),
	};
}
