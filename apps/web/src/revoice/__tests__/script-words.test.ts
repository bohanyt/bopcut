import { expect, spyOn, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import { scriptLines } from "@/agent/script-lines";
import { linesOfTake, takeNameWithLines } from "@/recording/script-store";
import { guessWords, textOfTake, wordsFromScript } from "../script-words";

const round = (words: { text: string; start: number; end: number }[]) => words.map(({ text, start, end }) => [text, Math.round(start * 100) / 100, Math.round(end * 100) / 100]);

test("a take says the lines it is named after", () => {
	const lines = scriptLines("A01. One two.\nA02. Three.\nB01a: Four five.");
	expect(linesOfTake(takeNameWithLines("Voice 3", "A01", "A02"))).toEqual(["A01", "A02"]);
	expect(textOfTake("Voice 1 · A02", lines)).toBe("Three.");
	expect(textOfTake("Voice 3 · A01–A02", lines)).toBe("One two. Three.");
	// The person went back a line while recording, or wrote the name in small letters.
	expect(textOfTake("Voice 3 · b01a–A02", lines)).toBe("Three. Four five.");
	expect(textOfTake("Voice 1 · A09", lines)).toBeNull();
	expect(textOfTake("Voice 1", lines)).toBeNull();
	expect(textOfTake("song · final mix", lines)).toBeNull();
});

test("a script that cannot be read gives no words, or is an error for who must know", async () => {
	const asked = spyOn(globalThis, "fetch").mockImplementation((async () => new Response("", { status: 500 })) as unknown as typeof fetch);
	try {
		const assets = [{ id: "a1", name: "Voice 1 · A01", type: "audio", duration: 2 } as MediaAsset];
		expect((await wordsFromScript({ projectId: "p", assets })).size).toBe(0);
		await expect(wordsFromScript({ projectId: "p", assets, mustRead: true })).rejects.toThrow("could not be read (500)");
	} finally {
		asked.mockRestore();
	}
});

test("the words fill the parts with sound, each as long as it is written", () => {
	// 4, 4 and 8 letters (and the gap after each): 5 + 5 of the first part, 9 of the second.
	expect(round(guessWords({ text: "abcd, efgh. ijklmnop!", sounds: [{ start: 0.5, end: 1.5 }, { start: 2, end: 2.9 }], duration: 4 })))
		.toEqual([["abcd,", 0.5, 1], ["efgh.", 1, 1.5], ["ijklmnop!", 2, 2.9]]);
	// Signs that nobody says are left out.
	expect(round(guessWords({ text: "abcd – efgh", sounds: [], duration: 2 }))).toEqual([["abcd", 0, 1], ["efgh", 1, 2]]);
	expect(guessWords({ text: "...", sounds: [], duration: 2 })).toEqual([]);
});

test("the key that started or stopped the take is no word, and a part too short for one is passed over", () => {
	const line = { start: 0.5, end: 1.5 };
	expect(round(guessWords({ text: "abcd efgh", sounds: [{ start: 0, end: 0.1 }, line, { start: 1.9, end: 2 }], duration: 2 }))).toEqual([["abcd", 0.5, 1], ["efgh", 1, 1.5]]);
	expect(round(guessWords({ text: "abcdefgh ijklmnop", sounds: [{ start: 0, end: 1 }, { start: 1.2, end: 1.3 }, { start: 2, end: 3 }], duration: 3 })))
		.toEqual([["abcdefgh", 0, 1], ["ijklmnop", 2, 3]]);
});
