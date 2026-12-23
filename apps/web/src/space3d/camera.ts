// The camera of a 3D scene: a clip on the scene's own timeline that draws nothing itself. It looks at its
// own position (transform.positionX, Y and Z, canvas pixels) from `cameraDistance` away.
import type { ParamDefinition, ParamValues } from "@/params";
import type { Transform } from "@/rendering";
import { CANVAS_UNITS, START_DISTANCE, START_FOV } from "./units";

/** The graphic a camera clip is. */
export const CAMERA_3D_ID = "camera3d";

/** The settings of the camera of a 3D clip on its own, and what only a scene's camera adds. */
export const CAMERA_3D_PARAMS: ParamDefinition[] = [
	{ key: "cameraOrbit", labelKey: "params.cameraOrbit", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "cameraElevation", labelKey: "params.cameraElevation", type: "number", default: 0, min: -89, max: 89, step: 1, slider: { detent: 0 } },
	{ key: "cameraRoll", labelKey: "params.cameraRoll", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "cameraDistance", labelKey: "params.cameraDistance", type: "number", default: START_DISTANCE, min: 0.1, max: 200, step: 0.1, slider: { max: 20, detent: START_DISTANCE, curve: "quadratic" } },
	{ key: "cameraFov", labelKey: "params.cameraFov", type: "number", default: START_FOV, min: 5, max: 150, step: 1, slider: { min: 15, max: 120, detent: START_FOV } },
	// Unlike the ones above, only a scene's camera has these: they are for what stands around what it looks at.
	{ key: "cameraBlur", labelKey: "params.cameraBlur", type: "number", default: 0, min: 0, max: 100, step: 1, slider: { detent: 0 } },
	{ key: "cameraGlow", labelKey: "params.cameraGlow", type: "number", default: 0, min: 0, max: 100, step: 1, slider: { detent: 0 } },
	{ key: "cameraCorners", labelKey: "params.cameraCorners", type: "number", default: 0, min: 0, max: 100, step: 1, slider: { detent: 0 } },
	{
		key: "cameraTone",
		labelKey: "params.cameraTone",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", labelKey: "params.cameraToneNone" },
			{ value: "natural", labelKey: "params.cameraToneNatural" },
			{ value: "film", labelKey: "params.cameraToneFilm" },
			{ value: "soft", labelKey: "params.cameraToneSoft" },
		],
	},
	{ key: "cameraExposure", labelKey: "params.cameraExposure", type: "number", default: 0, min: -5, max: 5, step: 0.1, slider: { min: -3, max: 3, detent: 0 } },
];

/** What the camera adds to the picture, each 0 to 1: the blur of what is nearer or farther than what it looks at, a glow around bright things, and dark corners where things meet. */
export type CameraLook = { blur: number; glow: number; corners: number };

/** How the light of models becomes a picture: `none` cuts off what is brighter than white, the others keep it. `exposure` in stops. */
export const TONES = ["none", "natural", "film", "soft"] as const;
export type CameraTone = { kind: (typeof TONES)[number]; exposure: number };

/** The camera a frame of a 3D scene is drawn with. Angles in radians, the target in canvas pixels (y down). */
export type SceneCamera = {
	orbit: number;
	elevation: number;
	roll: number;
	/** In the 3D code's units (3.5: the whole canvas, at the starting view). */
	distance: number;
	/** Degrees, from the top of the picture to its bottom. */
	fov: number;
	target: { x: number; y: number; z: number };
	/** Only when it adds something. */
	look?: CameraLook;
	tone?: CameraTone;
};

/** The camera of a 3D scene without a camera clip: it sees exactly the canvas. */
export const START_CAMERA: SceneCamera = { orbit: 0, elevation: 0, roll: 0, distance: START_DISTANCE, fov: START_FOV, target: { x: 0, y: 0, z: 0 } };

/**
 * A camera clip's settings at a moment, with its keyframes applied already. Its own turn (and a shake on
 * it) rolls the picture, and its position is the point it looks at.
 */
export function sceneCamera(params: ParamValues, transform: Pick<Transform, "position" | "rotate">, z: number): SceneCamera {
	const value = (key: string, fallback: number) => {
		const n = params[key];
		return typeof n === "number" && Number.isFinite(n) ? n : fallback;
	};
	const radians = (degrees: number) => (degrees * Math.PI) / 180;
	const part = (key: string) => Math.max(0, Math.min(100, value(key, 0))) / 100;
	const look = { blur: part("cameraBlur"), glow: part("cameraGlow"), corners: part("cameraCorners") };
	const tone: CameraTone = { kind: TONES.find((kind) => kind === params.cameraTone) ?? "none", exposure: Math.max(-5, Math.min(5, value("cameraExposure", 0))) };
	return {
		orbit: radians(value("cameraOrbit", 0)),
		elevation: radians(Math.max(-89, Math.min(89, value("cameraElevation", 0)))),
		roll: radians(value("cameraRoll", 0) + transform.rotate),
		distance: Math.max(0.1, value("cameraDistance", START_DISTANCE)),
		fov: Math.max(5, Math.min(150, value("cameraFov", START_FOV))),
		target: { x: transform.position.x, y: transform.position.y, z },
		...(look.blur + look.glow + look.corners > 0 && { look }),
		...((tone.kind !== "none" || tone.exposure !== 0) && { tone }),
	};
}

/** From the point the camera looks at to the camera, one unit long (x to the right, y up, z toward the viewer). */
export function towardCamera({ orbit, elevation }: SceneCamera): [number, number, number] {
	return [Math.sin(orbit) * Math.cos(elevation), Math.sin(elevation), Math.cos(orbit) * Math.cos(elevation)];
}

/**
 * How far in front of the camera a point of the scene is (canvas pixels, y down), in the 3D code's units
 * along the line it looks; negative behind it. `unit` is a pixel's size (see units).
 */
export function viewDepth(camera: SceneCamera, point: { x: number; y: number; z: number }, unit: number): number {
	const [x, y, z] = towardCamera(camera);
	const { target } = camera;
	return camera.distance - ((point.x - target.x) * x - (point.y - target.y) * y + (point.z - target.z) * z) * unit;
}

/** How much larger something at this depth is drawn than at its own size on the canvas (0 behind the camera). */
export const nearness = (camera: SceneCamera, depth: number): number =>
	depth > 0 ? CANVAS_UNITS / (2 * depth * Math.tan((camera.fov * Math.PI) / 360)) : 0;
