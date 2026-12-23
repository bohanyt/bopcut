// How far a property can go, for what a rule adds to it (animation/rules.ts): the settings themselves and their
// keyframes are limited where they are written, but what a wiggle adds exists only where it is read.
import type { ParamDefinition } from "@/params";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import { MIN_TRANSFORM_SCALE } from "./transform";

/** `minMagnitude`: the nearest it comes to 0, on either side (a size, which is mirrored below 0). */
export type ValueLimits = { min?: number; max?: number; minMagnitude?: number };

/** The limits of a setting, where its definition is at hand (effects, masks, graphics). */
export const limitsOfParam = (param: ParamDefinition | undefined): ValueLimits | undefined => (param?.type === "number" ? param : undefined);

const SIZE: ValueLimits = { minMagnitude: MIN_TRANSFORM_SCALE };
const within = (min: number, max: number | undefined, ...paths: string[]): [string, ValueLimits][] => paths.map((path) => [path, { min, ...(max !== undefined && { max }) }]);

/**
 * Those of a clip's own settings, as `params/registry.ts` has them (limits.test.ts compares the two). It is not
 * read here, as it loads the text and 3D modules, which read keyframes themselves. A turn has none: past 360° it
 * goes on. A place has none either.
 */
const LIMITS = new Map<string, ValueLimits>([
	["transform.scaleX", SIZE],
	["transform.scaleY", SIZE],
	...within(0, 1, "opacity", "typewriter", "shadow.opacity", "toonSoftness", "toonHighlight", "modelShadowOpacity", "skyClouds", "skyHaze"),
	...within(0, 2, "stroke.inner.width", "stroke.outer.width", "caption.revealFade", "flatAmbient", "flatDiffuse", "flatTintAmount"),
	...within(0, 1000, "stroke.inner.widthPx", "stroke.outer.widthPx", "shadow.blur", "text3d.depth"),
	...within(-10_000, 10_000, "shadow.offsetX", "shadow.offsetY"),
	...within(0, 10, "lightIntensity", "ambientIntensity"),
	...within(-20, 20, "lightX", "lightY", "lightZ"),
	...within(-1000, 1000, "cameraTargetX", "cameraTargetY", "cameraTargetZ", "modelGround"),
	...within(0, 400, "shake.intensity", "background.borderWidth"),
	...within(0, undefined, "background.paddingX", "background.paddingY"),
	...within(VOLUME_DB_MIN, VOLUME_DB_MAX, "volume"),
	...within(1, undefined, "fontSize"),
	...within(0.1, undefined, "lineHeight"),
	...within(-100, undefined, "letterSpacing"),
	...within(0, 100, "background.cornerRadius", "text3d.shine", "text3d.metal"),
	...within(0, 100_000, "caption.maxWidth"),
	...within(0, 5, "caption.wordSpacing"),
	...within(1, 3, "caption.activeScale", "caption.highlightScale"),
	...within(0.2, 3, "caption.revealPop"),
	...within(0, 3, "flatGain"),
	...within(0, 40, "toonOutline"),
	...within(0, 60, "modelSoftEdge"),
	...within(0.01, 10, "modelScale"),
	...within(0, 20, "modelShadowSoftness"),
	...within(0.1, 50, "cameraDistance"),
	...within(5, 150, "cameraFov"),
	...within(0, 100, "cameraBlur", "cameraGlow", "cameraCorners"),
	...within(-5, 5, "cameraExposure"),
	...within(-89, 89, "cameraElevation"),
]);
/** The size of a part of a 3D model (`part.<name>.scale`). */
const PART_SIZE: ValueLimits = { min: 0, max: 20 };
/** How strongly a hand of a 3D model holds a part (`hold.<hand>.strength`). */
const HOLD_STRENGTH: ValueLimits = { min: 0, max: 1 };

/** The limits of a clip's own setting, by the path of its keyframes; nothing for one that can go anywhere. */
export const limitsOf = (path: string): ValueLimits | undefined => LIMITS.get(path) ?? (path.startsWith("part.") && path.endsWith(".scale") ? PART_SIZE
	: path.startsWith("hold.") && path.endsWith(".strength") ? HOLD_STRENGTH : undefined);

/**
 * `value` within the limits, coming from `rest` (what the property is without the rule): a size stays on the side
 * it is on, and one whose keys go past a limit by themselves is as it was.
 */
export function withinLimits(value: number, rest: number, { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY, minMagnitude }: ValueLimits): number {
	const [least, most] = minMagnitude === undefined ? [min, max] : rest < 0 ? [min, Math.min(max, -minMagnitude)] : [Math.max(min, minMagnitude), max];
	return Math.min(Math.max(most, rest), Math.max(Math.min(least, rest), value));
}

/** `value` brought within the limits, a size on the side it is on. */
export const capped = (value: number, { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY, minMagnitude }: ValueLimits): number => {
	const held = Math.min(max, Math.max(min, value));
	if (minMagnitude === undefined || Math.abs(held) >= minMagnitude) return held;
	return held < 0 ? -minMagnitude : minMagnitude;
};
