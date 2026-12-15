// Which keyframed paths of a model clip the timeline shows: its numeric 3D settings and its parts.
import { parsePartKey } from "./parts";

/** The numeric 3D settings a model clip can keyframe (as on the 3D tab). */
export const MODEL_KEYFRAME_KEYS: ReadonlySet<string> = new Set([
	"rotationX", "rotationY", "rotationZ", "modelScale", "cameraDistance", "cameraFov",
	"cameraOrbit", "cameraElevation", "cameraRoll", "cameraTargetX", "cameraTargetY", "cameraTargetZ",
	"lightIntensity", "lightX", "lightY", "lightZ",
	"flatAmbient", "flatDiffuse", "flatGain", "flatTintAmount", "modelSoftEdge",
	"toonSoftness", "toonHighlight", "toonOutline",
	"modelShadowOpacity", "modelShadowSoftness", "modelGround", "skyClouds", "skyHaze",
]);

/** A keyframed path of a model clip: a 3D setting or a part's channel (`part.<node>.<channel>`). */
export function isModelAnimationPath(propertyPath: string): boolean {
	return MODEL_KEYFRAME_KEYS.has(propertyPath) || parsePartKey(propertyPath) !== null;
}
