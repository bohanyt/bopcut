import type { TemplateDefinition } from "../definition";
import { clip, kit, wipeIn, wipeOut } from "./kit";

const COBALT = "#2340FF", PINK = "#FF9EC4";
const LENGTH = 4, TURN = -2;

/** A loud name in capitals on cobalt, slightly turned, with the role on pink over its lower edge. */
export const slabName: TemplateDefinition = {
	id: "slab-name",
	version: 1,
	group: "names",
	name: { en: "Slab name", id: "Nama balok" },
	about: { en: "A loud name and role, for games, sport and reactions", id: "Nama dan peran yang lantang, untuk game, olahraga dan reaksi" },
	duration: LENGTH,
	in: 0.3,
	out: 0.16,
	fields: [
		{ id: "title", name: { en: "Name", id: "Nama" }, text: { en: "Rangga", id: "Rangga" }, fits: 23, set: [{ element: "title", param: "content" }] },
		{ id: "subtitle", name: { en: "Role", id: "Peran" }, text: { en: "Team captain", id: "Kapten tim" }, fits: 54, set: [{ element: "subtitle", param: "content" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "subtitle", param: "background.color" }, { element: "subtitle", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Plate", id: "Alas" }, set: [{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text } = kit(frame);
		const size = tall ? { title: 0.095, subtitle: 0.038 } : { title: 0.078, subtitle: 0.032 };
		const left = 0.06 * W, bottom = (tall ? 0.66 : 0.8) * H + (size.title * 0.6 + 0.008) * u;
		const title = text({
			id: "title", text: words.title, font: "Anton", color: "#FFFFFF", size: size.title,
			left, bottom, width: (tall ? 0.8 : 0.55) * W, lines: 1, box: { color: COBALT, x: 0.028, y: 0.008 }, turn: TURN, params: { textCase: "upper", "fit.grow": "up" },
		});
		const subtitle = text({
			id: "subtitle", text: words.subtitle, font: "Archivo Narrow", bold: true, color: "#111111", size: size.subtitle,
			left: left + 0.03 * u, top: bottom - 0.012 * u, width: (tall ? 0.74 : 0.5) * W, lines: 1, box: { color: PINK, x: 0.016, y: 0.007 }, turn: TURN, params: { "fit.grow": "down" },
		});
		const leave = wipeOut(LENGTH - 0.16, LENGTH);
		return {
			overlay: [
				{ name: "subtitle", type: "text", elements: [clip(subtitle, LENGTH, wipeIn(0.08, 0.28), leave)] },
				{ name: "title", type: "text", elements: [clip(title, LENGTH, wipeIn(0, 0.2), leave)] },
			],
		};
	},
};
