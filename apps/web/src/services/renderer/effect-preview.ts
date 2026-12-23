import { createCanvasSurface } from "./canvas-utils";
import { effectsRegistry, resolveEffectPasses } from "@/effects";
import { CURVES_EFFECT } from "@/effects/definitions/curves";
import { GREEN_SCREEN_EFFECT, SCREEN_GREEN } from "@/effects/definitions/green-screen";
import { LUT_EFFECT } from "@/effects/definitions/lut";
import { PIXELATE_EFFECT, RGB_SPLIT_EFFECT, ZOOM_EFFECT } from "@/effects/definitions/looks";
import { OUTLINE_EFFECT } from "@/effects/definitions/outline";
import { sampleLut } from "@/effects/lut/sample";
import { buildDefaultParamValues } from "@/params/registry";
import type { ParamValues } from "@/params";
import { gpuRenderer } from "./gpu-renderer";
import { rendererDevice } from "./renderer-device";

const PREVIEW_SIZE = 160;
const PREVIEW_IMAGE_PATH = "/effects/preview.jpg";
/** On the card of an effect that changes nothing as it comes, or too little to see at this size: settings that show what it does. */
const CARD_PARAMS: Record<string, ParamValues> = {
	[CURVES_EFFECT]: { master: "0/0 0.25/0.13 0.75/0.87 1/1" },
	[OUTLINE_EFFECT]: { width: 36 },
	[RGB_SPLIT_EFFECT]: { distance: 40, angle: 0 },
	[PIXELATE_EFFECT]: { size: 70 },
	// A card is the first moment, where a zoom has not begun.
	[ZOOM_EFFECT]: { amount: 170, ease: 0 },
};

/** The preview photo with its white background painted as a green screen, or taken out (`clear`). */
function withoutBackground(photo: OffscreenCanvas, clear: boolean): OffscreenCanvas {
	const { width, height } = photo;
	const { canvas, context } = createCanvasSurface({ width, height });
	context.drawImage(photo, 0, 0);
	const picture = context.getImageData(0, 0, width, height);
	const green = [1, 3, 5].map((at) => Number.parseInt(SCREEN_GREEN.slice(at, at + 2), 16));
	for (let at = 0; at < picture.data.length; at += 4) {
		const low = Math.min(picture.data[at], picture.data[at + 1], picture.data[at + 2]);
		const high = Math.max(picture.data[at], picture.data[at + 1], picture.data[at + 2]);
		// Bright and without color: the background.
		const background = Math.max(0, Math.min(1, (low - 150) / 60)) * Math.max(0, Math.min(1, (40 - (high - low)) / 20));
		if (clear) {
			picture.data[at + 3] = Math.round(picture.data[at + 3] * (1 - background));
			continue;
		}
		for (let channel = 0; channel < 3; channel++) picture.data[at + channel] += (green[channel] - picture.data[at + channel]) * background;
	}
	context.putImageData(picture, 0, 0);
	return canvas;
}

class EffectPreviewService {
	private testSourceCanvas: OffscreenCanvas | null = null;
	private previewImageElement: HTMLImageElement | null = null;
	private onReadyCallbacks = new Set<() => void>();

	readonly PREVIEW_SIZE = PREVIEW_SIZE;

	constructor() {
		this.loadPreviewImage();
	}

	onPreviewImageReady({ callback }: { callback: () => void }): () => void {
		this.onReadyCallbacks.add(callback);
		const unsubscribe = rendererDevice.subscribe(() => {
			if (rendererDevice.status.state === "ready") callback();
		});
		return () => {
			unsubscribe();
			this.onReadyCallbacks.delete(callback);
		};
	}

	renderPreview({
		effectType,
		params,
		targetCanvas,
		uniformDimensions,
	}: {
		effectType: string;
		params: ParamValues;
		targetCanvas: HTMLCanvasElement;
		uniformDimensions?: { width: number; height: number };
	}): void {
		const size = PREVIEW_SIZE;
		const targetCtx = targetCanvas.getContext(
			"2d",
		) as CanvasRenderingContext2D | null;
		if (!targetCtx) {
			return;
		}

		targetCanvas.width = size;
		targetCanvas.height = size;

		const photo = this.getTestSource({ width: size, height: size });
		if (!photo) {
			targetCtx.clearRect(0, 0, size, size);
			return;
		}
		const keyed = effectType === GREEN_SCREEN_EFFECT;
		const outlined = effectType === OUTLINE_EFFECT;
		const source = keyed || outlined ? withoutBackground(photo, outlined) : photo;

		try {
			const definition = effectsRegistry.get(effectType);
			const resolvedParams =
				Object.keys(params).length > 0
					? params
					: { ...buildDefaultParamValues(definition.params), ...CARD_PARAMS[effectType] };

			const passes = resolveEffectPasses({
				definition,
				effectParams: resolvedParams,
				width: uniformDimensions?.width ?? size,
				height: uniformDimensions?.height ?? size,
				...(effectType === LUT_EFFECT && { lut: sampleLut() }),
			});
			const result = this.applyGpuEffect({
				source,
				width: size,
				height: size,
				passes,
			});

			if (keyed || outlined) {
				// On another background; a green screen shows it in the right half, next to the left one as it was shot.
				const sky = targetCtx.createLinearGradient(0, 0, 0, size);
				sky.addColorStop(0, "#5b7fd6");
				sky.addColorStop(1, "#f6b48a");
				targetCtx.fillStyle = sky;
				targetCtx.fillRect(0, 0, size, size);
			}
			targetCtx.drawImage(result, 0, 0, size, size);
			if (keyed) targetCtx.drawImage(source, 0, 0, size / 2, size, 0, 0, size / 2, size);
		} catch (error) {
			console.warn("Failed to render effect preview", { effectType, error });
			targetCtx.clearRect(0, 0, size, size);
			targetCtx.drawImage(source, 0, 0, size, size);
		}
	}

	private loadPreviewImage(): void {
		if (typeof window === "undefined") return;
		const image = new Image();
		image.onload = () => {
			this.testSourceCanvas = null;
			for (const callback of this.onReadyCallbacks) {
				callback();
			}
		};
		image.src = PREVIEW_IMAGE_PATH;
		this.previewImageElement = image;
	}

	private createTestSource({
		width,
		height,
	}: {
		width: number;
		height: number;
	}): OffscreenCanvas | null {
		const isImageReady =
			this.previewImageElement?.complete &&
			(this.previewImageElement.naturalWidth ?? 0) > 0;
		if (!isImageReady || !this.previewImageElement) {
			return null;
		}

		const { canvas, context } = createCanvasSurface({ width, height });
		context.drawImage(this.previewImageElement, 0, 0, width, height);
		return canvas;
	}

	private getTestSource({
		width,
		height,
	}: {
		width: number;
		height: number;
	}): OffscreenCanvas | null {
		if (
			!this.testSourceCanvas ||
			this.testSourceCanvas.width !== width ||
			this.testSourceCanvas.height !== height
		) {
			this.testSourceCanvas = this.createTestSource({ width, height });
		}
		return this.testSourceCanvas;
	}

	private applyGpuEffect({
		source,
		width,
		height,
		passes,
	}: {
		source: OffscreenCanvas;
		width: number;
		height: number;
		passes: ReturnType<typeof resolveEffectPasses>;
	}): OffscreenCanvas {
		return gpuRenderer.applyEffect({
			source,
			width,
			height,
			passes,
		});
	}
}

export const effectPreviewService = new EffectPreviewService();
