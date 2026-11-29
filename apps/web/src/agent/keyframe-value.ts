/**
 * What an agent keyframe stores at one property path. `scale` is a multiple of the element's own
 * scale on that axis, as for a draft `set`: 2 on a title at half size zooms it to full size.
 */
export function agentKeyframeValue({
	params,
	propertyPath,
	keyframe,
}: {
	params: Record<string, unknown>;
	propertyPath: string;
	keyframe: { path: string; value: number | string };
}): number | string {
	if (keyframe.path !== "scale") return keyframe.value;
	const own = params[propertyPath];
	return Number(keyframe.value) * (typeof own === "number" ? own : 1);
}
