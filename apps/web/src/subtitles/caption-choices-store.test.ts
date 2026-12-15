import { expect, test } from "bun:test";
import { DEFAULT_WORDS_PER_CAPTION } from "@/transcription/caption-defaults";
import { buildCaptionChunks } from "@/transcription/caption";
import { wordsToCues } from "@/transcription/service-captions";
import { createCaptionChoicesStore, readCaptionStyle, readWordsPerCaption, WORDS_PER_CAPTION_CHOICES } from "./caption-choices-store";

function memoryStorage() {
	const entries = new Map<string, string>();
	return {
		entries,
		getItem: (key: string) => entries.get(key) ?? null,
		setItem: (key: string, value: string) => { entries.set(key, value); },
		removeItem: (key: string) => { entries.delete(key); },
	};
}

test("words per caption starts at the default, is kept after a reload, and writes nothing until changed (#1453)", () => {
	const storage = memoryStorage();
	const store = createCaptionChoicesStore(() => storage);
	expect(store.getState().wordsPerCaption).toBe(DEFAULT_WORDS_PER_CAPTION);
	expect(storage.entries.size).toBe(0);
	store.getState().setWordsPerCaption(DEFAULT_WORDS_PER_CAPTION);
	expect(storage.entries.size).toBe(0);
	store.getState().setWordsPerCaption(1);
	expect(JSON.parse(storage.entries.get("caption-choices") ?? "{}").state).toEqual({ wordsPerCaption: 1, captionStyle: null });
	expect(createCaptionChoicesStore(() => storage).getState().wordsPerCaption).toBe(1);
});

test("a count bopcut does not offer reads as the default (#1453)", () => {
	expect(WORDS_PER_CAPTION_CHOICES).toEqual([1, 2, 3, 4, 5, 6]);
	for (const saved of [null, "x", {}, { wordsPerCaption: 0 }, { wordsPerCaption: 7 }, { wordsPerCaption: 2.5 }, { wordsPerCaption: "2" }]) {
		expect(readWordsPerCaption(saved)).toBe(DEFAULT_WORDS_PER_CAPTION);
	}
	expect(readWordsPerCaption({ wordsPerCaption: 6 })).toBe(6);
	const storage = memoryStorage();
	storage.entries.set("caption-choices", JSON.stringify({ state: { wordsPerCaption: 40 }, version: 1 }));
	expect(createCaptionChoicesStore(() => storage).getState().wordsPerCaption).toBe(DEFAULT_WORDS_PER_CAPTION);
	const store = createCaptionChoicesStore(() => memoryStorage());
	store.getState().setWordsPerCaption(9);
	expect(store.getState().wordsPerCaption).toBe(DEFAULT_WORDS_PER_CAPTION);
});

test("the Captions panel offers the count and makes captions with it, from words and from segments (#1453)", async () => {
	const words = ["satu", "dua", "tiga", "empat"].map((text, index) => ({ text, start: index * 0.3, end: index * 0.3 + 0.25 }));
	expect(wordsToCues(words, { wordsPerCue: 1 }).map(({ text }) => text)).toEqual(["satu", "dua", "tiga", "empat"]);
	expect(buildCaptionChunks({ segments: [{ text: "satu dua tiga empat", start: 0, end: 1.2 }], wordsPerChunk: 2 }).map(({ text }) => text))
		.toEqual(["satu dua", "tiga empat"]);
	// A count below one still moves on, one word at a time.
	expect(buildCaptionChunks({ segments: [{ text: "satu dua", start: 0, end: 1 }], wordsPerChunk: 0 }).map(({ text }) => text)).toEqual(["satu", "dua"]);
	const source = (await Bun.file(new URL("./components/assets-view.tsx", import.meta.url)).text()).replace(/\r\n/g, "\n");
	expect(source).toContain("wordsToCues(words, { wordsPerCue: useCaptionChoicesStore.getState().wordsPerCaption })");
	expect(source).toContain("buildCaptionChunks({ segments, wordsPerChunk: useCaptionChoicesStore.getState().wordsPerCaption })");
	expect(source).toContain('<SectionField label={t("captions.wordsPerCaption")}>');
	expect(source).toContain("onValueChange={(value) => setWordsPerCaption(Number(value))}");
});

test("the caption style starts as the default, is kept after a reload, and writes nothing until changed (#1723)", () => {
	const storage = memoryStorage();
	const store = createCaptionChoicesStore(() => storage);
	expect(store.getState().captionStyle).toBeNull();
	store.getState().setCaptionStyle(null);
	store.getState().setCaptionStyle("  ");
	expect(storage.entries.size).toBe(0);
	store.getState().setCaptionStyle("Loud");
	expect(JSON.parse(storage.entries.get("caption-choices") ?? "{}").state).toEqual({ wordsPerCaption: DEFAULT_WORDS_PER_CAPTION, captionStyle: "Loud" });
	expect(createCaptionChoicesStore(() => storage).getState().captionStyle).toBe("Loud");
	// Saved before there was a caption style, or not a name: the default.
	for (const saved of [null, {}, { wordsPerCaption: 2 }, { captionStyle: 3 }, { captionStyle: "" }]) expect(readCaptionStyle(saved)).toBeNull();
});
