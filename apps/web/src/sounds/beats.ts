// Beats and energy sections of a piece of music, from its samples (pure; the server decodes the file).
// Beats: an onset envelope (spectral flux over log-spaced bands, as a mel spectrogram weighs them), the tempo from its autocorrelation with a prior around
// 120 BPM, and beat times by dynamic programming over the envelope (Ellis 2007, as librosa's
// beat_track). Bars assume 4/4: the beat phase with the strongest onsets is taken as the downbeat.
// Sections: loudness every half second, split where its level changes for a while, labelled
// intro, build, drop, break, outro or by their level.

export const BEAT_SAMPLE_RATE = 11_025;
const FFT_SIZE = 1024;
const HOP = 128;
/** Log-spaced bands from 40 Hz up: a kick's low octaves count as much as a hi-hat's high ones. */
const BANDS = 40;
const LOWEST_HZ = 40;
/** Spectral flux peaks about this many seconds before the onset it marks (the window's rise); measured on clicks. */
const ONSET_LEAD = 0.028;
/** Under this beat strength there is no steady pulse: no tempo or beats are given. */
const MIN_STRENGTH = 0.1;
const MIN_BPM = 60;
const MAX_BPM = 200;
const TIGHTNESS = 100;
const ENERGY_STEP = 0.5;
const MIN_SECTION = 4;

export type SectionLabel = "intro" | "build" | "drop" | "break" | "outro" | "low" | "mid" | "high";
export type MusicSection = { start: number; end: number; energy: number; label: SectionLabel };
export type MusicAnalysis = {
	duration: number;
	/** Null when no steady pulse was found (ambient music, speech). */
	bpm: number | null;
	/** 0–1: how clearly the music repeats at that tempo. Under 0.1 no beats are given; under about 0.3 they are rough. */
	beatStrength: number;
	beats: number[];
	/** Every fourth beat, starting at the phase with the strongest onsets (assumes 4/4). */
	downbeats: number[];
	sections: MusicSection[];
};

const round = (value: number, digits = 3) => Math.round(value * 10 ** digits) / 10 ** digits;

/** In-place radix-2 FFT of `re`/`im` (length a power of two). */
function fft(re: Float64Array, im: Float64Array): void {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j], re[i]];
			[im[i], im[j]] = [im[j], im[i]];
		}
	}
	for (let size = 2; size <= n; size <<= 1) {
		const angle = (-2 * Math.PI) / size;
		const stepRe = Math.cos(angle), stepIm = Math.sin(angle);
		for (let start = 0; start < n; start += size) {
			let wRe = 1, wIm = 0;
			for (let k = 0; k < size / 2; k++) {
				const a = start + k, b = a + size / 2;
				const tRe = re[b] * wRe - im[b] * wIm, tIm = re[b] * wIm + im[b] * wRe;
				re[b] = re[a] - tRe; im[b] = im[a] - tIm;
				re[a] += tRe; im[a] += tIm;
				const next = wRe * stepRe - wIm * stepIm;
				wIm = wRe * stepIm + wIm * stepRe;
				wRe = next;
			}
		}
	}
}

/** For each FFT bin, the log-spaced band it adds to (-1 below the lowest band). */
function bandOfBin(): Int32Array {
	const nyquist = BEAT_SAMPLE_RATE / 2;
	const octaves = Math.log2(nyquist / LOWEST_HZ);
	return Int32Array.from({ length: FFT_SIZE / 2 }, (_, bin) => {
		const hz = (bin * BEAT_SAMPLE_RATE) / FFT_SIZE;
		return hz < LOWEST_HZ ? -1 : Math.min(BANDS - 1, Math.floor((Math.log2(hz / LOWEST_HZ) / octaves) * BANDS));
	});
}

