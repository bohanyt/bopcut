// The level of the whole mix while it plays (#1685): each side's peak, and the loudness of the last 3 seconds
// (short-term, ITU-R BS.1770). It listens beside the sound, before the preview's volume and the peak limiter.
import { kWeighting } from "@/media/loudness-meter";

/** Samples per look: about 45 ms, more than the time between two drawn frames. */
const WINDOW = 2048;
const SHORT_TERM_MS = 3000;
/** Quieter than this is silence. */
const SILENCE = -70;

/** The loudest sample of each side now (linear; above 1 clips), and the loudness in LUFS (-Infinity for silence). */
export type MixReading = { left: number; right: number; loudness: number };

export const peakOf = (samples: Float32Array): number => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
export const energyOf = (samples: Float32Array): number => samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;

/** The loudness over the last 3 seconds of looks, each counted for the time since the one before it. */
export function createShortTerm() {
	const looks: { at: number; ms: number; energy: number }[] = [];
	return {
		add(energy: number, now: number): number {
			const last = looks.at(-1);
			// After a stop, what was heard before it no longer counts.
			if (last && now - last.at > 500) looks.length = 0;
			looks.push({ at: now, ms: looks.length ? now - looks[looks.length - 1].at : 1, energy });
			while (looks[0].at < now - SHORT_TERM_MS) looks.shift();
			let sum = 0, ms = 0;
			for (const look of looks) {
				sum += look.energy * look.ms;
				ms += look.ms;
			}
			const loudness = sum > 0 && ms > 0 ? -0.691 + 10 * Math.log10(sum / ms) : -Infinity;
			return loudness > SILENCE ? loudness : -Infinity;
		},
	};
}

/** Listens to `source` in its own context; nothing it adds is heard. */
export function createMixMeter(source: AudioNode): { read: (now: number) => MixReading } {
	const { context } = source;
	// A mono mix counts on both sides, as it is heard.
	const input = context.createGain();
	input.channelCount = 2;
	input.channelCountMode = "explicit";
	const split = context.createChannelSplitter(2);
	source.connect(input).connect(split);
	const [shelf, highPass] = kWeighting(context.sampleRate);
	const analyser = () => {
		const node = context.createAnalyser();
		node.fftSize = WINDOW;
		return node;
	};
	const sides = [0, 1].map((side) => {
		const peak = analyser(), weighted = analyser();
		split.connect(peak, side);
		const [first, second] = [shelf, highPass].map(({ b0, b1, b2, a1, a2 }) => context.createIIRFilter([b0, b1, b2], [1, a1, a2]));
		split.connect(first, side);
		first.connect(second).connect(weighted);
		return { peak, weighted };
	});
	const samples = new Float32Array(WINDOW);
	const shortTerm = createShortTerm();
	return {
		read(now) {
			let energy = 0;
			const [left, right] = sides.map(({ peak, weighted }) => {
				weighted.getFloatTimeDomainData(samples);
				energy += energyOf(samples);
				peak.getFloatTimeDomainData(samples);
				return peakOf(samples);
			});
			return { left, right, loudness: shortTerm.add(energy, now) };
		},
	};
}
