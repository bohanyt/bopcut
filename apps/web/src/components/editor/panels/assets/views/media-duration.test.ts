import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { formatDuration } from "./media-duration";

const shown = (duration: number) => formatDuration({ duration });

test("a take shorter than a second shows tenths instead of 0:00", () => {
	// 14 frames at 30 fps.
	expect(shown(14 / 30)).toBe("0:00.4");
	expect(shown(0.99)).toBe("0:00.9");
	expect(shown(0.02)).toBe("0:00.1");
});

test("a second or more shows minutes and seconds", () => {
	expect(shown(1)).toBe("0:01");
	expect(shown(59.9)).toBe("0:59");
	expect(shown(61)).toBe("1:01");
	expect(shown(3725)).toBe("62:05");
});

test("the assets view uses the shared formatter", () => {
	const source = readFileSync(new URL("./assets.tsx", import.meta.url), "utf8");
	expect(source).toContain('import { formatDuration } from "./media-duration";');
	expect(source).not.toContain("function formatDuration");
});

test("a video card's length sits bottom left, clear of the + at bottom right that a phone always shows", () => {
	const badge = readFileSync(new URL("./assets.tsx", import.meta.url), "utf8").match(/<div className="([^"]*)" data-media-duration>/)?.[1] ?? "";
	const plus = readFileSync(new URL("../draggable-item.tsx", import.meta.url), "utf8").match(/"bg-background [^"]*absolute ([^"]*)"/)?.[1] ?? "";
	expect(badge.split(" ")).toEqual(expect.arrayContaining(["bottom-1", "left-1"]));
	expect(badge).not.toContain("right-");
	expect(plus.split(" ")).toEqual(expect.arrayContaining(["right-2", "bottom-2"]));
});
