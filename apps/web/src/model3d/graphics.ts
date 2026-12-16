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

/** The size a model renders at, as stored: the canvas's shape, its longest side at most `max`. */
export function fileRenderSize(canvasWidth: number, canvasHeight: number, max: number): { width: number; height: number } {
	const fit = Math.min(1, max / Math.max(canvasWidth, canvasHeight, 1));
	return { width: Math.max(1, Math.round(canvasWidth * fit)), height: Math.max(1, Math.round(canvasHeight * fit)) };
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
/** The corners of a model's box as its settings turn it, in its own units (y up), if the model is loaded (see loadedGroundHeight). */
export function loadedModelCorners({ id, file, params }: Loaded & { params: ParamValues }): number[][] | undefined {
	const model = file && tools?.cachedModel(id, file);
	return model ? tools!.modelBoxCorners(model, params) : undefined;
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
