// Integrated loudness (LUFS) of a stereo mix, as ITU-R BS.1770-4 measures it: K-weighting (a high
// shelf, then a high pass), mean square over 400 ms blocks that overlap by 75%, an absolute gate at
// -70 LUFS and a relative gate 10 LU under the loudness of the blocks above it. Streaming: blocks of
// any length go in one after another.

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** The two K-weighting stages for a sample rate: the BS.1770 filters re-derived for it as libebur128 does (exact at 48 kHz). */
export function kWeighting(sampleRate: number): [Biquad, Biquad] {
	const shelf = (() => {
		const f0 = 1681.974450955533, gain = 3.999843853973347, q = 0.7071752369554196;
		const k = Math.tan((Math.PI * f0) / sampleRate), vh = 10 ** (gain / 20), vb = vh ** 0.4996667741545416;
		const a0 = 1 + k / q + k * k;
		return { b0: (vh + (vb * k) / q + k * k) / a0, b1: (2 * (k * k - vh)) / a0, b2: (vh - (vb * k) / q + k * k) / a0, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
	})();
	const highPass = (() => {
		const f0 = 38.13547087602444, q = 0.5003270373238773;
		const k = Math.tan((Math.PI * f0) / sampleRate), a0 = 1 + k / q + k * k;
		return { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
	})();
	return [shelf, highPass];
}

const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;
const loudnessOf = (meanSquare: number) => -0.691 + 10 * Math.log10(meanSquare);

/** A meter for one mix: `add` its audio in order, then read `integrated()` (-Infinity for silence). */
export function createLoudnessMeter(sampleRate: number) {
	const [shelf, highPass] = kWeighting(sampleRate);
	// Filter state per channel: [x1, x2, y1, y2] for each stage.
	const state = [new Float64Array(8), new Float64Array(8)];
	// 100 ms steps: four make a 400 ms block, one step apart.
	const step = Math.round(sampleRate / 10);
	let stepEnergy = 0;
	let stepFill = 0;
	const recent: number[] = [];
	const blocks: number[] = [];
	const weigh = (sample: number, s: Float64Array) => {
		const y1 = shelf.b0 * sample + shelf.b1 * s[0] + shelf.b2 * s[1] - shelf.a1 * s[2] - shelf.a2 * s[3];
		s[1] = s[0]; s[0] = sample; s[3] = s[2]; s[2] = y1;
		const y2 = highPass.b0 * y1 + highPass.b1 * s[4] + highPass.b2 * s[5] - highPass.a1 * s[6] - highPass.a2 * s[7];
		s[5] = s[4]; s[4] = y1; s[7] = s[6]; s[6] = y2;
		return y2;
	};
	return {
		/** The next part of the mix: one or two channels (a mono part counts in both, as stereo playback hears it). */
		add(channels: readonly Float32Array[]) {
			const left = channels[0];
			const right = channels[1] ?? channels[0];
			if (!left) return;
			for (let i = 0; i < left.length; i++) {
				const l = weigh(left[i], state[0]);
				const r = weigh(right[i], state[1]);
				stepEnergy += l * l + r * r;
				if (++stepFill === step) {
					recent.push(stepEnergy / step);
					if (recent.length > 4) recent.shift();
					if (recent.length === 4) blocks.push((recent[0] + recent[1] + recent[2] + recent[3]) / 4);
					stepEnergy = 0;
					stepFill = 0;
				}
			}
		},
		/** Integrated loudness in LUFS of everything added so far; -Infinity when no block passes the gates. */
		integrated(): number {
			const audible = blocks.filter((energy) => energy > 0 && loudnessOf(energy) > ABSOLUTE_GATE);
			if (!audible.length) return -Infinity;
			const threshold = loudnessOf(audible.reduce((sum, energy) => sum + energy, 0) / audible.length) + RELATIVE_GATE;
			const gated = audible.filter((energy) => loudnessOf(energy) > threshold);
			return gated.length ? loudnessOf(gated.reduce((sum, energy) => sum + energy, 0) / gated.length) : -Infinity;
		},
	};
}

/** The loudness an export aimed for and reached (LUFS), and the gain it applied (dB) before the peak limiter. */
export type LoudnessReport = {
	target: number;
	/** The mix before the gain; null when it is silent (then no gain is applied). */
	before: number | null;
	gainDb: number;
	/** The encoded mix, after the gain and the limiter (louder targets lose a little to limiting). */
	after: number | null;
};

/** The gain (dB) that brings a mix at `measured` LUFS to `target`, within ±30 dB; 0 for a silent mix. */
export function loudnessGainDb(measured: number, target: number): number {
	if (!Number.isFinite(measured)) return 0;
	return Math.max(-30, Math.min(30, target - measured));
}

/** How close (LU) the limited mix must come to a loudness target before the gain stops being corrected. */
const LOUDNESS_TOLERANCE = 0.3;

/**
 * The gain (dB) that brings a mix to `target` LUFS. The first pass measures the mix as it is; the gain
 * goes before the peak limiter, which takes some of it back on loud peaks, so the limited mix is measured
 * again and the gain corrected by what is missing, at most twice.
 */
export async function measureLoudnessGain({ target, sampleRate, mix, signal }: {
	target: number;
	sampleRate: number;
	mix: (options: { gain?: number; onMixed?: (block: AudioBuffer) => void }) => AsyncGenerator<AudioBuffer, void, unknown>;
	signal?: AbortSignal;
}): Promise<{ before: number; gainDb: number }> {
	const raw = createLoudnessMeter(sampleRate);
	for await (const _ of mix({ onMixed: (block) => raw.add([block.getChannelData(0), block.getChannelData(1)]) })) signal?.throwIfAborted();
	const before = raw.integrated();
	let gainDb = loudnessGainDb(before, target);
	if (!Number.isFinite(before) || gainDb <= 0) return { before, gainDb };
	// A quieter target only lowers the mix, which the limiter then touches less: one pass is enough.
	for (let pass = 0; pass < 2; pass++) {
		const limited = createLoudnessMeter(sampleRate);
		for await (const block of mix({ gain: 10 ** (gainDb / 20) })) {
			signal?.throwIfAborted();
			limited.add([block.getChannelData(0), block.getChannelData(1)]);
		}
		const missing = target - limited.integrated();
		if (!Number.isFinite(missing) || Math.abs(missing) <= LOUDNESS_TOLERANCE) break;
		gainDb = Math.max(-30, Math.min(30, gainDb + missing));
	}
	return { before, gainDb };
}

/** The loudness targets an export accepts (LUFS). */
export const EXPORT_LOUDNESS_MIN = -40;
export const EXPORT_LOUDNESS_MAX = -5;
