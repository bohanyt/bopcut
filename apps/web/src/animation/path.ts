import type { AnimationPath, AnimationPropertyPath } from "@/animation/types";
import { ANIMATION_PROPERTY_PATHS } from "./types";
import { isEffectParamPath } from "./effect-param-channel";
import { isGraphicParamPath } from "./graphic-param-channel";
import { isMaskParamPath } from "./mask-param-channel";
import { isModelAnimationPath } from "@/model3d/animatable";
import { TEXT_KEYFRAME_KEYS } from "@/text/animatable";

const ANIMATION_PROPERTY_PATH_SET = new Set<string>(ANIMATION_PROPERTY_PATHS);

export function isAnimationPropertyPath(
	propertyPath: string,
): propertyPath is AnimationPropertyPath {
	return ANIMATION_PROPERTY_PATH_SET.has(propertyPath);
}

export function isAnimationPath(
	propertyPath: string,
): propertyPath is AnimationPath {
	return (
		isAnimationPropertyPath(propertyPath) ||
		isGraphicParamPath(propertyPath) ||
		isEffectParamPath(propertyPath) ||
		isMaskParamPath(propertyPath) ||
		TEXT_KEYFRAME_KEYS.has(propertyPath) ||
		// A 3D model's settings and parts (on image clips).
		isModelAnimationPath(propertyPath)
	);
}
