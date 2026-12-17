import type { TemplateDefinition } from "../definition";
import { clip, key, kit, move, riseIn, TRAVEL, wipeIn } from "./kit";

const PLATE = "#F2F3EF", RED = "#C81D34", INK = "#111111";
const LENGTH = 4;

/** Paper over the whole picture, a red rule that runs out of the frame and a very large title under it. */
export const marginTitle: TemplateDefinition = {
	id: "margin-title",
	version: 1,
	group: "titles",
	name: { en: "Margin title", id: "Judul tepi" },
	about: { en: "A calm opening title over the whole picture", id: "Judul pembuka yang tenang, satu layar penuh" },
	duration: LENGTH,
	in: 0.9,
	out: 0.5,
	fields: [
		{ id: "title", name: { en: "Title", id: "Judul" }, text: { en: "The island that waits", id: "Pulau yang menunggu" }, fits: 36, set: [{ element: "title", param: "content" }] },
		{ id: "label", name: { en: "Label", id: "Label" }, text: { en: "Part one", id: "Bagian satu" }, fits: 50, set: [{ element: "label", param: "content" }] },
		{ id: "subtitle", name: { en: "Subtitle", id: "Subjudul" }, text: { en: "A film by Sari Wulandari", id: "Film oleh Sari Wulandari" }, fits: 70, set: [{ element: "subtitle", param: "content" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "rule", param: "fill" }, { element: "label", param: "color" }] },
		{ id: "paper", name: { en: "Background", id: "Latar" }, set: [{ element: "plate", param: "fill" }, { element: "title", param: "color", as: "ink" }, { element: "subtitle", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text, plate } = kit(frame);
		const left = 0.08 * W, width = 0.8 * W;
		const paper = plate("plate", PLATE, { left: 0, top: 0, width: W, height: H });
		const rule = plate("rule", RED, { left, top: (tall ? 0.24 : 0.26) * H, width: W - left, height: 0.01 * u });
		const label = text({ id: "label", text: words.label, font: "Hanken Grotesk", bold: true, color: RED, size: tall ? 0.032 : 0.026, left, middle: (tall ? 0.218 : 0.215) * H, width, lines: 1 });
		const title = text({ id: "title", text: words.title, font: "Newsreader", color: INK, size: tall ? 0.14 : 0.15, lineHeight: 1, left, top: (tall ? 0.27 : 0.31) * H, width, lines: 3 });
		const subtitle = text({ id: "subtitle", text: words.subtitle, font: "Hanken Grotesk", bold: true, color: INK, size: tall ? 0.038 : 0.034, left, middle: (tall ? 0.74 : 0.89) * H, width, lines: 1 });
		const Y = "transform.positionY", out = LENGTH - 0.5;
		const leave = (y: number) => move(Y, [out, y], [LENGTH, y - H], TRAVEL);
		const fade = move("opacity", [0.6, 0], [0.8, 1], "linear");
		return {
			overlay: [
				{ name: "label", type: "text", elements: [clip(label, LENGTH, fade, leave(label.y))] },
				{ name: "subtitle", type: "text", elements: [clip(subtitle, LENGTH, fade, leave(subtitle.y))] },
				{ name: "title", type: "text", elements: [clip(title, LENGTH, riseIn(title, 0.35, 0.9), leave(title.y))] },
				{ name: "rule", type: "graphic", elements: [clip(rule, LENGTH, wipeIn(0.3, 0.8), leave(rule.y))] },
				{ name: "plate", type: "graphic", elements: [clip(paper, LENGTH, { keyframes: [key(Y, 0, H, TRAVEL), key(Y, 0.45, 0)] }, leave(0))] },
			],
		};
	},
};
