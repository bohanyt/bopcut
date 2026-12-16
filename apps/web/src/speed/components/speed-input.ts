// How a speed is shown, typed and stored, for the Speed tab, its ramp and the speed of several clips.
import { buildConstantRetime } from "@/retime";
import { clampRetimeRate, DEFAULT_RETIME_RATE } from "@/retime/rate";
import { formatNumberForDisplay, getFractionDigitsForStep, parseDecimalInput, snapToStep } from "@/utils/math";

export const SPEED_STEP = 0.01;
const SPEED_FRACTION_DIGITS = getFractionDigitsForStep({ step: SPEED_STEP });
/** How the speed field scrubs: finer below 1x. */
export const SPEED_SCRUB_RANGES = [
	{ from: 0.01, to: 1, pixelsPerUnit: 160 },
	{ from: 1, to: 5, pixelsPerUnit: 48 },
] as const;

export function rateToDisplay({ rate }: { rate: number }): string {
	return formatNumberForDisplay({ value: rate, fractionDigits: SPEED_FRACTION_DIGITS });
}

/** A speed in a sentence or a label: "0.3x". */
export function speedLabel(rate: number): string {
	return `${formatNumberForDisplay({ value: rate, maxFractionDigits: SPEED_FRACTION_DIGITS })}x`;
}

export const snapRate = ({ value }: { value: number }) =>
	clampRetimeRate({ rate: snapToStep({ value, step: SPEED_STEP }) });

export function parseSpeedInput({ input }: { input: string }): number | null {
	const parsed = parseDecimalInput({ input });
	return parsed === null ? null : snapRate({ value: parsed });
}

export function buildRetime({ rate, maintainPitch }: { rate: number; maintainPitch: boolean }) {
	if (rate === DEFAULT_RETIME_RATE && !maintainPitch) return undefined;
	return buildConstantRetime({ rate, maintainPitch });
}
