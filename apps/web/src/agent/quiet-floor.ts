// Pauses measured against the recording's own background (#601). A phone take in a noisy room never
// goes under a fixed -40 dB, so every gap between its words looked like sound nobody said. When the
// quietest tenth of a recording is louder than that, a pause is anything within a few dB of it instead.
// Pure: the server's ffmpeg pass prints each window's peak (astats), read here line by line.

/** A pause: every sample under this level (dBFS) for 0.1 s, unless the recording's background is louder. */
export const PAUSE_LEVEL = -40;
/** Over a louder background, a pause is anything up to this many dB over it. */
export const FLOOR_MARGIN = 6;
/** The background: the level this share of the recording's windows stays under. */
const FLOOR_SHARE = 0.1;
/** Samples per window the peaks are read in: about 21 ms at 48 kHz, 23 ms at 44.1 kHz. */
const WINDOW_SAMPLES = 1024;

/**
 * The filters that print each window's peak; the audio passes through them unchanged. astats measures
 * the peak alone (all its measures would make a scan about four times slower); older FFmpeg builds lack that choice.
 */
export const PEAK_FILTERS = `asetnsamples=n=${WINDOW_SAMPLES}:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level`;

/** Each window's start (seconds) and peak (dBFS of its loudest sample on any channel; -Infinity when all are zero). */
export type WindowPeaks = { times: number[]; peaks: number[] };

const TIME_LINE = /\bframe:\s*\d+\s+pts:\s*\S+\s+pts_time:\s*(\S+)/;
const PEAK_LINE = /\blavfi\.astats\.Overall\.Peak_level=(\S+)/;

const level = (text: string) => {
	const value = Number(text.replace(/^(-?)inf$/, "$1Infinity"));
	return Number.isNaN(value) ? -Infinity : value;
};

/** Collects the windows' peaks from ffmpeg's log as it comes: a time line, then the peak of that window. */
export function peakCollector() {
	const windows: WindowPeaks = { times: [], peaks: [] };
	let time: number | null = null;
	return {
		/** Whether the line was one of the peak filters' (then it is no error message either). */
		line(line: string) {
			const at = TIME_LINE.exec(line);
			if (at) {
				const seconds = Number(at[1]);
				time = Number.isFinite(seconds) ? seconds : null;
				return true;
			}
			const peak = PEAK_LINE.exec(line);
			if (!peak) return false;
			if (time !== null) {
				windows.times.push(time);
				windows.peaks.push(level(peak[1]));
				time = null;
			}
			return true;
		},
		result: () => windows,
	};
}

/**
 * The level the recording's pauses are under: PAUSE_LEVEL, or FLOOR_MARGIN over its background when that
 * is louder (rounded to 0.1 dB). Digital silence counts as background: a take that is zero between its
 * lines has no noise to rise over, even if only its voice is above zero.
 */
export function pauseLevel(peaks: readonly number[]): number {
	if (!peaks.length) return PAUSE_LEVEL;
	const sorted = [...peaks].sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));
	const floor = sorted[Math.floor((sorted.length - 1) * FLOOR_SHARE)];
	return Number.isFinite(floor) ? Math.max(PAUSE_LEVEL, Math.round((floor + FLOOR_MARGIN) * 10) / 10) : PAUSE_LEVEL;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The runs of windows under `under` (dBFS) lasting at least `min` seconds, as [start, end] seconds; the last window lasts as long as the others. */
export function quietRuns({ times, peaks }: WindowPeaks, under: number, min = 0.1): [number, number][] {
	const runs: [number, number][] = [];
	const step = times.length > 1 ? times[1] - times[0] : 0;
	let start: number | null = null;
	for (let index = 0; index <= times.length; index++) {
		const quiet = index < times.length && peaks[index] < under;
		if (quiet && start === null) start = times[index];
		if (quiet || start === null) continue;
		const end = index < times.length ? times[index] : times[index - 1] + step;
		if (end - start >= min - 1e-9) runs.push([round(start), round(end)]);
		start = null;
	}
	return runs;
}
