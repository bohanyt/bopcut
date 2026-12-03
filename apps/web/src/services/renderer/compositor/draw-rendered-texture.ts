import type { RenderedTextureDescriptor } from "./types";

/**
 * Draws a texture again into the canvas kept for it: cleared first, and between `save` and `restore`,
 * so a scale or any other state that one drawing sets does not carry into the next one.
 */
export function drawRenderedTexture(
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
	texture: Pick<RenderedTextureDescriptor, "width" | "height" | "draw">,
) {
	ctx.save();
	try {
		ctx.clearRect(0, 0, texture.width, texture.height);
		texture.draw(ctx);
	} finally {
		ctx.restore();
	}
}
