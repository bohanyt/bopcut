// Mixes: the user scenes of a project, each one cut of the same media (a 16:9 main cut, a 9:16
// Short, an alternate hook). The main Mix uses the project's canvas; another Mix may have its own.
import type { TCanvasSize } from "@/project/types";
import type { TScene } from "@/timeline/types";
import { getRootScene } from "@/agent/scene-graph";

/** The frame a Mix renders in: its own canvas, or the project's (always the project's for the main Mix). */
export function mixCanvas(mix: TScene | null | undefined, projectCanvas: TCanvasSize): TCanvasSize {
	return mix && !mix.isMain && mix.canvasSize ? mix.canvasSize : projectCanvas;
}

/** The Mix a scene belongs to: the scene itself, or for a compound clip's content the user scene holding it (the main one first). */
export function mixOf(scenes: TScene[], sceneId: string | null | undefined): TScene | null {
	return getRootScene(scenes, sceneId ?? null);
}

/** The frame a scene renders in: its Mix's canvas. */
export function sceneCanvas({ scenes, sceneId, projectCanvas }: { scenes: TScene[]; sceneId: string | null | undefined; projectCanvas: TCanvasSize }): TCanvasSize {
	return mixCanvas(mixOf(scenes, sceneId), projectCanvas);
}
