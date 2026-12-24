// Colors by name, for things an agent describes in words (a character's clothes, a place's walls).
import type { Rgb } from "./skin-face";

export const COLORS = {
	black: "#1d1b20", white: "#f2f0ea", grey: "#8b8d94", red: "#c23b35", orange: "#e07b2e", yellow: "#e8bf3c", green: "#4f9447", olive: "#6f7a35", teal: "#2f8f8a",
	blue: "#3568b8", sky: "#6fb1e0", navy: "#23315c", purple: "#7049a8", pink: "#dc6d9f", brown: "#6b4327", beige: "#d8c19a", maroon: "#742a35", blonde: "#dcb760",
} as const;
export type ColorName = keyof typeof COLORS;

/** `#rrggbb` or a name of COLORS; null for anything else. */
export function readColor(value: unknown): Rgb | null {
	const hex = value === "gray" ? COLORS.grey : typeof value === "string" ? (Object.hasOwn(COLORS, value) ? COLORS[value as ColorName] : value) : "";
	const [, digits] = /^#([0-9a-f]{6})$/i.exec(hex) ?? [];
	return digits ? [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16)) as Rgb : null;
}
