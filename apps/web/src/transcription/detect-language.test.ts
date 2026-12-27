import { expect, test } from "bun:test";
import { likeliestLanguage, loudestWindows } from "./detect-language";

const languages = { "<|en|>": 1, "<|id|>": 2, "<|ms|>": 3 };
const answer = (en: number, id: number, ms: number) => [99, en, id, ms, 99];

test("the likeliest language over every window heard, whatever other tokens score", () => {
	expect(likeliestLanguage({ logits: [answer(1, 6, 2)], languages })).toBe("id");
	// One window with an English song does not outvote two windows of speech.
	expect(likeliestLanguage({ logits: [answer(9, 1, 1), answer(1, 8, 2), answer(1, 7, 2)], languages })).toBe("id");
	expect(likeliestLanguage({ logits: [], languages })).toBeNull();
	expect(likeliestLanguage({ logits: [answer(1, 1, 1)], languages: {} })).toBeNull();
	expect(likeliestLanguage({ logits: [answer(Number.NaN, 1, 1)], languages })).toBeNull();
});

test("the page's language wins a near tie, and never over a clear answer", () => {
	const near = [answer(0, 5, 5.5)];
	expect(likeliestLanguage({ logits: near, languages })).toBe("ms");
	expect(likeliestLanguage({ logits: near, languages, own: "id" })).toBe("id");
	expect(likeliestLanguage({ logits: [answer(8, 5, 1)], languages, own: "id" })).toBe("en");
	expect(likeliestLanguage({ logits: near, languages, own: "xx" })).toBe("ms");
});

test("a long recording is heard at its loudest windows, a short one whole", () => {
	const audio = new Float32Array(40);
	audio.fill(0.5, 10, 20);
	audio.fill(0.9, 30, 40);
	const heard = loudestWindows([audio], { count: 2, size: 10 });
	expect(heard.map((window) => [window.byteOffset / 4, window.length])).toEqual([[30, 10], [10, 10]]);
	// Over several parts, the loudest of them all.
	expect(loudestWindows([audio.subarray(0, 12), audio.subarray(25, 40)], { count: 1, size: 10 }).map((window) => [window.byteOffset / 4, window.length])).toEqual([[25, 10]]);
	expect(loudestWindows([audio.subarray(0, 5)], { count: 3, size: 10 }).map(({ length }) => length)).toEqual([5]);
	expect(loudestWindows([new Float32Array(0)]).map(({ length }) => length)).toEqual([0]);
});
