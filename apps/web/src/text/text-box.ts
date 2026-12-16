import type { ElementBounds } from "@/preview/element-bounds";

/**
 * The box of a text on the canvas, from its measured box around its anchor. A text with no characters has no
 * width: its box stays as wide as a line is tall, so it can still be clicked and double-clicked to type again.
 */
export function textBox({ rect, transform, canvas }: {
	rect: { left: number; top: number; width: number; height: number };
	transform: { scaleX: number; scaleY: number; position: { x: number; y: number }; rotate: number };
	canvas: { width: number; height: number };
}): ElementBounds {
	const width = Math.max(rect.width, rect.height);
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
