import type { ElementBounds } from "@/preview/element-bounds";
import type { MeasuredTextElement } from "./measure-element";

/**
 * The box of a text on the canvas, from its measured box around its anchor. A text with no characters has no
 * width: its box is at least as wide as one line is tall, so it can still be clicked and double-clicked to type
 * again. (As wide as one line, not as the whole text: that would square the box of a narrow text of many lines.)
 */
export function textBox({ text: { visualRect: rect, lineHeightPx }, transform, canvas }: {
	text: Pick<MeasuredTextElement, "visualRect" | "lineHeightPx">;
	transform: { scaleX: number; scaleY: number; position: { x: number; y: number }; rotate: number };
	canvas: { width: number; height: number };
}): ElementBounds {
	const width = Math.max(rect.width, Math.min(rect.height, lineHeightPx));
	const x = (rect.left + rect.width / 2) * transform.scaleX;
	const y = (rect.top + rect.height / 2) * transform.scaleY;
	const radians = (transform.rotate * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	return {
		cx: canvas.width / 2 + transform.position.x + x * cos - y * sin,
		cy: canvas.height / 2 + transform.position.y + x * sin + y * cos,
		width: width * transform.scaleX, height: rect.height * transform.scaleY, rotation: transform.rotate,
	};
}
