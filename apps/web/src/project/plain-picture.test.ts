import { expect, test } from "bun:test";
import { isOneColor } from "./plain-picture";

const picture = (count: number, [r, g, b] = [0, 0, 0]) => Uint8ClampedArray.from({ length: count * 4 }, (_, i) => [r, g, b, 255][i % 4]);

test("a picture of one color shows nothing, a few pixels of a word do", () => {
	expect(isOneColor(picture(100))).toBe(true);
	expect(isOneColor(picture(100, [250, 240, 230]))).toBe(true);
	const noisy = picture(100);
	noisy[40] = 4;
	expect(isOneColor(noisy)).toBe(true);
	const word = picture(100);
	word.set([90, 90, 90], 200);
	expect(isOneColor(word)).toBe(false);
});
