// Where the keyframes of a mask's settings live on its clip: `masks.<mask id>.params.<setting>`, as an
// effect's do (effect-param-channel.ts). What they are at a moment: masks/at-time.ts.
import type { MaskParamPath } from "@/animation/types";

const PREFIX = "masks.";
const MIDDLE = ".params.";

export function buildMaskParamPath({ maskId, paramKey }: { maskId: string; paramKey: string }): MaskParamPath {
	return `${PREFIX}${maskId}${MIDDLE}${paramKey}`;
}

export function parseMaskParamPath({ propertyPath }: { propertyPath: string }): { maskId: string; paramKey: string } | null {
	if (!propertyPath.startsWith(PREFIX)) return null;
	const at = propertyPath.indexOf(MIDDLE, PREFIX.length);
	const maskId = propertyPath.slice(PREFIX.length, at);
	const paramKey = propertyPath.slice(at + MIDDLE.length);
	return at > 0 && maskId && paramKey ? { maskId, paramKey } : null;
}

export const isMaskParamPath = (propertyPath: string): propertyPath is MaskParamPath => parseMaskParamPath({ propertyPath }) !== null;
