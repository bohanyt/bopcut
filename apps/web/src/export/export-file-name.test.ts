import { expect, test } from "bun:test";
import { exportFileName } from "./index";

test("an export's file name says its size, so two sizes of one project are told apart", () => {
	const vertical = { width: 1080, height: 1920 };
	expect(exportFileName({ project: "Speed rage", canvas: vertical, extension: ".mp4" })).toBe("Speed rage 1080p.mp4");
	expect(exportFileName({ project: "Speed rage", canvas: vertical, size: 1440, extension: ".mp4" })).toBe("Speed rage 1440p.mp4");
	expect(exportFileName({ project: "Speed rage", canvas: vertical, size: 2160, extension: ".webm" })).toBe("Speed rage 4K.webm");
	expect(exportFileName({ project: "Podcast", canvas: { width: 1280, height: 720 }, extension: ".mp4" })).toBe("Podcast 720p.mp4");
});
