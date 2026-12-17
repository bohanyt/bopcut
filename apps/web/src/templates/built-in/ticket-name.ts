import type { TemplateDefinition } from "../definition";
import { clip, kit, LEAVE, move, SETTLE, wipeSteps } from "./kit";

const YELLOW = "#FFC914", BLACK = "#111111";
const LENGTH = 4.5;

/** A name printed on a ticket, with a short label torn off beside it. */
export const ticketName: TemplateDefinition = {
	id: "ticket-name",
	version: 1,
	group: "names",
	name: { en: "Ticket name", id: "Nama tiket" },
	about: { en: "A name with one short word before it, such as a role or a number", id: "Nama dengan satu kata pendek di depannya, misalnya peran atau nomor" },
	duration: LENGTH,
	in: 0.45,
	out: 0.3,
	fields: [
		{ id: "title", name: { en: "Name", id: "Nama" }, text: { en: "Dimas Prakoso", id: "Dimas Prakoso" }, fits: 30, set: [{ element: "title", param: "content" }] },
		{ id: "label", name: { en: "Label", id: "Label" }, text: { en: "Chef", id: "Koki" }, fits: 6, set: [{ element: "label", param: "content" }] },
		{ id: "accent", name: { en: "Name color", id: "Warna nama" }, set: [{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Label color", id: "Warna label" }, set: [{ element: "label", param: "background.color" }, { element: "label", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text } = kit(frame);
		const joint = (tall ? 0.22 : 0.15) * W, middle = (tall ? 0.7 : 0.84) * H;
		const size = tall ? { title: 0.07, label: 0.04 } : { title: 0.062, label: 0.034 };
		// Both boxes are as high, whatever the size of the letters in them.
		const pad = (letters: number) => (0.11 - letters * 1.2) / 2;
		const label = text({
			id: "label", text: words.label, font: "Chivo Mono", bold: true, color: YELLOW, size: size.label,
			right: joint, middle, width: joint - 0.04 * W, lines: 1, box: { color: BLACK, x: 0.022, y: pad(size.label) },
		});
		const title = text({
			id: "title", text: words.title, font: "Barlow Condensed", bold: true, color: BLACK, size: size.title,
			left: joint + 0.008 * u, middle, width: (tall ? 0.62 : 0.5) * W, lines: 1, box: { color: YELLOW, x: 0.026, y: pad(size.title) },
		});
		const X = "transform.positionX", out = LENGTH - 0.3;
		const fall = (y: number) => ({ keyframes: [...move("transform.positionY", [out, y], [LENGTH, y + 0.1 * u], LEAVE).keyframes!, ...move("opacity", [out, 1], [LENGTH, 0], "linear").keyframes!] });
		return {
			overlay: [
				{ name: "title", type: "text", elements: [clip(title, LENGTH, wipeSteps([[0, -0.8], [0.08, -0.5], [0.16, -0.2], [0.24, 0]]), fall(title.y))] },
				{ name: "label", type: "text", elements: [clip(label, LENGTH, move(X, [0.28, label.x - 0.03 * u], [0.45, label.x], SETTLE), move("opacity", [0.28, 0], [0.36, 1], "linear"), fall(label.y))] },
			],
		};
	},
};
