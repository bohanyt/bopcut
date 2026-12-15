import type { ParamValues } from "@/params";
import { partOffsets } from "./parts";

/**
 * Where a model sits. `fit`: centred on its bounding box and scaled to the frame, turned around its
 * middle. `file`: as stored in the file (its own units, position and origin), drawn over the whole
 * canvas, so models placed with the same camera line up as in the scene they came from.
 */
export type Model3dPlacement = "fit" | "file";
/** The file's own animation: played with the clip's time (holding its last frame), or held on its first frame. */
export type Model3dAnimation = "play" | "still";
/**
 * How faces are lit. `file`: the file's own materials and the scene's lights. `flat`: each face one color
 * from a single light, worked out in sRGB (see flat-light): the base color times `ambient + diffuse ×
 * max(0, n·l)` times `gain`, plus `tint` in what the light does not reach. Turning the model relights it.
 */
export type Model3dShading = "file" | "flat";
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
		shading: (params.modelShading === "flat" ? "flat" : "file") as Model3dShading,
		/** Textures sampled at their nearest texel (crisp pixel art), or as the file filters them. */
		pixelTextures: params.modelTexture === "pixel",
		flat: {
			ambient: Math.max(0, value("flatAmbient", 0.5)),
			diffuse: Math.max(0, value("flatDiffuse", 0.62)),
			gain: Math.max(0, value("flatGain", 1.06)),
			tint: typeof params.flatTint === "string" && /^#[0-9a-f]{6}$/i.test(params.flatTint) ? params.flatTint : "#1a0f42",
			tintAmount: Math.max(0, value("flatTintAmount", 0.55)),
		},
		/** A same-color edge around the model, its full width in canvas pixels (0: none). */
		softEdge: Math.max(0, value("modelSoftEdge", 0)),
		/** Named nodes moved on their own (see parts). */
		parts: partOffsets(params),
		rotation: [radians(value("rotationX", 0)), radians(value("rotationY", 0)), radians(value("rotationZ", 0))] as const,
		scale: Math.max(0.01, value("modelScale", 1)),
		distance: Math.max(0.1, value("cameraDistance", 3.5)),
		fov: Math.max(5, Math.min(150, value("cameraFov", 45))),
		/**
		 * Where the camera is, `distance` from the point it looks at (`target`, in the model's units):
		 * turned `orbit` around it (to the right, toward +x) and raised `elevation` above it, in radians,
		 * then rolled about the line it looks along. All 0: on +z, looking at the origin.
		 */
		camera: {
			orbit: radians(value("cameraOrbit", 0)),
			elevation: radians(Math.max(-89, Math.min(89, value("cameraElevation", 0)))),
			roll: radians(value("cameraRoll", 0)),
			target: [value("cameraTargetX", 0), value("cameraTargetY", 0), value("cameraTargetZ", 0)] as const,
		},
		intensity: Math.max(0, value("lightIntensity", 2)),
		light: [value("lightX", 3), value("lightY", 4), value("lightZ", 5)] as const,
	};
}
