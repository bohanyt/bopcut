import type { ColorCube } from "@/effects/lut/cube";

const STEPS = 9;
let sample: ColorCube | null = null;

/** The look on the LUT effect's card, where no LUT is chosen yet: cool shadows and warm lights. */
export function sampleLut(): ColorCube {
	if (!sample) {
		const values = new Float32Array(STEPS ** 3 * 4);
		for (let index = 0; index < STEPS ** 3; index++) {
			const color = [index % STEPS, Math.floor(index / STEPS) % STEPS, Math.floor(index / STEPS ** 2)].map((step) => step / (STEPS - 1));
			const light = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
			const toward = [0.22, 0.03, -0.2].map((tint, channel) => color[channel] + tint * (light - 0.45));
			for (const [channel, value] of toward.entries()) values[index * 4 + channel] = Math.min(1, Math.max(0, value));
		}
		sample = { kind: "3d", steps: STEPS, start: [0, 0, 0], end: [1, 1, 1], values };
	}
	return sample;
}
