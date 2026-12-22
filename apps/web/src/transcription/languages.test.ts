import { expect, test } from "bun:test";
import { isRecognizerLanguage, recognizerLanguages } from "./languages";

test("the recognizer's languages have names in the page's language, that language first", () => {
	const names = (locale: string) => recognizerLanguages(locale).map(({ name }) => name);
	expect(names("id").slice(0, 2)).toEqual(["Indonesia", "Arab"]);
	expect(names("en")[0]).toBe("English");
	expect(names("en")).toContain("Indonesian");
	expect(new Set(recognizerLanguages("en").map(({ code }) => code)).size).toBe(names("en").length);
	// Offered before, and still.
	for (const code of ["en", "es", "it", "fr", "de", "pt", "ru", "ja", "zh"]) expect(isRecognizerLanguage(code)).toBe(true);
	expect(isRecognizerLanguage("auto")).toBe(false);
});
