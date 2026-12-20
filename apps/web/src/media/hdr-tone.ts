// How bright HDR video (HLG and PQ, what phones record) is shown in this editor's standard-range picture (#126).
// Browsers squeeze everything up to 1000 nits into the standard range on their own terms: Chrome leaves white paper at
// half its light, and other versions do it differently. So what the browser made of a known gray ramp is measured
// (hdr-picture), and this works out how much brighter each of its values has to be.

export type HdrTransfer = "hlg" | "pq";

/** The light of white paper in HDR video, in nits (BT.2408): as bright as standard video's white. */
const PAPER_WHITE = 203;
/** The most light the browsers keep apart: more is their white too. */
const PEAK = 1000 / PAPER_WHITE;
/** Light up to this share of paper white is shown as it is; above it, highlights share what is left up to white. */
const KNEE = 0.6;

export const hdrTransfer = (transfer: string | null | undefined): HdrTransfer | null => (transfer === "hlg" || transfer === "pq" ? transfer : null);

/** The light a gray of this signal (0 to 1) stands for, as a share of paper white (BT.2100, HLG on a 1000-nit screen). */
export function lightOf(transfer: HdrTransfer, signal: number): number {
	if (transfer === "pq") {
		const power = signal ** (1 / 78.84375);
		return (10_000 * (Math.max(power - 0.8359375, 0) / (18.8515625 - 18.6875 * power)) ** (1 / 0.1593017578125)) / PAPER_WHITE;
	}
	const scene = signal <= 0.5 ? signal ** 2 / 3 : (Math.exp((signal - 0.55991073) / 0.17883277) + 0.28466892) / 12;
	return (1000 * scene ** 1.2) / PAPER_WHITE;
}

/** The light shown for this light (both as shares of white): the same up to the knee, then ever flatter up to white at PEAK. */
export function shownLight(light: number): number {
	if (light <= KNEE) return Math.max(0, light);
	const over = (Math.min(light, PEAK) - KNEE) / (1 - KNEE), most = (PEAK - KNEE) / (1 - KNEE);
	return KNEE + (1 - KNEE) * ((over * (1 + over / most ** 2)) / (1 + over));
}

/** sRGB: the light of a coded value, both from 0 to 1. */
export const lightOfCode = (code: number): number => (code <= 0.04045 ? code / 12.92 : ((code + 0.055) / 1.055) ** 2.4);

/** Entries of a gain table: one for each of as many coded values from 0 to 1. */
export const GAIN_STEPS = 256;
/** Below this coded value a measured gray is too coarse to tell its gain from: the one at this value is used. */
const DARKEST = 0.1;

/**
 * What the light of a color is multiplied by, for each coded value of its brightest channel in the browser's picture.
 * `ramp` is what the browser made of grays of rising light. Null when it tells nothing (no picture, or all one gray).
 */
export function gainTable(ramp: readonly { light: number; code: number }[]): Float32Array | null {
	// Where the browser's values stop rising (its white), the first light that gets there counts.
	const rising: { light: number; code: number }[] = [];
	for (const step of ramp) if (step.code >= DARKEST && step.light > 0 && step.code > (rising.at(-1)?.code ?? 0)) rising.push(step);
	if (rising.length < 8 || rising[rising.length - 1].code < 0.5) return null;
	const gains = new Float32Array(GAIN_STEPS);
	let at = 0;
	for (let index = 0; index < GAIN_STEPS; index++) {
		const code = Math.min(Math.max(index / (GAIN_STEPS - 1), rising[0].code), rising[rising.length - 1].code);
		while (at < rising.length - 2 && rising[at + 1].code < code) at++;
		const [from, to] = [rising[at], rising[at + 1]];
		const light = from.light + ((to.light - from.light) * (code - from.code)) / (to.code - from.code);
		gains[index] = shownLight(light) / lightOfCode(code);
	}
	return gains;
}
