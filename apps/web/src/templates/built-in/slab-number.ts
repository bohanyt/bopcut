import type { TemplateDefinition } from "../definition";
import { clip, kit, riseIn, wipeIn, wipeOut } from "./kit";

const COBALT = "#2340FF", PINK = "#FF9EC4";
const LENGTH = 3.5;

/** One number as large as a title, with what it counts on pink over its lower edge. */
export const slabNumber: TemplateDefinition = {
	id: "slab-number",
	version: 1,
	group: "cards",
	name: { en: "Slab number", id: "Angka balok" },
	about: { en: "One big number and what it means, as it is said", id: "Satu angka besar dan artinya, saat disebut" },
	duration: LENGTH,
	in: 0.45,
	out: 0.2,
	fields: [
		{ id: "number", name: { en: "Number", id: "Angka" }, text: { en: "87%", id: "87%" }, fits: 5, set: [{ element: "number", param: "content" }] },
		{ id: "title", name: { en: "What it counts", id: "Artinya" }, text: { en: "of players quit at this level", id: "pemain berhenti di level ini" }, fits: 60, set: [{ element: "title", param: "content" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Plate", id: "Alas" }, set: [{ element: "number", param: "background.color" }, { element: "number", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text } = kit(frame);
		// Its figures stand high in their line: the box goes up with them.
		const left = 0.06 * W, bottom = (tall ? 0.5 : 0.74) * H, up = 0.035 * u;
		const number = text({
			id: "number", text: words.number, font: "Anton", color: "#FFFFFF", size: tall ? 0.32 : 0.36, lineHeight: 1.1,
			left, bottom, width: (tall ? 0.8 : 0.6) * W, lines: 1, box: { color: COBALT, x: 0.04, y: 0.004 },
			params: { "fit.grow": "up", "background.offsetY": -up },
		});
		const title = text({
			id: "title", text: words.title, font: "Archivo Narrow", bold: true, color: "#111111", size: tall ? 0.056 : 0.05, lineHeight: 1.15,
			left: left + 0.04 * u, top: bottom - up - 0.02 * u, width: (tall ? 0.7 : 0.5) * W, lines: 2, box: { color: PINK, x: 0.02, y: 0.01 },
		});
		const leave = wipeOut(LENGTH - 0.2, LENGTH);
		return {
			overlay: [
				{ name: "title", type: "text", elements: [clip(title, LENGTH, wipeIn(0.2, 0.45), leave)] },
				{ name: "number", type: "text", elements: [clip(number, LENGTH, riseIn(number, 0, 0.25), leave)] },
			],
		};
	},
};
