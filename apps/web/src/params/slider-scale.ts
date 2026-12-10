// How a number setting maps onto a slider and onto dragging its field. Values are in the setting's
// shown units (after `displayMultiplier`), like `min`, `max` and `step` in its definition.

export type SliderCurve = "linear" | "quadratic" | "log";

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
	if (curve === "log") {
		if (!(min > 0) || !(value > 0)) return 0;
		return Math.round(clamp01(Math.log(value / min) / Math.log(max / min)) * SLIDER_POSITIONS);
	}
	const share = clamp01((value - min) / (max - min));
	return Math.round((curve === "quadratic" ? Math.sqrt(share) : share) * SLIDER_POSITIONS);
}

/**
 * The value at a thumb position. A quadratic curve gives the low end most of the travel; a log one
 * gives each doubling the same travel (a speed: 0.5x to 1x as far as 1x to 2x).
 */
export function fromSliderPosition(position: number, { min, max, curve }: SliderScale): number {
	const share = clamp01(position / SLIDER_POSITIONS);
	if (curve === "log") return min * (max / min) ** share;
	return min + (max - min) * (curve === "quadratic" ? share * share : share);
}

/**
 * The value a key press moves a curved slider to. Where the slider is flat, a press (an arrow, or a Page
 * key) moves less than the setting's step, and snapping to the step would put the value back: such a press
 * goes to the next multiple of the step in its direction instead (from a value between two, the nearer
 * one that way). A press that moves a step or more keeps the slider's own value.
 */
export function keyedSliderValue({ value, position, scale, step }: { value: number; position: number; scale: SliderScale; step: number }): number {
	const next = fromSliderPosition(position, scale);
	const direction = Math.sign(position - toSliderPosition(value, scale));
	if (direction === 0 || !(step > 0) || Math.abs(next - value) >= step) return next;
	// Values snap to multiples of the step; the margin keeps 0.99 / 0.01 from reading as 98.999….
	const units = value / step;
	const target = (direction > 0 ? Math.floor(units + 1e-9) + 1 : Math.ceil(units - 1e-9) - 1) * step;
	return Math.min(scale.max, Math.max(scale.min, Number(target.toFixed(12))));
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
