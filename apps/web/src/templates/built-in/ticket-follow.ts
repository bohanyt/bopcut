import type { TemplateDefinition } from "../definition";
import { clip, key, kit, LEAVE, move, SETTLE } from "./kit";

const YELLOW = "#FFC914", BLACK = "#111111";
const LENGTH = 3.5;

/** Two halves of a ticket that join at one point, so either can get longer without moving the other. */
export const ticketFollow: TemplateDefinition = {
	id: "ticket-follow",
	version: 1,
	group: "cards",
	name: { en: "Ticket follow", id: "Tiket ikuti" },
	about: { en: "Asks people to follow or subscribe, with the account's name", id: "Ajakan mengikuti atau berlangganan, dengan nama akunnya" },
	duration: LENGTH,
	in: 1,
	out: 0.3,
	fields: [
		{ id: "title", name: { en: "Call", id: "Ajakan" }, text: { en: "Follow", id: "Ikuti" }, fits: 14, set: [{ element: "title", param: "content" }] },
		{ id: "subtitle", name: { en: "Account", id: "Akun" }, text: { en: "@yourname", id: "@namakamu" }, fits: 24, set: [{ element: "subtitle", param: "content" }] },
		{ id: "accent", name: { en: "Account color", id: "Warna akun" }, set: [{ element: "subtitle", param: "background.color" }, { element: "subtitle", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Call color", id: "Warna ajakan" }, set: [{ element: "title", param: "background.color" }, { element: "title", param: "color", as: "ink" }] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text } = kit(frame);
		const joint = (tall ? 0.42 : 0.4) * W, middle = (tall ? 0.66 : 0.84) * H;
		const size = tall ? { title: 0.062, subtitle: 0.038 } : { title: 0.052, subtitle: 0.034 };
		// Both boxes are as high as the call's, whatever the size of the letters in them.
		const high = size.title * 1.2 + 0.024;
		const title = text({
			id: "title", text: words.title, font: "Barlow Condensed", bold: true, color: YELLOW, size: size.title,
			right: joint - 0.005 * u, middle, width: (tall ? 0.36 : 0.28) * W, lines: 1, box: { color: BLACK, x: 0.026, y: 0.012 },
		});
		const subtitle = text({
			id: "subtitle", text: words.subtitle, font: "Chivo Mono", bold: true, color: BLACK, size: size.subtitle,
			left: joint + 0.005 * u, middle, width: (tall ? 0.44 : 0.4) * W, lines: 1, box: { color: YELLOW, x: 0.026, y: (high - size.subtitle * 1.2) / 2 },
		});
		const X = "transform.positionX", apart = 0.04 * u, torn = 0.03 * u, out = LENGTH - 0.3;
		const half = (x: number, side: -1 | 1) => [
			move(X, [0, x + side * apart], [0.3, x]),
			move("opacity", [0, 0], [0.18, 1], "linear"),
			{ keyframes: [key(X, out, x, LEAVE), key(X, LENGTH, x + side * torn), key("opacity", out, 1, "linear"), key("opacity", LENGTH, 0)] },
		];
		return {
			overlay: [
				{ name: "title", type: "text", elements: [clip(title, LENGTH, ...half(title.x, -1), { keyframes: [key("scale", 0.75, 1, SETTLE), key("scale", 0.84, 0.94, SETTLE), key("scale", 0.95, 1)] })] },
				{ name: "subtitle", type: "text", elements: [clip(subtitle, LENGTH, ...half(subtitle.x, 1))] },
			],
		};
	},
};
