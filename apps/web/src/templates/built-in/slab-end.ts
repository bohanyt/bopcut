import type { TemplateDefinition } from "../definition";
import { clip, key, kit, move, riseIn, SETTLE, wipeIn } from "./kit";

const COBALT = "#2340FF", PINK = "#FF9EC4";
const LENGTH = 8;

/** The last picture: what to watch next in large letters, and a darker place for the video the platform puts there. */
export const slabEnd: TemplateDefinition = {
	id: "slab-end",
	version: 1,
	group: "cards",
	name: { en: "Slab end card", id: "Penutup balok" },
	about: { en: "End card with room for the next video", id: "Layar penutup dengan tempat untuk video berikutnya" },
	duration: LENGTH,
	in: 0.55,
	out: 0.3,
	fields: [
		{ id: "title", name: { en: "Title", id: "Judul" }, text: { en: "Watch the next round", id: "Lanjut ke ronde berikutnya" }, fits: 26, set: [{ element: "title", param: "content" }] },
		{ id: "subtitle", name: { en: "Line below", id: "Baris bawah" }, text: { en: "New video every Friday", id: "Video baru tiap Jumat" }, fits: 34, set: [{ element: "subtitle", param: "content" }] },
		{ id: "slot", name: { en: "Place for a video", id: "Tempat video" }, set: [{ element: "slot", param: "hidden" }] },
		{ id: "accent", name: { en: "Accent", id: "Aksen" }, set: [{ element: "subtitle", param: "background.color" }, { element: "subtitle", param: "color", as: "ink" }] },
		{ id: "paper", name: { en: "Background", id: "Latar" }, set: [{ element: "slab", param: "fill" }, { element: "title", param: "color", as: "ink" }] },
	],
	// Platforms put no video at the end of a tall one.
	start: ({ width, height }) => ({ slot: width > height }),
	content: (frame, words) => {
		const { W, H, u, tall, text, plate } = kit(frame);
		const slab = plate("slab", COBALT, { left: 0, top: 0, width: W, height: H });
		const left = 0.06 * W;
		const slot = plate("slot", "#000000", { left: (tall ? 0.46 : 0.73) * W - 0.4 * u, top: (tall ? 0.585 : 0.5) * H - 0.225 * u, width: 0.8 * u, height: 0.45 * u });
		const title = text({
			id: "title", text: words.title, font: "Anton", color: "#FFFFFF", size: tall ? 0.17 : 0.15, lineHeight: 1.08,
			left, top: (tall ? 0.18 : 0.16) * H, width: (tall ? 0.78 : 0.4) * W, lines: 4, params: { textCase: "upper" },
		});
		const subtitle = text({
			id: "subtitle", text: words.subtitle, font: "Archivo Narrow", bold: true, color: "#111111", size: tall ? 0.046 : 0.04,
			left, middle: (tall ? 0.74 : 0.84) * H, width: (tall ? 0.78 : 0.4) * W, lines: 1, box: { color: PINK, x: 0.018, y: 0.01 },
		});
		const fade = (to: number) => move("opacity", [LENGTH - 0.3, to], [LENGTH, 0], "linear");
		return {
			overlay: [
				{ name: "subtitle", type: "text", elements: [clip(subtitle, LENGTH, wipeIn(0.35, 0.55), fade(1))] },
				{ name: "title", type: "text", elements: [clip(title, LENGTH, riseIn(title, 0.2, 0.5), fade(1))] },
				{ name: "slot", type: "graphic", elements: [clip({ ...slot, element: { ...slot.element, params: { ...slot.element.params, opacity: 0.22 } } }, LENGTH, wipeIn(0.3, 0.55), fade(0.22))] },
				{ name: "slab", type: "graphic", elements: [clip(slab, LENGTH, { keyframes: [key("transform.positionY", 0, H, SETTLE), key("transform.positionY", 0.25, 0)] }, fade(1))] },
			],
		};
	},
};
