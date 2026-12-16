// Motion blur: switched on for a clip, and how strong it is for the whole project.
import type { ParamValues } from "@/params";

/**
 * How long the shutter is open, in degrees of the frame (`shutterAngle` in the project's settings): at 360 a
 * moving clip leaves a trail from where it is in one frame to where it is in the next, at 180 half of it, as
 * film cameras do.
 */
export const SHUTTER_ANGLE = { default: 180, min: 1, max: 360 } as const;

/** The angle to draw with, for a project that may have none or one out of range. */
export const shutterAngleOf = ({ shutterAngle }: { shutterAngle?: number }): number =>
	typeof shutterAngle === "number" && Number.isFinite(shutterAngle) ? Math.min(SHUTTER_ANGLE.max, Math.max(SHUTTER_ANGLE.min, shutterAngle)) : SHUTTER_ANGLE.default;

export const hasMotionBlur = (params: ParamValues): boolean => params.motionBlur === true;
