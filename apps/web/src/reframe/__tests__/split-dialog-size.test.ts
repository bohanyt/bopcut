import { expect, test } from "bun:test";

const { pictureWidth } = await import("../components/split-layout-dialog");

test("the facecam picture is at most half the window high, whatever the source's shape, so the dialog's buttons stay in view", () => {
	const height = (aspect: number) => {
		const match = /^min\(100%, ([\d.]+)vh\)$/.exec(pictureWidth(aspect));
		if (!match) throw new Error(pictureWidth(aspect));
		return Number(match[1]) / aspect;
	};
	// 9:16 phone video, 16:9 game capture, a square clip and an ultrawide one.
	for (const aspect of [9 / 16, 16 / 9, 1, 21 / 9]) expect(height(aspect)).toBeCloseTo(50, 0);
	expect(pictureWidth(9 / 16)).toBe("min(100%, 28.13vh)");
});