/** Onset strength per hop: the rise of each band's log-compressed magnitude, summed, minus its local mean. */
export function onsetEnvelope(samples: Float32Array): Float64Array {
	const frames = Math.max(0, Math.floor(samples.length / HOP));
	const window = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));
	const bins = FFT_SIZE / 2;
	const bandOf = bandOfBin();
	const widths = new Float64Array(BANDS);
	for (const band of bandOf) if (band >= 0) widths[band]++;
	let previous = new Float64Array(BANDS);
	const flux = new Float64Array(frames);
	const re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
	for (let frame = 0; frame < frames; frame++) {
		// Centred: frame t looks at the samples around t·HOP.
		const offset = frame * HOP - FFT_SIZE / 2;
		for (let i = 0; i < FFT_SIZE; i++) {
			const index = offset + i;
			re[i] = index >= 0 && index < samples.length ? samples[index] * window[i] : 0;
			im[i] = 0;
		}
		fft(re, im);
		const magnitude = new Float64Array(BANDS);
		for (let bin = 1; bin < bins; bin++) if (bandOf[bin] >= 0) magnitude[bandOf[bin]] += Math.hypot(re[bin], im[bin]);
		const current = new Float64Array(BANDS);
		let rise = 0;
		for (let band = 0; band < BANDS; band++) {
			if (!widths[band]) continue;
			current[band] = Math.log1p((1000 * magnitude[band]) / widths[band]);
			const delta = current[band] - previous[band];
			if (delta > 0) rise += delta;
		}
		flux[frame] = frame === 0 ? 0 : rise;
		previous = current;
	}
	// Minus a 0.5 s moving mean, so a loud passage does not count as one long onset.
	const span = Math.max(1, Math.round((0.25 * BEAT_SAMPLE_RATE) / HOP));
	const envelope = new Float64Array(frames);
	let sum = 0;
	const prefix = new Float64Array(frames + 1);
	for (let i = 0; i < frames; i++) prefix[i + 1] = (sum += flux[i]);
	for (let i = 0; i < frames; i++) {
		const from = Math.max(0, i - span), to = Math.min(frames, i + span + 1);
		envelope[i] = Math.max(0, flux[i] - (prefix[to] - prefix[from]) / (to - from));
	}
	const deviation = Math.sqrt(envelope.reduce((total, value) => total + value * value, 0) / Math.max(1, frames));
	if (deviation > 0) for (let i = 0; i < frames; i++) envelope[i] /= deviation;
	return envelope;
}

/** The beat period in envelope frames (fractional), and how strongly the envelope repeats at it (0–1). */
function tempo(envelope: Float64Array): { period: number; strength: number } | null {
	const framesPerSecond = BEAT_SAMPLE_RATE / HOP;
	const shortest = Math.floor((60 / MAX_BPM) * framesPerSecond);
	const longest = Math.ceil((60 / MIN_BPM) * framesPerSecond);
	if (envelope.length < longest * 4) return null;
	// Around its mean: a pulse repeats, noise does not (its correlation away from lag 0 is about 0).
	const average = envelope.reduce((total, value) => total + value, 0) / envelope.length;
	const correlation = (lag: number) => {
		let total = 0;
		for (let i = lag; i < envelope.length; i++) total += (envelope[i] - average) * (envelope[i - lag] - average);
		return total / (envelope.length - lag);
	};
	const zero = correlation(0);
	if (!(zero > 0)) return null;
	const values = new Float64Array(longest + 2);
	for (let lag = shortest - 1; lag <= longest + 1; lag++) values[lag] = correlation(lag);
	let best = -1, bestScore = -Infinity;
	for (let lag = shortest; lag <= longest; lag++) {
		const bpm = (60 * framesPerSecond) / lag;
		// A log-normal prior around 120 BPM, one octave wide: picks 120 over 60 or 240 for the same pulse.
		const prior = Math.exp(-0.5 * Math.log2(bpm / 120) ** 2);
		const score = values[lag] * prior;
		if (values[lag] >= values[lag - 1] && values[lag] >= values[lag + 1] && score > bestScore) {
			best = lag;
			bestScore = score;
		}
	}
	if (best < 0) return null;
	// Parabolic interpolation around the peak, for a tempo between whole frames.
	const [a, b, c] = [values[best - 1], values[best], values[best + 1]];
	const shift = a - 2 * b + c === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / (a - 2 * b + c)));
	return { period: best + shift, strength: Math.max(0, Math.min(1, b / zero)) };
}

