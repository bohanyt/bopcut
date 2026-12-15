import type { CSSProperties } from "react";
import type { TextStylePreset } from "./presets";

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
