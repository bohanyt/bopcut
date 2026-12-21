import { expect, test } from "bun:test";
import { getRaisedProjectFpsForImportedMedia } from "@/fps/utils";
import { finalPicture, lightVersionOf, markLight, readLightVersion } from "./light-version";

const url = "https://youtu.be/abc";

test("a stored mark is read as it was written; anything else is none", () => {
	const mark = { url, larger: { width: 1920, height: 1080, fps: 60 }, stopped: true as const };
	expect(readLightVersion(mark)).toEqual(mark);
	expect(readLightVersion({ url, larger: { width: 1080, height: 1920 }, stopped: "yes", more: 1 })).toEqual({ url, larger: { width: 1080, height: 1920 } });
	for (const broken of [undefined, null, "x", {}, { url }, { url: "file:///x", larger: { width: 1, height: 1 } }, { url, larger: { width: 0, height: 1080 } }, { url, larger: { width: 1920, height: Number.NaN } }]) {
		expect(readLightVersion(broken)).toBeUndefined();
	}
});

test("a fetched file carries its mark until it is imported", () => {
	const file = new File(["x"], "a.mp4"), light = { url, larger: { width: 1920, height: 1080 } };
	expect(lightVersionOf(file)).toBeUndefined();
	markLight(file, light);
	expect(lightVersionOf(file)).toBe(light);
});

test("a project is set up for the full version from the start", () => {
	const light = { url, larger: { width: 1920, height: 1080, fps: 60 } };
	expect(finalPicture({ width: 640, height: 360, fps: 30, light })).toEqual({ width: 1920, height: 1080, fps: 60 });
	expect(finalPicture({ width: 640, height: 360, fps: 30, light: { url, larger: { width: 1920, height: 1080 } } })).toEqual({ width: 1920, height: 1080, fps: 30 });
	expect(finalPicture({ width: 640, height: 360, fps: 30 })).toEqual({ width: 640, height: 360, fps: 30 });
	const thirty = { numerator: 30, denominator: 1 };
	expect(getRaisedProjectFpsForImportedMedia({ currentFps: thirty, importedAssets: [{ type: "video", fps: 30, light }] })).toEqual({ numerator: 60, denominator: 1 });
	expect(getRaisedProjectFpsForImportedMedia({ currentFps: thirty, importedAssets: [{ type: "video", fps: 30 }] })).toBeNull();
});
