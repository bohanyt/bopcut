import type { StaticMessageKey } from "@/i18n/translate";
import type { ParamDefinition, ParamValues } from "@/params";

export const DEFAULT_GRAPHIC_SOURCE_SIZE = 512;

export interface GraphicRenderContext {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	params: ParamValues;
	width: number;
	height: number;
	/** For an animated graphic: seconds from its clip's start, and the clip's length in seconds. */
	time?: { seconds: number; duration: number };
}

export interface GraphicDefinition {
	id: string;
	name: string;
	nameKey: StaticMessageKey;
	keywords: string[];
	params: ParamDefinition[];
	/**
	 * Drawn again for every moment of its clip (an effect that plays over the clip's length), from `time`.
	 * Its picture in the shapes list is the moment `previewAt` (0 to 1) of a one-second clip.
	 */
	animated?: { previewAt: number };
	/** Not a shape: what it is in a 3D scene (space3d/), or a controller (attach/). It draws nothing itself and is not in the shapes list. */
	role?: "camera3d" | "light3d" | "ground3d" | "controller";
	render(context: GraphicRenderContext): void;
}

export interface GraphicInstance {
	definitionId: string;
	params: ParamValues;
}
