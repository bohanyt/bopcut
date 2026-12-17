import { curvePath, CURVE_BOX, type ValueCurve } from "@/animation/value-curve";
import { cn } from "@/utils/ui";

/** A property's movement over the whole clip, as wide and as high as its place. It is only looked at: the keyframes are changed elsewhere. */
export function ValueCurveLine({ curve, className }: { curve: ValueCurve; className?: string }) {
	return (
		<svg viewBox={CURVE_BOX} preserveAspectRatio="none" aria-hidden="true" data-value-curve="" className={cn("pointer-events-none absolute inset-0 size-full", className)}>
			<path d={curvePath(curve)} fill="none" className="stroke-current" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
		</svg>
	);
}
