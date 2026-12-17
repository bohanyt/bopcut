import type { TemplateDefinition } from "../definition";
import { clip, kit, riseIn, wipeIn, wipeOut } from "./kit";

const PLATE = "#F2F3EF", RED = "#C81D34", INK = "#111111";
const LENGTH = 5;

/** A name on a paper plate, with the role on a red tab across its lower edge. */
export const marginName: TemplateDefinition = {
	id: "margin-name",
	version: 1,
	group: "names",
	name: { en: "Margin name", id: "Nama tepi" },
	about: { en: "A person's name and role, when they first appear", id: "Nama dan peran seseorang, saat pertama muncul" },
	duration: LENGTH,
	in: 0.7,
	out: 0.4,
	fields: [
		{ id: "title", name: { en: "Name", id: "Nama" }, text: { en: "Sari Wulandari", id: "Sari Wulandari" }, fits: 30, set: [{ element: "title", param: "content" }] },
		{ id: "subtitle", name: { en: "Role", id: "Peran" }, text: { en: "Marine biologist", id: "Ahli biologi laut" }, fits: 48, set: [{ element: "subtitle", param: "content" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "subtitle", param: "background.color" }, { element: "subtitle", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Plate", id: "Alas" }, set: [{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text } = kit(frame);
		const left = (tall ? 0.06 : 0.065) * W, bottom = (tall ? 0.72 : 0.86) * H;
		const title = text({
			id: "title", text: words.title, font: "Newsreader", color: INK, size: tall ? 0.068 : 0.06, lineHeight: 1.1,
			left, bottom, width: (tall ? 0.78 : 0.52) * W, lines: 2, box: { color: PLATE, x: 0.022, y: 0.012 },
		});
		// Just over the plate's lower edge, so it hides no letters of the name, however small a long one gets.
		const size = tall ? 0.03 : 0.024, pad = 0.006;
		const subtitle = text({
			id: "subtitle", text: words.subtitle, font: "Hanken Grotesk", bold: true, color: "#FFFFFF", size,
			left: left + 0.022 * u, middle: bottom + (size * 0.6 + pad - 0.007) * u, width: (tall ? 0.74 : 0.5) * W, lines: 1, box: { color: RED, x: 0.012, y: pad },
		});
		return {
			overlay: [
				{ name: "subtitle", type: "text", elements: [clip(subtitle, LENGTH, riseIn(subtitle, 0.3, 0.7), wipeOut(LENGTH - 0.4, LENGTH - 0.15))] },
				{ name: "title", type: "text", elements: [clip(title, LENGTH, wipeIn(0, 0.5), wipeOut(LENGTH - 0.3, LENGTH))] },
			],
		};
	},
};
