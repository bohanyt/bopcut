import { expect, test } from "bun:test";
import { TICKS_PER_SECOND } from "@/wasm";
import { playheadAriaValue } from "@/timeline/controllers/playhead-controller";

test("the playhead slider reads seconds, not internal ticks", async () => {
	expect(playheadAriaValue(0)).toBe("0");
	expect(playheadAriaValue(2.5 * TICKS_PER_SECOND)).toBe("2.5");
	expect(playheadAriaValue(Math.round((61 + 1 / 3) * TICKS_PER_SECOND))).toBe("61.33");
	const playhead = await Bun.file(new URL("./timeline-playhead.tsx", import.meta.url)).text();
	expect(playhead).toContain("aria-valuemax={Number(playheadAriaValue(duration))}");
	expect(playhead).toContain("aria-valuenow={Number(playheadAriaValue(currentTime))}");
	expect(playhead).toContain('aria-valuetext={t("timeline.playheadAt"');
});

test("the ruler is not a second slider that never moves", async () => {
	const ruler = await Bun.file(new URL("./timeline-ruler.tsx", import.meta.url)).text();
	expect(ruler).not.toContain('role="slider"');
	expect(ruler).not.toContain("aria-valuenow={0}");
});
