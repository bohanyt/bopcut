import { describe, expect, test } from "bun:test";
import { GAIN_STEPS, gainTable, hdrTransfer, lightOf, lightOfCode, shownLight } from "./hdr-tone";

const coded = (light: number) => (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);
/** What a browser that shows `share` of the light up to paper white, and squeezes the rest, makes of a gray ramp. */
const rampOf = (transfer: "hlg" | "pq", shown: (light: number) => number) =>
	Array.from({ length: 220 }, (_, gray) => ({ light: lightOf(transfer, gray / 219), code: Math.round(coded(Math.min(1, shown(lightOf(transfer, gray / 219)))) * 255) / 255 }));

describe("the light HDR video stands for", () => {
	test("paper white and the brightest light, in both kinds of HDR", () => {
		// BT.2408: 203 nits are 75 % of an HLG signal and 58 % of a PQ signal.
		expect(lightOf("hlg", 0.75)).toBeCloseTo(1, 2);
		expect(lightOf("pq", 0.5806)).toBeCloseTo(1, 2);
		expect(lightOf("hlg", 1)).toBeCloseTo(1000 / 203, 3);
		expect(lightOf("pq", 1)).toBeCloseTo(10_000 / 203, 3);
		expect([lightOf("hlg", 0), lightOf("pq", 0)]).toEqual([0, 0]);
	});

	test("only HLG and PQ are HDR", () => {
		expect(["hlg", "pq", "bt709", "iec61966-2-1", null, undefined].map(hdrTransfer)).toEqual(["hlg", "pq", null, null, null, null]);
	});

	test("is shown as it is in the middle, paper a little under white, highlights apart up to white", () => {
		expect([0, 0.1, 0.5, 0.6].map(shownLight)).toEqual([0, 0.1, 0.5, 0.6]);
		expect(Math.round(coded(shownLight(1)) * 255)).toBe(231);
		expect(shownLight(1000 / 203)).toBeCloseTo(1, 6);
		expect(shownLight(50)).toBeCloseTo(1, 6);
		const rising = Array.from({ length: 100 }, (_, at) => shownLight(at / 20));
		expect(rising.every((light, at) => at === 0 || light > rising[at - 1])).toBe(true);
	});
});

describe("how much brighter a browser's picture is made", () => {
	/** The light shown for a gray of this light once its browser's picture is brightened. */
	const corrected = (gains: Float32Array, shown: number) => shown * gains[Math.round(coded(shown) * (GAIN_STEPS - 1))];

	test("whatever the browser did to the light is undone", () => {
		const browsers = {
			half: (light: number) => (light <= 1 ? light / 2 : 0.5 + (0.5 * (light - 1)) / 3.93),
			squeezed: (light: number) => (light * (1 + light / 24)) / (1 + light),
			clipped: (light: number) => light,
		};
		for (const transfer of ["hlg", "pq"] as const) {
			for (const [name, shown] of Object.entries(browsers)) {
				const gains = gainTable(rampOf(transfer, shown))!;
				for (const light of [0.02, 0.1, 0.3, 0.6, 0.95]) {
					expect([name, light, Math.abs(coded(corrected(gains, shown(light))) - coded(shownLight(light))) < 0.02]).toEqual([name, light, true]);
				}
			}
		}
	});

	test("the darkest values take the gain of those that can be measured, and every value has one", () => {
		const gains = gainTable(rampOf("hlg", (light) => light / 2))!;
		expect(gains).toHaveLength(GAIN_STEPS);
		expect(gains[0]).toBe(gains[20]);
		expect(gains[0]).toBeGreaterThan(1.8);
		expect(gains[0]).toBeLessThan(2.2);
		expect([...gains].every((gain) => Number.isFinite(gain) && gain > 0)).toBe(true);
	});

	test("a picture that tells nothing is left alone", () => {
		expect(gainTable(rampOf("pq", () => 0))).toBeNull();
		expect(gainTable(rampOf("pq", () => lightOfCode(0.3)))).toBeNull();
		expect(gainTable([])).toBeNull();
	});
});