/** Beat frames by dynamic programming: each beat rewards its onset, and a gap off the period costs. */
function trackBeats(envelope: Float64Array, period: number): number[] {
	const n = envelope.length;
	// Smooth the envelope with a Gaussian a 32nd of the period wide.
	const sigma = Math.max(1, period / 32);
	const radius = Math.ceil(3 * sigma);
	const local = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		let total = 0;
		for (let k = -radius; k <= radius; k++) {
			const j = i + k;
			if (j >= 0 && j < n) total += envelope[j] * Math.exp(-0.5 * (k / sigma) ** 2);
		}
		local[i] = total;
	}
	const score = new Float64Array(n);
	const back = new Int32Array(n).fill(-1);
	const near = Math.round(period / 2), far = Math.round(2 * period);
	for (let t = 0; t < n; t++) {
		let best = -Infinity, from = -1;
		for (let previous = Math.max(0, t - far); previous <= t - near; previous++) {
			const value = score[previous] - TIGHTNESS * Math.log((t - previous) / period) ** 2;
			if (value > best) {
				best = value;
				from = previous;
			}
		}
		score[t] = local[t] + (from >= 0 ? best : 0);
		back[t] = from;
	}
	// The last beat: the latest local maximum of the score that is at least half the median of those maxima.
	const peaks: number[] = [];
	for (let t = 1; t < n - 1; t++) if (score[t] >= score[t - 1] && score[t] >= score[t + 1]) peaks.push(t);
	if (!peaks.length) return [];
	const sorted = peaks.map((t) => score[t]).sort((x, y) => x - y);
	const median = sorted[Math.floor(sorted.length / 2)];
	const last = [...peaks].reverse().find((t) => score[t] >= 0.5 * median) ?? peaks[peaks.length - 1];
	const beats: number[] = [];
	for (let t = last; t >= 0; t = back[t]) beats.unshift(t);
	// Beats in silence at the start or end are not beats: trim those whose onset is weak.
	const strength = beats.map((t) => local[t]);
	const typical = Math.sqrt(strength.reduce((total, value) => total + value * value, 0) / strength.length);
	let first = 0, end = beats.length;
	while (first < end && strength[first] < 0.5 * typical) first++;
	while (end > first && strength[end - 1] < 0.5 * typical) end--;
	return beats.slice(first, end);
}

/** Every fourth beat from the phase whose beats have the strongest onsets. */
function downbeatsOf(beats: number[], envelope: Float64Array): number[] {
	if (beats.length < 8) return [];
	let phase = 0, best = -Infinity;
	for (let candidate = 0; candidate < 4; candidate++) {
		let total = 0, count = 0;
		for (let i = candidate; i < beats.length; i += 4, count++) total += envelope[beats[i]] ?? 0;
		if (count && total / count > best) {
			best = total / count;
			phase = candidate;
		}
	}
	return beats.filter((_, index) => index % 4 === phase);
}

/** Loudness (dB) every ENERGY_STEP seconds. */
function loudness(samples: Float32Array): number[] {
	const step = Math.round(ENERGY_STEP * BEAT_SAMPLE_RATE);
	const levels: number[] = [];
	for (let start = 0; start < samples.length; start += step) {
		let total = 0;
		const end = Math.min(samples.length, start + step);
		for (let i = start; i < end; i++) total += samples[i] * samples[i];
		levels.push(10 * Math.log10(total / Math.max(1, end - start) + 1e-10));
	}
	return levels;
}

