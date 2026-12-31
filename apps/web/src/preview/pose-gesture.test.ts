import { expect, test } from "bun:test";
import { boxOf, takesPress } from "./pose-gesture";

const FRAME = { width: 1080, height: 1920 };
const box = (left: number, top: number, right: number, bottom: number) => boxOf([{ x: left, y: top }, { x: right, y: bottom }], FRAME);

test("a clip in front of a posed model keeps its press, unless it covers all of the model that is in the frame", () => {
	const model = box(0, 420, 1080, 1500);
	expect(takesPress(box(200, 1200, 880, 1400), model)).toBe(true);
	expect(takesPress(box(0, 0, 1080, 1920), model)).toBe(false);
	// Moved aside, the model reaches past the frame: a picture over the whole frame still covers what is seen of it.
	expect(takesPress(box(0, 0, 1080, 1920), box(300, 420, 1380, 1500))).toBe(false);
	expect(takesPress(box(0, 0, 1080, 900), box(300, 420, 1380, 1500))).toBe(true);
});
