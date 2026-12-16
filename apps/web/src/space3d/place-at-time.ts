import { resolveAnimationPathValueAtTime } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import type { Place3d } from "./place";

/** A clip's place in a 3D scene at a moment of it (ticks from its start), keyframes applied. */
export function place3dAt(place: Place3d, animations: ElementAnimations | undefined, localTime: number): Place3d {
	if (!animations) return place;
	const at = (propertyPath: string, fallbackValue: number) =>
		resolveAnimationPathValueAtTime({ animations, propertyPath, localTime: Math.max(0, localTime), fallbackValue });
	return {
		z: at("transform.positionZ", place.z),
		rotateX: at("transform.rotateX", place.rotateX),
		rotateY: at("transform.rotateY", place.rotateY),
		faceCamera: place.faceCamera,
	};
}
