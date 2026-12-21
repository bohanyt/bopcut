import { expect, test } from "bun:test";
import { exportFileName } from "./index";

test("an export's file name says its size, so two sizes of one project are told apart", () => {
	const vertical = { width: 1080, height: 1920 };
	expect(exportFileName({ project: "Speed rage", canvas: vertical, extension: ".mp4" })).toBe("Speed rage 1080p.mp4");
	expect(exportFileName({ project: "Speed rage", canvas: vertical, size: 1440, extension: ".mp4" })).toBe("Speed rage 1440p.mp4");
	expect(exportFileName({ project: "Speed rage", canvas: vertical, size: 2160, extension: ".webm" })).toBe("Speed rage 4K.webm");
	expect(exportFileName({ project: "Podcast", canvas: { width: 1280, height: 720 }, extension: ".mp4" })).toBe("Podcast 720p.mp4");
	// Named as the size choice, also when an odd canvas rounds the written size a little.
	expect(exportFileName({ project: "Odd", canvas: { width: 854, height: 720 }, size: 1080, extension: ".mp4" })).toBe("Odd 1080p.mp4");
	// Another Mix of the project is told apart from the main one.
	expect(exportFileName({ project: "Speed rage", mix: "Short", canvas: vertical, extension: ".mp4" })).toBe("Speed rage - Short 1080p.mp4");
	expect(exportFileName({ project: "Clip 1080p", canvas: vertical, extension: ".mp4" })).toBe("Clip 1080p.mp4");
	// A part says which, and a sound has no size.
	expect(exportFileName({ project: "Podcast", part: "0m03s-0m06s", canvas: vertical, extension: ".mp4" })).toBe("Podcast - 0m03s-0m06s 1080p.mp4");
	expect(exportFileName({ project: "Podcast", mix: "Short", extension: ".wav" })).toBe("Podcast - Short.wav");
});
