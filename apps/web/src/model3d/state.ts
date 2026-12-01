import type { ParamValues } from "@/params";

/**
 * Where a model sits. `fit`: centred on its bounding box and scaled to the frame, turned around its
 * middle. `file`: as stored in the file (its own units, position and origin), drawn over the whole
 * canvas, so models placed with the same camera line up as in the scene they came from.
 */
export type Model3dPlacement = "fit" | "file";
/** The file's own animation: played with the clip's time (holding its last frame), or held on its first frame. */
export type Model3dAnimation = "play" | "still";
export type Model3dState = ReturnType<typeof model3dState>;

export function model3dState(params: ParamValues) {
	const value = (key: string, fallback: number) => {
		const n = params[key];
		return typeof n === "number" && Number.isFinite(n) ? n : fallback;
	};
	const radians = (degrees: number) => degrees * Math.PI / 180;
	return {
		placement: (params.modelPlacement === "file" ? "file" : "fit") as Model3dPlacement,
		animation: (params.modelAnimation === "still" ? "still" : "play") as Model3dAnimation,
		rotation: [radians(value("rotationX", 0)), radians(value("rotationY", 0)), radians(value("rotationZ", 0))] as const,
		scale: Math.max(0.01, value("modelScale", 1)),
		distance: Math.max(0.1, value("cameraDistance", 3.5)),
		fov: Math.max(5, Math.min(150, value("cameraFov", 45))),
		intensity: Math.max(0, value("lightIntensity", 2)),
		light: [value("lightX", 3), value("lightY", 4), value("lightZ", 5)] as const,
	};
}