export function energySections(samples: Float32Array, duration: number): MusicSection[] {
	const levels = loudness(samples);
	if (!levels.length) return [];
	const sorted = [...levels].sort((a, b) => a - b);
	const low = sorted[Math.floor(sorted.length * 0.05)], high = sorted[Math.floor(sorted.length * 0.95)];
	// 1 is the piece's loud level; 0 is 12–24 dB under it (its own range, so a compressed song's verse and
	// chorus still differ, while a fade to silence does not squeeze everything else to the top).
	// A piece with one level throughout sits in the middle.
	const span = Math.max(12, Math.min(24, high - low));
	const energy = levels.map((level) => (high - low < 3 ? 0.5 : Math.max(0, Math.min(1, 1 - (high - level) / span))));
	const mean = (from: number, to: number) => {
		const part = energy.slice(Math.max(0, from), Math.min(energy.length, to));
		return part.length ? part.reduce((total, value) => total + value, 0) / part.length : 0;
	};
	// A boundary where the level over the 4 s after differs from the 4 s before; peaks at least 4 s apart.
	const width = Math.round(MIN_SECTION / ENERGY_STEP);
	const novelty = energy.map((_, i) => (i < width / 2 || i > energy.length - width / 2 ? 0 : Math.abs(mean(i, i + width) - mean(i - width, i))));
	const boundaries: number[] = [];
	const candidates = novelty.map((value, i) => ({ value, i })).filter(({ value, i }) =>
		value >= 0.2 && value >= (novelty[i - 1] ?? 0) && value >= (novelty[i + 1] ?? 0)).sort((a, b) => b.value - a.value);
	for (const { i } of candidates) {
		if (boundaries.every((other) => Math.abs(other - i) >= width) && i >= width && energy.length - i >= width) boundaries.push(i);
	}
	boundaries.sort((a, b) => a - b);
	const edges = [0, ...boundaries, energy.length];
	const sections = edges.slice(0, -1).map((from, index) => {
		const to = edges[index + 1];
		const value = mean(from, to);
		const third = Math.max(1, Math.floor((to - from) / 3));
		return { from, to, value, rise: mean(to - third, to) - mean(from, from + third) };
	});
	return sections.map((section, index) => {
		const before = sections[index - 1];
		const level: SectionLabel = section.value < 0.35 ? "low" : section.value > 0.65 ? "high" : "mid";
		let label: SectionLabel = level;
		if (before && section.value - before.value >= 0.25 && level === "high") label = "drop";
		else if (before && before.value - section.value >= 0.25 && level === "low" && index < sections.length - 1) label = "break";
		else if (section.rise >= 0.25) label = "build";
		if (index === 0 && level === "low" && sections.length > 1) label = "intro";
		if (index === sections.length - 1 && sections.length > 1 && (level === "low" || (before && before.value - section.value >= 0.25))) label = "outro";
		return {
			start: round(Math.min(duration, section.from * ENERGY_STEP)),
			end: round(Math.min(duration, section.to * ENERGY_STEP)),
			energy: round(section.value, 2),
			label,
		};
	}).filter((section) => section.end > section.start);
}

/** Beats, bars and energy sections of mono samples at BEAT_SAMPLE_RATE. Times are seconds into the samples. */
export function analyzeMusic(samples: Float32Array): MusicAnalysis {
	const duration = samples.length / BEAT_SAMPLE_RATE;
	const envelope = onsetEnvelope(samples);
	const found = tempo(envelope);
	const sections = energySections(samples, duration);
	if (!found || found.strength < MIN_STRENGTH) {
		return { duration: round(duration), bpm: null, beatStrength: round(found?.strength ?? 0, 2), beats: [], downbeats: [], sections };
	}
	const frames = trackBeats(envelope, found.period);
	const toSeconds = (frame: number) => round(Math.max(0, Math.min(duration, (frame * HOP) / BEAT_SAMPLE_RATE + ONSET_LEAD)));
	return {
		duration: round(duration),
		bpm: round((60 * BEAT_SAMPLE_RATE) / HOP / found.period, 1),
		beatStrength: round(found.strength, 2),
		beats: frames.map(toSeconds),
		downbeats: downbeatsOf(frames, envelope).map(toSeconds),
		sections,
	};
}
