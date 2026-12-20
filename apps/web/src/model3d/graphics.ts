// What the editor needs about 3D models without loading three.js (about 600 KB minified): whether
// model graphics work, retrying them, and the model code that needs three.js, loaded only when a
// timeline draws a model, a model's parts are listed, or a model is posed.
import type { MediaFile } from "@/media/media-file";
import type { ParamValues } from "@/params";
import { GraphicsDeviceError } from "@/services/renderer/device-lifecycle";

let contextLost = false;
let generation = 0;
const listeners = new Set<() => void>();
let retireRenderer: (() => void) | undefined;

export class ModelGraphicsError extends GraphicsDeviceError {
	constructor(message: string, options?: ErrorOptions) {
		super("graphicsModel", message, options);
	}
}

export const modelGraphics = {
	getSnapshot: () => contextLost,
	subscribe(listener: () => void) {
		listeners.add(listener);
		return () => { listeners.delete(listener); };
	},
};

export const isModelContextLost = () => contextLost;
/** Changes each time the graphics context is lost: a render that started before is stale. */
export const modelGraphicsGeneration = () => generation;

export function setModelContextLost(lost: boolean) {
	if (contextLost === lost) return;
	contextLost = lost;
	if (lost) generation++;
	for (const listener of listeners) listener();
}

/**
 * What the model renderer releases when graphics are retried (its models and WebGL renderer).
 * Returns a function that puts the previous one back.
 */
export function onModelGraphicsRetry(retire: () => void): () => void {
	const previous = retireRenderer;
	retireRenderer = retire;
	return () => { retireRenderer = previous; };
}

export function retryModelGraphics(): void {
	if (!contextLost) return;
	retireRenderer?.();
	setModelContextLost(false);
}

/** The size a model renders at, as stored: the frame's, its longest side at most `max`. */
export function fileRenderSize(frameWidth: number, frameHeight: number, max: number): { width: number; height: number } {
	const fit = Math.min(1, max / Math.max(frameWidth, frameHeight, 1));
	return { width: Math.max(1, Math.round(frameWidth * fit)), height: Math.max(1, Math.round(frameHeight * fit)) };
}

/** A model fitted into a square is drawn at this many pixels a side, to stay sharp when enlarged nearly fullscreen. */
const FITTED_SIZE = 1024;
/** A model placed as stored covers the canvas: it is drawn at the frame's size, up to this longest side. */
const FILE_MAX_SIZE = 2048;

/**
 * The size of a model's picture: smaller in a preview of a lower quality, which is then also quicker to
 * draw. `pixelScale`: its pixels per canvas pixel.
 */
export function modelRenderSize(placement: unknown, frame: { width: number; height: number; outputWidth: number; outputHeight: number; renderScale: number }): { width: number; height: number; pixelScale: number } {
	if (placement === "file") {
		const size = fileRenderSize(frame.outputWidth, frame.outputHeight, FILE_MAX_SIZE);
		return { ...size, pixelScale: size.width / Math.max(1, frame.width) };
	}
	const side = Math.max(1, Math.round(FITTED_SIZE * frame.renderScale));
	return { width: side, height: side, pixelScale: side / Math.max(1, Math.min(frame.width, frame.height)) };
}

type ModelTools = typeof import("./three-tools");
let tools: ModelTools | undefined;
let loading: Promise<ModelTools> | undefined;

/** The model code that needs three.js, loaded once (again after a failed load). */
export function loadModelTools(): Promise<ModelTools> {
	loading ??= import("./three-tools").then(
		(module) => (tools = module),
		(error: unknown) => {
			loading = undefined;
			throw error;
		},
	);
	return loading;
}

/** The model code if it is loaded already: no model can be loaded, drawn or posed before it is. */
export const loadedModelTools = (): ModelTools | undefined => tools;

type Loaded = { id: string; file: MediaFile | undefined };
/** Where a model is around its clip's place (see modelFrame), if the model is loaded (see loadedGroundHeight). */
export function loadedModelFrame({ id, file, params, seconds }: Loaded & { params: ParamValues; seconds: number }) {
	const model = file && tools?.cachedModel(id, file);
	return model ? tools!.modelFrame(model, params, seconds) : undefined;
}

/** How far along a line of a 3D scene it meets a loaded model (see modelDistance); undefined if it is not loaded. */
export function loadedModelDistance({ id, file, ...where }: Loaded & Omit<Parameters<ModelTools["modelDistance"]>[0], "model">): number | null | undefined {
	const model = file && tools?.cachedModel(id, file);
	return model ? tools!.modelDistance({ model, ...where }) : undefined;
}

/** How high the ground under a model is (see groundHeight), if the model is loaded: a clip of it was drawn. */
export function loadedGroundHeight(id: string, file: MediaFile | undefined, params: ParamValues): number | undefined {
	const model = file && tools?.cachedModel(id, file);
	const height = model ? tools!.groundHeight(model, params) : undefined;
	return Number.isFinite(height) ? height : undefined;
}
