import { describe, expect, test } from "bun:test";
import { fittedCaption } from "@/text/caption";
import type { SceneTracks, TextElement } from "@/timeline/types";
import { glossaryCaptionUpdates, highlightCueKeywords, highlightKeywords } from "./glossary-captions";

const keywords = [["gta", "vi"], ["gokil"]];

describe("glossary keywords in captions", () => {
	test("highlights each keyword word, keeps highlights already set, and says when there was nothing new", () => {
		const words = [{ text: "Main" }, { text: "GTA", highlight: true }, { text: "VI," }, { text: "gokil!" }];
		expect(highlightKeywords({ words, keywords })?.map(({ highlight }) => highlight === true)).toEqual([false, true, true, true]);
		expect(highlightKeywords({ words: [{ text: "GTA", highlight: true }, { text: "VI", highlight: true }], keywords })).toBeNull();
		expect(highlightKeywords({ words: [{ text: "Main", highlight: true }, { text: "aja" }], keywords })).toBeNull();
	});

	test("captions about to be made get their keywords; one without word times gets even ones", () => {
		const timed = { startTime: 0, duration: 1, text: "gokil banget", words: [{ text: "gokil", start: 0, end: 0.3 }, { text: "banget", start: 0.3, end: 1 }] };
		const untimed = { startTime: 1, duration: 2, text: "main GTA VI" };
		const plain = { startTime: 3, duration: 1, text: "biasa aja" };
		const [first, second, third] = highlightCueKeywords({ cues: [timed, untimed, plain], keywords });
		expect(first.words).toEqual([{ text: "gokil", start: 0, end: 0.3, highlight: true }, { text: "banget", start: 0.3, end: 1 }]);
		expect(second.words?.map(({ text, start, highlight }) => [text, start, highlight === true])).toEqual([["main", 0, false], ["GTA", 2 / 3, true], ["VI", 4 / 3, true]]);
		expect(third).toBe(plain);
		expect(highlightCueKeywords({ cues: [untimed], keywords: [] })[0]).toBe(untimed);
	});

	test("a caption shortened past its words keeps their highlights on the even times it falls back to", () => {
		const caption = fittedCaption({ text: "main gokil", duration: 1, words: [{ text: "main", start: 0, end: 1 }, { text: "gokil", start: 1, end: 2, highlight: true }] });
		expect(caption.words).toEqual([
			{ text: "main", start: 0, end: 0.5, approximate: true },
			{ text: "gokil", start: 0.5, end: 1, approximate: true, highlight: true },
		]);
	});

	test("the timeline's captions get keywords without changing their text; locked clips and clips without words are left alone", () => {
		const element = (id: string, content: string, extra: Partial<TextElement> = {}) => ({
			id, type: "text", params: { content }, ...extra,
			caption: { approximate: false, words: content.split(" ").map((text, index) => ({ text, start: index, end: index + 1 })) },
		}) as unknown as TextElement;
		const params = { content: "main gokil" };
		const tracks = { main: { elements: [] }, audio: [], overlay: [
			{ id: "t1", type: "text", elements: [{ ...element("a", "main gokil"), params }, element("b", "gokil", { locked: true }), { ...element("c", "gokil"), caption: undefined }, element("d", "biasa aja")] },
			{ id: "t2", type: "text", locked: true, elements: [element("e", "gokil")] },
		] } as unknown as SceneTracks;
		const updates = glossaryCaptionUpdates({ tracks, fixes: [], keywords });
		expect(updates.map(({ elementId }) => elementId)).toEqual(["a"]);
		expect(updates[0].patch.params).toBe(params);
		expect((updates[0].patch as Partial<TextElement>).caption?.words.map((word) => word.highlight === true)).toEqual([false, true]);
		expect(glossaryCaptionUpdates({ tracks, fixes: [] })).toEqual([]);
	});
});
