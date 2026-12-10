import { describe, expect, test } from "bun:test";
import { createTranslator } from "@/i18n/translate";
import { appliedSummary } from "./applied-summary";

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
});
