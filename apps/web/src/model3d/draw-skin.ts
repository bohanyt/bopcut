// Draws a blocky character's skin (64 × 64, the common box layout) from a few words about how they look, so an
// agent without a skin file still has somebody to put in a scene.
import { nearest } from "@/agent/guide/ops";
import { COLORS, readColor } from "./colors";
import { encodePng } from "./png";
import type { Rgb } from "./skin-face";

export const SKIN_TONES = { pale: "#f3d3bd", light: "#e3b08d", tan: "#c98d63", brown: "#99633f", dark: "#5f3b28" } as const;
export const HAIR_STYLES = ["short", "long", "bald", "cap", "hijab"] as const;
export const PATTERNS = ["plain", "stripes", "dots"] as const;
export const SLEEVES = ["short", "long"] as const;

/** Every field is optional. Colors are `#rrggbb` or names of COLORS (skin: also SKIN_TONES). */
export type CharacterLook = {
	/** One color all over, without hair or clothes: a mannequin. What else is given goes on top. */
	plain?: string;
	skin?: string; eyes?: string;
	hair?: string; hairStyle?: (typeof HAIR_STYLES)[number]; /** The cap's or the hijab's. */ headwear?: string;
	beard?: boolean; glasses?: boolean;
	shirt?: string; pattern?: (typeof PATTERNS)[number]; patternColor?: string; sleeves?: (typeof SLEEVES)[number]; tie?: string;
	trousers?: string; shoes?: string;
};
export const LOOK_FIELDS = ["skin", "eyes", "hair", "hairStyle", "headwear", "beard", "glasses", "shirt", "pattern", "patternColor", "sleeves", "tie", "trousers", "shoes", "plain"] as const satisfies readonly (keyof CharacterLook)[];

/** Where a box's faces are on the skin: its unwrap's corner and its size (see blocky-character). */
type Unwrap = { at: [number, number]; size: [number, number, number] };
type Side = "front" | "back" | "right" | "left" | "top" | "bottom";
const HEAD: Unwrap = { at: [0, 0], size: [8, 8, 8] }, HAT: Unwrap = { at: [32, 0], size: [8, 8, 8] };
const BODY: Unwrap = { at: [16, 16], size: [8, 12, 4] }, JACKET: Unwrap = { at: [16, 32], size: [8, 12, 4] };
const ARMS: Unwrap[] = [{ at: [40, 16], size: [4, 12, 4] }, { at: [32, 48], size: [4, 12, 4] }];
const LEGS: Unwrap[] = [{ at: [0, 16], size: [4, 12, 4] }, { at: [16, 48], size: [4, 12, 4] }];
const AROUND = ["front", "right", "left", "back"] as const;

const faceOf = ({ at: [u, v], size: [w, h, d] }: Unwrap, side: Side): [number, number, number, number] => ({
	front: [u + d, v + d, w, h], right: [u, v + d, d, h], left: [u + d + w, v + d, d, h], back: [u + 2 * d + w, v + d, w, h], top: [u + d, v, w, d], bottom: [u + d + w, v, w, d],
} as Record<Side, [number, number, number, number]>)[side];

/** What is wrong with a look, each with what to pick instead; empty when it can be drawn. */
export function lookProblems(look: unknown): string[] {
	if (!look || typeof look !== "object" || Array.isArray(look)) return [`look is an object of ${LOOK_FIELDS.join(", ")}, each optional`];
	const meant = (value: unknown, names: readonly string[]) => { const near = nearest(String(value), names); return near ? ` (did you mean ${near}?)` : ""; };
	const lists: Record<string, readonly string[]> = { hairStyle: HAIR_STYLES, pattern: PATTERNS, sleeves: SLEEVES };
	return Object.entries(look).flatMap(([key, value]) => {
		if (!(LOOK_FIELDS as readonly string[]).includes(key)) return [`look has no ${key}${meant(key, LOOK_FIELDS)}: it takes ${LOOK_FIELDS.join(", ")}`];
		if (key === "beard" || key === "glasses") return typeof value === "boolean" ? [] : [`look.${key} is true or false`];
		if (lists[key]) return lists[key].includes(value as string) ? [] : [`look.${key} is one of ${lists[key].join(", ")}${meant(value, lists[key])}`];
		const names = [...(key === "skin" ? Object.keys(SKIN_TONES) : []), ...Object.keys(COLORS)];
		return readColor(value) || (key === "skin" && Object.hasOwn(SKIN_TONES, String(value))) ? [] : [`look.${key} is a color: #rrggbb or one of ${names.join(", ")}${meant(value, names)}`];
	});
}

