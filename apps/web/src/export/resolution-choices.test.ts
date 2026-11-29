import { describe, expect, test } from "bun:test";
import { exportResolutionChoices } from "@/export";

describe("export resolutions", () => {
	test("sizes above the canvas, with the video size each gives", () => {
		expect(exportResolutionChoices({ width: 1920, height: 1080 })).toEqual([
			{ size: 1440, label: "1440p", width: 2560, height: 1440 },
			{ size: 2160, label: "4K", width: 3840, height: 2160 },
		]);
		// A vertical canvas grows along its shorter side too.
		expect(exportResolutionChoices({ width: 1080, height: 1920 })[0]).toEqual({ size: 1440, label: "1440p", width: 1440, height: 2560 });
		expect(exportResolutionChoices({ width: 1280, height: 720 }).map(({ size }) => size)).toEqual([1080, 1440, 2160]);
		expect(exportResolutionChoices({ width: 3840, height: 2160 })).toEqual([]);
	});

	test("the popover offers them and sends the chosen size", async () => {
		const source = await Bun.file(new URL("../components/editor/export-button.tsx", import.meta.url)).text();
		expect(source).toContain("exportResolutionChoices(canvas)");
		expect(source).toContain("...(size ? { size } : {})");
		expect(source).toContain('t("export.resolutionLarger"');
	});
});
