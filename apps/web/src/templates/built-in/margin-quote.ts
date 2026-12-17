import type { TemplateDefinition } from "../definition";
import { clip, kit, move, riseIn, TRAVEL, wipeIn } from "./kit";

const PLATE = "#F2F3EF", RED = "#C81D34", INK = "#111111";
const LENGTH = 6;

/** A sentence to read, each line on its own strip of paper, with who said it under it. */
export const marginQuote: TemplateDefinition = {
	id: "margin-quote",
	version: 1,
	group: "cards",
	name: { en: "Margin quote", id: "Kutipan tepi" },
	about: { en: "A sentence worth reading, with who said it", id: "Kalimat yang layak dibaca, dengan siapa yang bilang" },
	duration: LENGTH,
	in: 0.7,
	out: 0.4,
	fields: [
		{ id: "title", name: { en: "Quote", id: "Kutipan" }, text: { en: "We did not find the reef.\nThe reef found us.", id: "Bukan kami yang menemukan karang itu.\nKarang itu yang menemukan kami." }, fits: 140, set: [{ element: "title", param: "content" }] },
		{ id: "subtitle", name: { en: "Said by", id: "Kata siapa" }, text: { en: "Sari Wulandari", id: "Sari Wulandari" }, fits: 60, set: [{ element: "subtitle", param: "content" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "subtitle", param: "background.color" }, { element: "subtitle", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Plate", id: "Alas" }, set: [{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, tall, text } = kit(frame);
		const left = (tall ? 0.06 : 0.065) * W, width = (tall ? 0.78 : 0.64) * W;
		const title = text({
			id: "title", text: words.title, font: "Newsreader", color: INK, size: tall ? 0.072 : 0.066, lineHeight: 1.25,
			left, bottom: (tall ? 0.62 : 0.76) * H, width, lines: 5, box: { color: PLATE, x: 0.02, y: 0.004, shape: "line" },
		});
		const subtitle = text({
			id: "subtitle", text: words.subtitle, font: "Hanken Grotesk", bold: true, color: "#FFFFFF", size: tall ? 0.032 : 0.026,
			left, middle: (tall ? 0.645 : 0.805) * H, width, lines: 1, box: { color: RED, x: 0.014, y: 0.008 },
		});
		const fade = move("opacity", [LENGTH - 0.4, 1], [LENGTH, 0], "linear");
		return {
			overlay: [
				{ name: "subtitle", type: "text", elements: [clip(subtitle, LENGTH, riseIn(subtitle, 0.4, 0.7), fade)] },
				{ name: "title", type: "text", elements: [clip(title, LENGTH, wipeIn(0, 0.55, TRAVEL), fade)] },
			],
		};
	},
};
