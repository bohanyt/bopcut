import type { CSSProperties } from "react";
import { sideColorFor } from "@/text3d/looks";
import { is3dPreset, type TextStylePreset } from "./presets";

/** A card's look from a preset: its font, colours and weight, on its background when it has one. */
export function presetCardStyle(preset: TextStylePreset): CSSProperties {
	const { style } = preset;
	const text = (key: string) => (typeof style[key] === "string" ? (style[key] as string) : undefined);
	return {
		fontFamily: text("fontFamily"),
		// New text is white unless a style says otherwise.
		color: text("color") ?? "#ffffff",
		fontWeight: text("fontWeight") ?? (typeof style.fontWeight === "number" ? style.fontWeight : undefined),
		fontStyle: text("fontStyle"),
		backgroundColor: style["background.enabled"] === true ? text("background.color") : undefined,
	};
}

/** A thickness to the lower right, for a picture of 3D text. */
export const drawnThickness = (side: string, steps = 4): CSSProperties => ({
	textShadow: Array.from({ length: steps }, (_, i) => `${(i + 1) * 0.75}px ${(i + 1) * 0.75}px 0 ${side}`).join(", "),
});

/** The card of a text style: one in 3D shows a thickness, and has no background, as the text it makes. */
export function textCardStyle(preset: TextStylePreset): CSSProperties {
	const card = presetCardStyle(preset);
	if (!is3dPreset(preset)) return card;
	const side = preset.style["text3d.sideColor"];
	return { ...card, backgroundColor: undefined, ...drawnThickness(typeof side === "string" ? side : sideColorFor(card.color)) };
}
