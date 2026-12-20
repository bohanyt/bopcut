// Which keyframed paths of a 3D clip the timeline shows: its 3D numbers and colors, and its parts.
import { isHoldNumber, parseHoldKey } from "./hold";
import { parsePartKey } from "./parts";

/** The 3D settings a model clip can keyframe (as on the 3D tab). */
export const MODEL_KEYFRAME_KEYS: ReadonlySet<string> = new Set([
	"rotationX", "rotationY", "rotationZ", "modelScale", "cameraDistance", "cameraFov",
	"cameraOrbit", "cameraElevation", "cameraRoll", "cameraTargetX", "cameraTargetY", "cameraTargetZ",
	"lightIntensity", "lightColor", "lightX", "lightY", "lightZ", "ambientIntensity", "ambientColor",
	"flatAmbient", "flatDiffuse", "flatGain", "flatTint", "flatTintAmount", "modelSoftEdge",
	"toonSoftness", "toonShade", "toonHighlight", "toonOutline", "toonOutlineColor",
	"modelShadowOpacity", "modelShadowSoftness", "modelShadowColor", "modelGround",
	"modelBackgroundColor", "modelBackgroundBottom", "skyClouds", "skyHaze",
	// Those that only text in 3D has (text3d/params).
	"text3d.depth", "text3d.sideColor", "text3d.shine", "text3d.metal",
]);

/** A keyframed path of a model clip: a 3D setting, a part's channel (`part.<node>.<channel>`) or a number of a hand that holds one (`hold.<hand>.<channel>`). */
export function isModelAnimationPath(propertyPath: string): boolean {
	if (MODEL_KEYFRAME_KEYS.has(propertyPath) || parsePartKey(propertyPath)) return true;
	const hold = parseHoldKey(propertyPath);
	return !!hold && isHoldNumber(hold.channel);
}
