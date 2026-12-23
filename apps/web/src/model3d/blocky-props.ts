// Things a blocky character can hold, as boxes in the space of the right wrist (skin pixels: x to the character's
// left, y up along the hanging arm, z forward). With the forearm raised, z points up and -y away from the character.
import { COLORS, readColor } from "./colors";
import type { Rgb } from "./skin-face";

type PropBox = { from: [number, number, number]; to: [number, number, number]; color: Rgb };
const box = (from: PropBox["from"], to: PropBox["to"], color: string): PropBox => ({ from, to, color: readColor(color)! });

const BOXES = {
	Phone: [box([-1.6, -3, -1], [1.6, -2.1, 5], COLORS.black), box([-1.3, -3.1, -0.4], [1.3, -3, 4.6], "#8fd0ff")],
	Mic: [box([-0.6, -1.8, -2.5], [0.6, -0.6, 4], "#26262b"), box([-1.2, -2.4, 4], [1.2, 0, 6.6], "#8d9199"), box([-0.7, -1.9, 3.2], [0.7, -0.5, 4], "#d8b04a")],
	Book: [box([-3, -3.4, -1], [3, -3, 7], "#7a2f38"), box([-3, -2, -1], [3, -1.6, 7], "#7a2f38"), box([-2.7, -3, -0.7], [2.7, -2, 6.7], COLORS.white)],
	Paper: [box([-3.4, -2.6, -1], [3.4, -2.3, 8], COLORS.white), ...[1, 2.5, 4, 5.5].map((z) => box([-2.4, -2.7, z], [2.4, -2.6, z + 0.5], "#9aa0aa"))],
	Cup: [box([-1.5, -3.2, 0], [1.5, -0.2, 3.6], "#e9e4da"), box([-1.1, -2.8, 3.6], [1.1, -0.6, 3.7], "#5a3620")],
	Sword: [box([-0.5, -1.6, -2.5], [0.5, -0.6, 2], "#5c3a20"), box([-2.2, -1.7, 2], [2.2, -0.5, 3], "#3a3a44"), box([-0.9, -1.4, 3], [0.9, -0.8, 17], "#cfd8e2")],
	Shovel: [box([-0.5, -1.6, -8], [0.5, -0.6, 10], "#7b5130"), box([-1.8, -1.8, 10], [1.8, -0.4, 15], "#9aa3ad")],
} as const satisfies Record<string, PropBox[]>;

export type PropName = keyof typeof BOXES;
export const PROPS = Object.keys(BOXES) as PropName[];
export const propBoxes = (name: PropName): readonly PropBox[] => BOXES[name];
