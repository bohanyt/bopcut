// The settings a clip shows because it stands in a 3D scene, and those of the scene's own camera, lights
// and ground.
import { hasKeyframesForPath } from "@/animation/keyframe-query";
import type { ElementAnimations } from "@/animation/types";
import type { ParamValues } from "@/params";
import { type ElementParamDefinition, text3dParams } from "@/params/registry";
import { CAMERA_3D_ID } from "@/space3d/camera";
import { GROUND_3D_ID, isEverywhere, LIGHT_3D_ID } from "@/space3d/lights";
import { PLACE_3D_PARAMS } from "@/space3d/place";
import { isSceneClip } from "@/space3d/scene-roles";
import { is3dText } from "@/text3d/params";
import type { TimelineElement } from "@/timeline";
import type { ParamGroup, ParamRow } from "./components/element-params-tab";

/** A clip that stands in a 3D scene: a 3D model, text in 3D, or a flat one (a video, a picture, plain text, a shape). */
export type Stands = "model" | "solidText" | "flat";

/** Flat and toon shading work from one light of the scene, and take no shadows. */
export const isShadedByOneLight = ({ modelShading }: ParamValues): boolean => modelShading === "flat" || modelShading === "toon";

/**
 * A clip's place settings as they are in use. A model turns with its own 3D rotation, so its turns to the side and
 * back are there only once it has one (from a clip it was attached to), and never lies flat to the camera; text in 3D does both as flat text. Until it is set, a model and text in 3D cast a shadow and a flat
 * clip does not.
 */
export function placeParams(stands: Stands, params: ParamValues, animations?: ElementAnimations): ElementParamDefinition[] {
	return PLACE_3D_PARAMS.flatMap((param): ElementParamDefinition[] => {
		switch (param.key) {
			case "transform.rotateX":
			case "transform.rotateY":
				if (stands === "model") return params[param.key] || hasKeyframesForPath({ animations, propertyPath: param.key }) ? [param] : [];
				return [{ ...param, dependencies: [{ param: "transform.faceCamera", notEquals: true }] }];
			case "transform.faceCamera":
				return stands === "model" ? [] : [param];
			case "transform.castShadow":
				return param.type === "boolean" ? [{ ...param, default: stands !== "flat" }] : [];
			case "transform.receiveShadow":
				return stands !== "flat" && isShadedByOneLight(params) ? [] : [param];
			default:
				return [param];
		}
	});
}

/** The Transform tab's groups with the place settings among them: Z after X and Y, the turns after the turn. */
export function withPlace(groups: readonly ParamGroup[]): ParamGroup[] {
	const [first, ...others] = groups;
	const rows = first.rows.flatMap((row): ParamRow[] => {
		if (typeof row !== "string" && "position" in row) return [row, "transform.positionZ"];
		return row === "transform.rotate" ? [row, "transform.rotateX", "transform.rotateY", "transform.faceCamera"] : [row];
	});
	return [{ ...first, rows }, { titleKey: "scene3d.shadows", rows: ["transform.castShadow", "transform.receiveShadow"] }, ...others];
}

const PLACE: readonly ParamRow[] = [["transform.positionX", "transform.positionY"], "transform.positionZ"];
const FADE: ParamGroup = { rows: ["opacity"] };

/**
 * What a camera, light or ground clip uses besides its own settings: the point a camera looks at, where a
 * light shines from (ambient light and surroundings come from everywhere), and how high the ground is, with its middle once
 * it has an edge.
 */
export function sceneClipGroups({ definitionId, params }: { definitionId: string; params: ParamValues }, ...moves: ParamGroup[]): ParamGroup[] {
	if (definitionId === CAMERA_3D_ID) return [{ titleKey: "scene3d.looksAt", rows: PLACE }, ...moves];
	if (definitionId === LIGHT_3D_ID) return isEverywhere(params.lightKind) ? [FADE] : [{ titleKey: "properties.position", rows: PLACE }, FADE];
	if (definitionId === GROUND_3D_ID) return [{ titleKey: "properties.position", rows: params.groundShow === "color" ? PLACE : ["transform.positionY"] }, FADE];
	return [];
}

/** The Z of a camera, light or ground clip. */
export const SCENE_CLIP_PARAMS: ElementParamDefinition[] = PLACE_3D_PARAMS.filter(({ key }) => key === "transform.positionZ");

/** The settings a clip has besides those of its kind: its place in a 3D scene, and those of text in 3D. */
export function moreParams(element: TimelineElement, { in3dScene, isModel }: { in3dScene: boolean; isModel: boolean }): readonly ElementParamDefinition[] {
	if (element.type === "audio" || element.type === "effect") return [];
	const solid = is3dText(element);
	const place = isSceneClip(element) ? SCENE_CLIP_PARAMS : placeParams(isModel ? "model" : solid ? "solidText" : "flat", element.params, element.animations);
	return [...(in3dScene ? place : []), ...(solid ? text3dParams : [])];
}
