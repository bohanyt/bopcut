// How a number setting maps onto a slider and onto dragging its field. Values are in the setting's
// shown units (after `displayMultiplier`), like `min`, `max` and `step` in its definition.

export type SliderCurve = "linear" | "quadratic";

/** A slider has this many positions; the value is snapped to the setting's step afterwards. */
export const SLIDER_POSITIONS = 1000;
/** Dragging a bounded field across its whole range takes about this many pixels. */
export const SCRUB_PIXELS_FOR_RANGE = 300;
/** Near a detent (this share of the slider's range), the thumb settles on it. */
export const DETENT_PULL = 0.02;

export type SliderScale = { min: number; max: number; curve: SliderCurve };

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** The thumb's position (0..SLIDER_POSITIONS) for a value; values past the slider's range sit at its ends. */
export function toSliderPosition(value: number, { min, max, curve }: SliderScale): number {
	if (!(max > min)) return 0;
	const share = clamp01((value - min) / (max - min));
	return Math.round((curve === "quadratic" ? Math.sqrt(share) : share) * SLIDER_POSITIONS);
}

/** The value at a thumb position. A quadratic curve gives the low end most of the travel. */
export function fromSliderPosition(position: number, { min, max, curve }: SliderScale): number {
	const share = clamp01(position / SLIDER_POSITIONS);
	return min + (max - min) * (curve === "quadratic" ? share * share : share);
}

/** A value close to the detent becomes the detent. */
export function settleOnDetent(value: number, detent: number | undefined, { min, max }: SliderScale): number {
	return detent !== undefined && Math.abs(value - detent) <= (max - min) * DETENT_PULL ? detent : value;
}

/**
 * How much one pixel of dragging a number field changes it: a bounded setting crosses its range in
 * about SCRUB_PIXELS_FOR_RANGE pixels; an unbounded one moves by its step (half a unit for whole steps).
 */
export function scrubPerPixel({ min, max, step }: { min: number; max?: number; step: number }): number {
	if (max !== undefined && Number.isFinite(min) && Number.isFinite(max) && max > min) {
		return (max - min) / SCRUB_PIXELS_FOR_RANGE;
	}
	return step >= 1 ? 0.5 : step;
}
