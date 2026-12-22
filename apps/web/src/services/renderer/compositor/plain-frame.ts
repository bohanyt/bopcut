import type { FrameDescriptor, FrameItemDescriptor, RenderedTextureDescriptor, TextureUploadDescriptor } from "./types";
import { drawRenderedTexture } from "./draw-rendered-texture";

/**
 * Without a graphics card the browser runs the compositor's shaders on the processor, and even one plain
 * clip then takes about a quarter of a second to draw at 1080p. A frame that only places pictures over
 * each other needs no shaders: the 2D canvas draws the same picture many times faster.
 */

type PlainLayer = Extract<FrameItemDescriptor, { type: "layer" }>;
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function isPlain(item: FrameItemDescriptor): item is PlainLayer {
	return item.type === "layer" && item.blendMode === "normal" && item.masks.length === 0 && !item.motion?.length
		&& item.effectPassGroups.every((passes) => passes.length === 0);
}

/** Whether the 2D canvas can draw the frame: pictures placed, turned, scaled and faded, with nothing that takes a shader. */
export function isPlainFrame(frame: FrameDescriptor, textures: TextureUploadDescriptor[]): boolean {
	const drawn = new Set(textures.flatMap((texture) => (texture.kind === "external" || texture.kind === "rendered" ? [texture.id] : [])));
	return frame.items.every((item) => isPlain(item) && drawn.has(item.textureId));
}

type Kept = { canvas: OffscreenCanvas; contentHash: string };

export class PlainFrames {
	/** Text and colors stay drawn until they change. */
	private readonly kept = new Map<string, Kept>();

	clear() {
		this.kept.clear();
	}

	/** Draws a frame `isPlainFrame` said yes to, over the whole canvas of `ctx`. */
	draw(ctx: Context, frame: FrameDescriptor, textures: TextureUploadDescriptor[]) {
		const sources = new Map<string, CanvasImageSource>();
		for (const texture of textures) {
			if (texture.kind === "external") sources.set(texture.id, texture.source);
			else if (texture.kind === "rendered") sources.set(texture.id, this.picture(texture));
		}
		for (const id of this.kept.keys()) if (!sources.has(id)) this.kept.delete(id);

		const [red, green, blue, alpha] = frame.clear.color;
		ctx.save();
		try {
			ctx.globalCompositeOperation = "copy";
			ctx.fillStyle = `rgb(${red * 255} ${green * 255} ${blue * 255} / ${alpha})`;
			ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
			ctx.globalCompositeOperation = "source-over";
			// The compositor samples linearly, without smaller copies of the picture.
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "low";
			const [scaleX, scaleY] = [ctx.canvas.width / frame.width, ctx.canvas.height / frame.height];
			for (const item of frame.items) {
				const source = isPlain(item) && sources.get(item.textureId);
				if (!source) throw new Error("The frame needs the compositor");
				const { centerX, centerY, width, height, rotationDegrees, flipX, flipY } = item.transform;
				ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
				ctx.translate(centerX, centerY);
				if (rotationDegrees) ctx.rotate((rotationDegrees * Math.PI) / 180);
				if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
				ctx.globalAlpha = Math.min(1, Math.max(0, item.opacity));
				ctx.drawImage(source, -width / 2, -height / 2, width, height);
			}
		} finally {
			ctx.restore();
		}
	}

	private picture(texture: RenderedTextureDescriptor): OffscreenCanvas {
		const { id, contentHash, width, height } = texture;
		const before = this.kept.get(id);
		if (before?.contentHash === contentHash && before.canvas.width === width && before.canvas.height === height) return before.canvas;
		const canvas = before?.canvas ?? new OffscreenCanvas(width, height);
		if (canvas.width !== width) canvas.width = width;
		if (canvas.height !== height) canvas.height = height;
		const context = canvas.getContext("2d");
		if (!context) throw new Error(`Failed to get 2d context for texture ${id}`);
		drawRenderedTexture(context, texture);
		this.kept.set(id, { canvas, contentHash });
		return canvas;
	}
}
