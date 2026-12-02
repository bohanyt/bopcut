import { DEFAULT_BACKGROUND_BLUR_INTENSITY } from "@/background/blur";
import { DEFAULT_BACKGROUND_COLOR } from "@/background/color";
import { DEFAULT_CANVAS_SIZE, isValidCanvasSize } from "@/canvas/sizes";
import { DEFAULT_FPS } from "@/fps/defaults";
import type { TBackground, TCanvasSize, TProjectSettings } from "@/project/types";
import type { FrameRate } from "opencut-wasm";

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

function backgroundOf(value: unknown): TBackground {
	if (isObject(value) && value.type === "blur") {
		const intensity = value.blurIntensity;
		return { type: "blur", blurIntensity: typeof intensity === "number" && Number.isFinite(intensity) && intensity >= 0 ? intensity : DEFAULT_BACKGROUND_BLUR_INTENSITY };
	}
	if (isObject(value) && value.type === "color" && typeof value.color === "string") return { type: "color", color: value.color };
	return { type: "color", color: DEFAULT_BACKGROUND_COLOR };
}

/**
 * A stored project's settings with what is missing or unusable filled as in a new project (a project.json
 * written by hand or by another tool may leave out the background, for example). What is there is kept.
 */
export function completeProjectSettings(settings: unknown): TProjectSettings {
	const stored = isObject(settings) ? settings : {};
	const fps = isObject(stored.fps) && positive(stored.fps.numerator) && positive(stored.fps.denominator) ? (stored.fps as unknown as FrameRate) : DEFAULT_FPS;
	const size = stored.canvasSize as TCanvasSize | undefined;
	const canvasSize = isObject(size) && isValidCanvasSize(size) ? size : DEFAULT_CANVAS_SIZE;
	return { ...(stored as Partial<TProjectSettings>), fps, canvasSize, background: backgroundOf(stored.background) };
}
