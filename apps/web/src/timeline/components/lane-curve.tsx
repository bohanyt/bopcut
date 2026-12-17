import { memo, useMemo } from "react";
import { retimeElementKeyframes } from "@/animation";
import { ValueCurveLine } from "@/animation/components/value-curve-line";
import { getRule } from "@/animation/rule-edits";
import type { AnimationPath } from "@/animation/types";
import { valueCurveOf } from "@/animation/value-curve";
import type { TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { mediaTime } from "@/wasm";

/** Closer together than this the marks of the rounds say nothing. */
const ROUND_ROOM_PX = 12;

/**
 * What a property that moves by itself does over the clip, behind the keyframes of its lane, with a small mark
 * where each round begins again. It goes along with keyframes that are being dragged.
 */
export const LaneCurve = memo(function LaneCurve({ element, path, width, dragged, by }: {
	element: TimelineElement;
	path: AnimationPath;
	/** The clip's width on the timeline. */
	width: number;
	dragged: ReadonlySet<string>;
	/** How far they are dragged (ticks). */
	by: number;
}) {
	const { animations, duration } = element;
	const ruled = getRule({ animations, propertyPath: path }) !== undefined;
	const curve = useMemo(() => {
		if (!ruled) return null;
		const target = resolveAnimationTarget({ element, path });
		const value = target?.getBaseValue();
		return valueCurveOf({ animations: withDragged({ element, path, dragged, by }), propertyPath: path, value: typeof value === "number" ? value : 0, limits: target?.limits, duration });
	}, [ruled, element, path, dragged, by, duration]);
	if (!curve) return null;
	const marked = curve.round !== undefined && (curve.round / duration) * width >= ROUND_ROOM_PX;
	return (
		// Painted once and then only moved: with many lanes open the timeline scrolls as without their curves.
		<div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden will-change-transform" data-lane-curve={path}>
			<ValueCurveLine curve={curve} className="text-primary/70" />
			{marked && curve.rounds.map((time) => (
				<span key={time} data-round="" className="border-foreground/70 absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border" style={{ left: `${(time / duration) * 100}%` }} />
			))}
		</div>
	);
});

function withDragged({ element: { animations, duration }, path, dragged, by }: { element: TimelineElement; path: AnimationPath; dragged: ReadonlySet<string>; by: number }): TimelineElement["animations"] {
	if (by === 0 || dragged.size === 0) return animations;
	const data = animations?.[path];
	const keys = data && "keys" in data && Array.isArray(data.keys) ? (data.keys as { id: string; time: number }[]) : [];
	const moved = keys.filter(({ id }) => dragged.has(id));
	return moved.length === 0 ? animations : retimeElementKeyframes({ animations, propertyPath: path, timesByKeyframe: new Map(moved.map(({ id, time }) => [id, mediaTime({ ticks: Math.min(Math.max(time + by, 0), duration) })])) });
}
