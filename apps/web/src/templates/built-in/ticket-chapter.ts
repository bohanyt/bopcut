import type { TemplateDefinition } from "../definition";
import { clip, key, kit, LEAVE, type Placed, SETTLE } from "./kit";

const YELLOW = "#FFC914", BLACK = "#111111";
const LENGTH = 3;

/** A ticket over the picture: the number on its stub, the title on the rest. The stub is torn off at the end. */
export const ticketChapter: TemplateDefinition = {
	id: "ticket-chapter",
	version: 1,
	group: "titles",
	name: { en: "Ticket chapter", id: "Bab tiket" },
	about: { en: "A numbered chapter or step, as a card over the picture", id: "Bab atau langkah bernomor, kartu di atas gambar" },
	duration: LENGTH,
	in: 0.55,
	out: 0.35,
	fields: [
		{ id: "title", name: { en: "Title", id: "Judul" }, text: { en: "The night market", id: "Pasar malam" }, fits: 28, set: [{ element: "title", param: "content" }] },
		{ id: "number", name: { en: "Number", id: "Nomor" }, text: { en: "2", id: "2" }, fits: 2, set: [{ element: "number", param: "content" }] },
		{ id: "label", name: { en: "Label", id: "Label" }, text: { en: "Chapter", id: "Bab" }, fits: 44, set: [{ element: "label", param: "content" }] },
		{ id: "accent", name: { en: "Ticket", id: "Tiket" }, set: [
			{ element: "stub", param: "fill" }, { element: "body", param: "fill" },
			...["number", "label", "title"].map((element) => ({ element, param: "color", as: "ink" as const })),
		] },
	],
	content: (frame, words) => {
		const { W, H, u, tall, text, plate } = kit(frame);
		const gap = 0.01 * u, open = 0.05 * u;
		const sizes = tall ? { stub: { width: 0.8 * u, height: 0.26 * u }, body: { width: 0.8 * u, height: 0.38 * u } } : { stub: { width: 0.3 * u, height: 0.36 * u }, body: { width: 0.8 * u, height: 0.36 * u } };
		const whole = tall ? { width: 0.8 * u, height: 0.64 * u + gap } : { width: 1.1 * u + gap, height: 0.36 * u };
		const left = (tall ? 0.46 : 0.5) * W - whole.width / 2, top = (tall ? 0.44 : 0.5) * H - whole.height / 2;
		const stubBox = { left, top, ...sizes.stub }, bodyBox = { left: left + whole.width - sizes.body.width, top: top + whole.height - sizes.body.height, ...sizes.body };
		const stub = plate("stub", YELLOW, stubBox), body = plate("body", YELLOW, bodyBox);
		const inside = bodyBox.left + 0.045 * u;
		const number = text({
			id: "number", text: words.number, font: "Barlow Condensed", bold: true, color: BLACK, size: tall ? 0.22 : 0.26, lineHeight: 1,
			center: stubBox.left + stubBox.width / 2, middle: stubBox.top + stubBox.height / 2, width: stubBox.width - 0.04 * u, lines: 1,
		});
		const label = text({ id: "label", text: words.label, font: "Chivo Mono", bold: true, color: BLACK, size: tall ? 0.028 : 0.024, left: inside, top: bodyBox.top + 0.04 * u, width: 0.7 * u, lines: 1 });
		const title = text({ id: "title", text: words.title, font: "Barlow Condensed", bold: true, color: BLACK, size: 0.1, lineHeight: 1.05, left: inside, bottom: bodyBox.top + bodyBox.height - 0.03 * u, width: 0.71 * u, lines: 2 });
		// It comes in along its length with the tear open, which then snaps shut.
		const along = tall ? "y" : "x", path = tall ? "transform.positionY" : "transform.positionX", across = tall ? "transform.positionX" : "transform.positionY";
		const away = -((tall ? top + whole.height : left + whole.width) + open), out = LENGTH - 0.35;
		const onStub = ({ x, y, ...part }: Placed) => {
			const at = { x, y }[along], still = { x, y }[tall ? "x" : "y"];
			return clip({ x, y, ...part }, LENGTH, { keyframes: [
				key(path, 0, at - open + gap + away, SETTLE), key(path, 0.4, at - open + gap), key(path, 0.42, at - open + gap, SETTLE), key(path, 0.52, at),
				key(across, out, still, LEAVE), key(across, out + 0.3, still + (tall ? -0.25 : 0.25) * u),
				key("transform.rotate", out, 0, LEAVE), key("transform.rotate", out + 0.3, -6),
				key("opacity", out, 1, "linear"), key("opacity", out + 0.3, 0),
			] });
		};
		const onBody = (part: Placed) => {
			const at = { x: part.x, y: part.y }[along];
			return clip(part, LENGTH, { keyframes: [key(path, 0, at + away, SETTLE), key(path, 0.4, at), key(path, out + 0.05, at, LEAVE), key(path, LENGTH, at + away)] });
		};
		return {
			overlay: [
				{ name: "number", type: "text", elements: [onStub(number)] },
				{ name: "label", type: "text", elements: [onBody(label)] },
				{ name: "title", type: "text", elements: [onBody(title)] },
				{ name: "stub", type: "graphic", elements: [onStub(stub)] },
				{ name: "body", type: "graphic", elements: [onBody(body)] },
			],
		};
	},
};
