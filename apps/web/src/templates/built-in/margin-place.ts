import type { TemplateDefinition } from "../definition";
import { clip, key, kit, uncoverDown, wipeIn, wipeOut } from "./kit";

const PLATE = "#F2F3EF", RED = "#C81D34", INK = "#111111";
const LENGTH = 3.5;

/** A place on a paper plate with the date typed under it, and a red line along both. */
export const marginPlace: TemplateDefinition = {
	id: "margin-place",
	version: 1,
	group: "names",
	name: { en: "Margin place", id: "Tempat tepi" },
	about: { en: "Where and when this is, as a scene starts", id: "Di mana dan kapan ini, saat adegan mulai" },
	duration: LENGTH,
	in: 0.8,
	out: 0.3,
	fields: [
		{ id: "title", name: { en: "Place", id: "Tempat" }, text: { en: "Banda Neira", id: "Banda Neira" }, fits: 34, set: [{ element: "title", param: "content" }] },
		{ id: "subtitle", name: { en: "Date", id: "Tanggal" }, text: { en: "14 March, 05:40", id: "14 Maret, 05.40" }, fits: 60, set: [{ element: "subtitle", param: "content" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "line", param: "fill" }] },
		{ id: "paper", name: { en: "Plate", id: "Alas" }, set: [
			{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" },
			{ element: "subtitle", param: "background.color" }, { element: "subtitle", param: "color", as: "ink" },
		] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text, plate } = kit(frame);
		const size = tall ? { title: 0.054, subtitle: 0.027 } : { title: 0.046, subtitle: 0.022 };
		// As thin as a shape can be.
		const line = 0.01 * u, left = (tall ? 0.06 : 0.065) * W, width = (tall ? 0.76 : 0.45) * W;
		const high = { title: (size.title * 1.2 + 0.016) * u, subtitle: (size.subtitle * 1.2 + 0.016) * u };
		// The two plates meet here, also when a long text gets smaller.
		const joint = (tall ? 0.15 : 0.12) * H + high.title / 2;
		const title = text({
			id: "title", text: words.title, font: "Newsreader", italic: true, color: INK, size: size.title,
			left: left + line, bottom: joint, width, lines: 1, box: { color: PLATE, x: 0.018, y: 0.008 }, params: { "fit.grow": "up" },
		});
		const subtitle = text({
			id: "subtitle", text: words.subtitle, font: "Hanken Grotesk", bold: true, color: INK, size: size.subtitle,
			left: left + line, top: joint, width, lines: 1, box: { color: PLATE, x: 0.018, y: 0.008 }, params: { "fit.grow": "down" },
		});
		const bar = plate("line", RED, { left, top: joint - high.title, width: line, height: high.title + high.subtitle });
		const out = LENGTH - 0.3;
		return {
			overlay: [
				{ name: "line", type: "graphic", elements: [clip(bar, LENGTH, uncoverDown(0, 0.25), wipeOut(LENGTH - 0.1, LENGTH))] },
				{ name: "title", type: "text", elements: [clip(title, LENGTH, wipeIn(0.1, 0.5), wipeOut(out, out + 0.25))] },
				{ name: "subtitle", type: "text", elements: [clip(subtitle, LENGTH, wipeIn(0.35, 0.5), { keyframes: [{ path: "typewriter", time: 0, value: 0, interpolation: "hold" }, key("typewriter", 0.4, 0, "linear"), key("typewriter", 0.8, 1)] }, wipeOut(out, out + 0.25))] },
			],
		};
	},
};
