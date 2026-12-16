// Where a clip is inside a 3D scene, beyond its usual position, scale and turn: how near it is to the
// viewer and, for a flat card (a picture, a video, text, a shape), its turn to the side and back. Stored
// on the clip only once set, and used only while its scene is a 3D one.
import type { ParamDefinition, ParamValues } from "@/params";

export const PLACE_3D_PARAMS: ParamDefinition[] = [
	{
		key: "transform.positionZ",
		labelKey: "params.positionZ",
		type: "number",
		default: 0,
		min: -100_000,
		max: 100_000,
		step: 1,
		scrubPerPixel: 2,
	},
	{ key: "transform.rotateX", labelKey: "params.rotateX", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "transform.rotateY", labelKey: "params.rotateY", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "transform.faceCamera", labelKey: "params.faceCamera", type: "boolean", default: false, keyframable: false },
];

const BY_KEY: ReadonlyMap<string, ParamDefinition> = new Map(PLACE_3D_PARAMS.map((param) => [param.key, param]));

/** The definition of a 3D scene place setting; undefined for any other key. */
export const place3dParamDefinition = (key: string): ParamDefinition | undefined => BY_KEY.get(key);

export type Place3d = {
	/** Canvas pixels toward the viewer. */
	z: number;
	/** Degrees about the card's own x axis (the top goes back) and y axis (the right side goes back), as in CSS. */
	rotateX: number;
	rotateY: number;
	/** The card always lies flat to the camera. */
	faceCamera: boolean;
};

function numberOf(params: ParamValues, key: string): number {
	const value = params[key];
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** A clip's stored place in a 3D scene, without keyframes. */
export function readPlace3d(params: ParamValues): Place3d {
	return {
		z: numberOf(params, "transform.positionZ"),
		rotateX: numberOf(params, "transform.rotateX"),
		rotateY: numberOf(params, "transform.rotateY"),
		faceCamera: params["transform.faceCamera"] === true,
	};
}
