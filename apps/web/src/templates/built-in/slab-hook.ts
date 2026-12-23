import type { TemplateDefinition } from "../definition";
import { clip, kit, move, SETTLE, wipeOut } from "./kit";

const PAPER = "#FFFFFF";
const LENGTH = 3;

/** What the video is about, in capitals on a strip behind each line, above the face. All of it is there on the first frame. */
export const slabHook: TemplateDefinition = {
	id: "slab-hook",
	version: 1,
	group: "titles",
	name: { en: "Slab hook", id: "Hook balok" },
	about: { en: "The hook of a short: a line at the top while the video plays on", id: "Hook untuk Short: satu kalimat di atas selagi videonya jalan" },
	duration: LENGTH,
	in: 0.2,
	out: 0.16,
	fields: [
		{ id: "title", name: { en: "Hook", id: "Hook" }, text: { en: "He fixed it with a spoon", id: "Dibenerin cuma pakai sendok" }, fits: 54, set: [{ element: "title", param: "content" }] },
		{ id: "paper", name: { en: "Strip", id: "Alas" }, set: [{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text } = kit(frame);
		const title = text({
			id: "title", text: words.title, font: "Anton", color: "#111111", size: tall ? 0.1 : 0.09, lineHeight: 1.3,
			center: 0.5 * W, top: (tall ? 0.13 : 0.08) * H, width: (tall ? 0.84 : 0.7) * W, lines: tall ? 3 : 2,
			box: { color: PAPER, x: 0.024, y: 0.006, shape: "line" }, // Anton sits high in its line: the strip goes up with it.
			params: { textCase: "upper", "background.offsetY": Math.round(-0.014 * u) },
		});
		return {
			overlay: [{ name: "title", type: "text", elements: [clip(title, LENGTH, move("scale", [0, 1.12], [0.2, 1], SETTLE), wipeOut(LENGTH - 0.16, LENGTH))] }],
		};
	},
};