/** The skin as a PNG. The look must have no `lookProblems`. */
export function drawSkin(look: CharacterLook = {}): Uint8Array {
	const color = (value: string | undefined, fallback: string): Rgb => readColor(value ?? fallback) ?? readColor(SKIN_TONES[value as keyof typeof SKIN_TONES])!;
	const { plain, hairStyle = plain ? "bald" : "short", pattern = "plain", sleeves = "short" } = look;
	const skin = color(look.skin, plain ?? SKIN_TONES.light), hair = color(look.hair, "#2f2119"), shirt = color(look.shirt, plain ?? "blue"), trousers = color(look.trousers, plain ?? "navy"), shoes = color(look.shoes, plain ?? "black");
	const second = look.patternColor ? color(look.patternColor, "white") : ((shirt[0] + shirt[1] + shirt[2]) > 420 ? shirt.map((value) => value * 0.72) : shirt.map((value) => value + (255 - value) * 0.45)) as Rgb;
	const headwear = color(look.headwear, hairStyle === "hijab" ? "pink" : "red"), eyes = color(look.eyes, "#1c1512");
	const rgba = new Uint8Array(64 * 64 * 4);
	const dot = (x: number, y: number, [r, g, b]: Rgb, share = 1) => {
		// A little unevenness, the same every time, so large faces do not look like plastic.
		const uneven = share * (0.965 + (plain ? 0.02 : 0.07) * ((((x * 7919) ^ (y * 104_729)) >>> 3) % 11) / 10);
		rgba.set([r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(value * uneven)))).concat(255), (y * 64 + x) * 4);
	};
	/** Paints rows (and columns) of a face; `pick` may leave a square out with null. */
	const paint = (box: Unwrap, sides: readonly Side[], pick: (column: number, row: number, side: Side) => Rgb | null, share = 1) => {
		for (const side of sides) {
			const [x, y, w, h] = faceOf(box, side);
			for (let row = 0; row < h; row++) for (let column = 0; column < w; column++) { const got = pick(column, row, side); if (got) dot(x + column, y + row, got, share); }
		}
	};
	const all = [...AROUND, "top", "bottom"] as const;
	const cloth = (column: number, row: number): Rgb => pattern === "stripes" ? (row % 4 < 2 ? shirt : second) : pattern === "dots" ? ((column * 2 + row * 3) % 7 === 0 ? second : shirt) : shirt;

	// The head: the skin, then the hair, then the face.
	paint(HEAD, all, () => skin);
	const covered = { front: 2, right: 4, left: 4, back: 6 };
	if (hairStyle !== "bald" && hairStyle !== "hijab") {
		paint(HEAD, ["top"], () => hair);
		paint(HEAD, AROUND, (column, row, side) => row < covered[side as keyof typeof covered] || (hairStyle === "long" && side !== "front") || (side === "front" && row === 2 && (column === 0 || column === 7)) ? hair : null);
	}
	const shade = (share: number) => skin.map((value) => value * share) as Rgb;
	const face = (x: number, y: number, what: Rgb) => dot(8 + x, 8 + y, what);
	for (const [white, dark] of [[1, 2], [6, 5]]) { if (!plain) face(white, 4, [244, 244, 246]); face(dark, 4, eyes); }
	for (const x of [3, 4]) { face(x, 5, shade(0.88)); face(x, 6, shade(0.66)); }
	if (look.beard) for (let x = 0; x < 8; x++) for (const y of [6, 7]) if (!(y === 6 && (x === 3 || x === 4))) face(x, y, hair);
	if (hairStyle === "long") {
		paint(HAT, ["right", "left", "back", "top"], () => hair);
		paint(HAT, ["front"], (column, row) => (row === 0 || column === 0 || column === 7 ? hair : null));
		paint(JACKET, ["back"], (column, row) => (row < 4 && column > 0 && column < 7 ? hair : null));
	}
	if (hairStyle === "cap") {
		paint(HAT, ["top"], () => headwear);
		paint(HAT, AROUND, (_, row) => (row < 2 ? headwear : null));
		paint(HAT, ["front"], (_, row) => (row === 2 ? headwear : null), 0.7);
	}
	if (hairStyle === "hijab") {
		paint(HAT, ["top", "right", "left", "back"], () => headwear);
		paint(HAT, ["front"], (column, row) => (row < 2 || row > 6 || column === 0 || column === 7 ? headwear : null));
		paint(JACKET, AROUND, (_, row, side) => (row < (side === "front" ? 4 : 3) ? headwear : null), 0.95);
	}
	if (look.glasses) paint(HAT, ["front"], (column, row) => (row === 3 && column > 0 && column < 7) || (row === 5 && [1, 2, 5, 6].includes(column)) || (row === 4 && [0, 3, 4, 7].includes(column)) ? [28, 28, 32] : null);

	paint(BODY, all, (column, row) => cloth(column, row));
	if (look.tie) {
		const tie = color(look.tie, "red");
		paint(BODY, ["front"], (column, row) => ((column === 3 || column === 4) && row < 8 ? tie : row === 0 && column > 1 && column < 6 ? [240, 240, 240] : null));
	}
	paint(BODY, AROUND, (_, row) => (row === 11 ? trousers : null), plain && !look.trousers ? 1 : 0.7);
	for (const arm of ARMS) paint(arm, all, (column, row, side) => (side === "bottom" || (side !== "top" && row >= (sleeves === "long" ? 10 : 6)) ? skin : cloth(column, row)));
	for (const leg of LEGS) paint(leg, all, (_, row, side) => (side === "bottom" || (side !== "top" && row >= 10) ? shoes : trousers));
	return encodePng({ width: 64, height: 64, rgba });
}
