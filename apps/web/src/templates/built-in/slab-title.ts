import type { TemplateDefinition } from "../definition";
import { clip, key, kit, LEAVE, move, SETTLE } from "./kit";

const COBALT = "#2340FF", PINK = "#FF9EC4";
const LENGTH = 2.5;

/** The whole picture turns cobalt behind a pink edge, and the title hits once. */
export const slabTitle: TemplateDefinition = {
	id: "slab-title",
	version: 1,
	group: "titles",
	name: { en: "Slab title", id: "Judul balok" },
	about: { en: "A loud title over the whole picture, to open a part", id: "Judul besar satu layar penuh, untuk membuka satu bagian" },
	duration: LENGTH,
	in: 0.55,
	out: 0.3,
	fields: [
		{ id: "title", name: { en: "Title", id: "Judul" }, text: { en: "No way back", id: "Tidak bisa balik" }, fits: 24, set: [{ element: "title", param: "content" }] },
		{ id: "label", name: { en: "Label", id: "Label" }, text: { en: "Round 3", id: "Ronde 3" }, fits: 16, set: [{ element: "label", param: "content" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "edge", param: "fill" }, { element: "label", param: "background.color" }, { element: "label", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Background", id: "Latar" }, set: [{ element: "slab", param: "fill" }, { element: "title", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, tall, text, plate } = kit(frame);
		const whole = { left: 0, top: 0, width: W, height: H };
		const edge = plate("edge", PINK, whole), slab = plate("slab", COBALT, whole);
		const title = text({
			id: "title", text: words.title, font: "Anton", color: "#FFFFFF", size: tall ? 0.21 : 0.23, lineHeight: 1.05,
			center: (tall ? 0.46 : 0.5) * W, middle: 0.52 * H, width: (tall ? 0.8 : 0.88) * W, lines: tall ? 4 : 3, params: { textCase: "upper" },
		});
		const label = text({
			id: "label", text: words.label, font: "Archivo Narrow", bold: true, color: "#111111", size: 0.04,
			left: (tall ? 0.12 : 0.08) * W, middle: (tall ? 0.22 : 0.14) * H, width: 0.5 * W, lines: 1, box: { color: PINK, x: 0.018, y: 0.008 }, turn: -4,
		});
		const Y = "transform.positionY", out = LENGTH - 0.3;
		const leave = (from: number, to: number, y: number) => ({ keyframes: [key(Y, from, y, LEAVE), key(Y, to, y - H)] });
		return {
			overlay: [
				{ name: "label", type: "text", elements: [clip(label, LENGTH, { keyframes: [{ path: "opacity", time: 0, value: 0, interpolation: "hold" }, key("opacity", 0.45, 1)] }, leave(out, out + 0.2, label.y))] },
				{ name: "title", type: "text", elements: [clip(title, LENGTH,
					move("opacity", [0.24, 0], [0.4, 1]), move("scale", [0.24, 1.25], [0.4, 1], SETTLE), leave(out, out + 0.2, title.y))] },
				{ name: "slab", type: "graphic", elements: [clip(slab, LENGTH, move(Y, [0.07, H], [0.3, 0]), leave(out, out + 0.2, 0))] },
				{ name: "edge", type: "graphic", elements: [clip(edge, LENGTH, move(Y, [0, H], [0.22, 0]), leave(out + 0.08, LENGTH, 0))] },
			],
		};
	},
};
