import { getRule } from "@/animation/rule-edits";
import { valueCurveOf } from "@/animation/value-curve";
import { shownNumberParam } from "@/components/editor/panels/properties/components/property-param-field";
import { scaleInPercent } from "@/components/editor/panels/properties/components/scale-fields";
import { MovementView } from "@/components/editor/panels/properties/rules/movement-view";
import { keysOf } from "@/components/editor/panels/properties/rules/rule-settings";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import type { GraphEditorSelectionState } from "./session";

/**
 * The property over its whole clip, with the piece between the two keyframes whose curve is shaped marked.
 * Two keyframes without a movement of their own are that piece already.
 */
export function WholeMovement({ state }: { state: GraphEditorSelectionState }) {
	if (state.status !== "ready") return null;
	const { element, segments: [{ propertyPath: path, context }] } = state;
	const target = resolveAnimationTarget({ element, path });
	if (!target || target.param.type !== "number" || !context.nextKey) return null;
	const { animations, duration } = element;
	if (!getRule({ animations, propertyPath: path }) && keysOf(animations, path).length < 3) return null;
	const curve = valueCurveOf({ animations, propertyPath: path, value: Number(target.getBaseValue() ?? 0), limits: target.limits, duration });
	if (!curve) return null;
	const size = path.startsWith("transform.scale");
	return (
		<MovementView
			curve={curve}
			element={element}
			path={path}
			shown={size ? scaleInPercent(target.param) : shownNumberParam(target.param)}
			suffix={size || target.param.unit === "percent" ? "%" : undefined}
			part={{ from: context.keyframe.time, to: context.nextKey.time }}
		/>
	);
}
