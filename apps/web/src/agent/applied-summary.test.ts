import { describe, expect, test } from "bun:test";
import { createTranslator } from "@/i18n/translate";
import type { CompoundElement, SceneTracks } from "@/timeline";
import { scene, t } from "@/timeline/__tests__/compound-fixtures";
import { appliedSummary, changedOutOfView, unchangedSummary } from "./applied-summary";

const en = createTranslator("en");
const id = createTranslator("id");

describe("the line under an applied draft's toast", () => {
	test("says the changes are selected only when they are", () => {
		expect(appliedSummary({ count: 3, failed: 0, selected: true, scene: null }, en)).toBe("3 changes applied · changed items selected · Ctrl+Z to undo");
		expect(appliedSummary({ count: 2, failed: 1, selected: true, scene: null }, en)).toBe("2 changes applied and 1 failed · changed items selected · Ctrl+Z to undo");
		// Only removals: nothing is left to select.
		expect(appliedSummary({ count: 1, failed: 0, selected: false, scene: null }, en)).toBe("1 changes applied · Ctrl+Z to undo");
		expect(appliedSummary({ count: 1, failed: 2, selected: false, scene: null }, en)).toBe("1 changes applied and 2 failed · Ctrl+Z to undo");
	});

	test("a draft for a scene that is not open names that scene and how to see the changes", () => {
		expect(appliedSummary({ count: 4, failed: 0, selected: false, scene: "Intro" }, en)).toBe("4 changes applied in Intro · open that scene to see them · Ctrl+Z to undo");
		expect(appliedSummary({ count: 4, failed: 1, selected: false, scene: "Intro" }, en)).toBe("4 changes applied in Intro and 1 failed · open that scene to see them · Ctrl+Z to undo");
		expect(appliedSummary({ count: 4, failed: 0, selected: false, scene: "Intro" }, id)).toBe("4 perubahan diterapkan di Intro · buka scene itu untuk melihatnya · Ctrl+Z untuk Undo");
		for (const text of [
			appliedSummary({ count: 4, failed: 0, selected: false, scene: "Intro" }, en),
			appliedSummary({ count: 4, failed: 1, selected: false, scene: null }, id),
		]) {
			expect(text).not.toContain("selected");
			expect(text).not.toContain("dipilih");
		}
	});

	test("the changes stay marked selected when something on the open timeline is, wherever else they went", () => {
		expect(appliedSummary({ count: 2, failed: 0, selected: true, scene: "Intro" }, en)).toBe("2 changes applied · changed items selected · Ctrl+Z to undo");
		expect(appliedSummary({ count: 1, failed: 0, selected: false, scene: null }, id)).toBe("1 perubahan diterapkan · Ctrl+Z untuk Undo");
	});
});

test("a draft that left the timeline as it was does not offer Undo: that would take back the person's own step", () => {
	expect(unchangedSummary(0, en)).toBe("Nothing on the timeline changed");
	expect(unchangedSummary(1, id)).toBe("Timeline tidak berubah · 1 gagal");
});

describe("whether a draft's changes are out of view", () => {
	// Two Mixes; "main" holds a compound clip whose content is the scene "inner".
	const tracks = (elements: CompoundElement[] = []): SceneTracks => ({
		overlay: [],
		main: { id: "m", name: "Main", type: "video", muted: false, hidden: false, elements },
		audio: [],
	});
	const compound = { id: "c", type: "compound", name: "c", sceneId: "inner", startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: {} } as unknown as CompoundElement;
	const scenes = [scene("main", tracks([compound])), scene("inner", tracks()), scene("other", tracks())];
	const out = (openSceneId: string, changedSceneIds: string[]) => changedOutOfView({ scenes, openSceneId, changedSceneIds });

	test("changes in the open scene, or inside a compound clip on it, are in view", () => {
		expect(out("main", ["main"])).toBe(false);
		expect(out("main", ["inner"])).toBe(false);
		expect(out("inner", ["inner", "main"])).toBe(false);
		expect(out("main", [])).toBe(false);
	});

	test("changes only to another Mix, or to the Mix around the open compound clip, are not", () => {
		expect(out("main", ["other"])).toBe(true);
		expect(out("inner", ["main"])).toBe(true);
		expect(out("inner", ["other"])).toBe(true);
	});
});
