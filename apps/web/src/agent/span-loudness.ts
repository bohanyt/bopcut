// The loudness of pieces of a recording from one ffmpeg pass over it. ebur128's frame log gives, every
// 0.1 s, the momentary loudness of the 400 ms that end there and the true peak since the frame before;
// from those come the integrated loudness (ITU-R BS.1770: 400 ms blocks with 75 % overlap, gated) and
// the true peak of any set of spans, without reading the file again. Pure: the server runs ffmpeg.
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";

/** Every 0.1 s: when the frame ends, the momentary loudness (LUFS) of the 400 ms ending then, and the true peak (dBTP) since the frame before. */
export type FrameLoudness = { times: number[]; momentary: number[]; peaks: number[] };
export type SpanLoudness = { integrated: number | null; truePeak: number | null };

const FRAME = 0.1;
const BLOCK = 0.4;
const EPS = 0.005;
const FRAME_LINE = /\bt:\s*(\d+(?:\.\d+)?)\s+TARGET:\S+\s+LUFS\s+M:\s*(-?\d+(?:\.\d+)?|-?inf|nan)\b.*?\bFTPK:((?:\s+(?:-?\d+(?:\.\d+)?|-?inf|nan))+)\s+dB/;

const number = (text: string) => {
	const value = Number(text.replace(/^(-?)inf$/, "$1Infinity"));
	return Number.isNaN(value) ? -Infinity : value;
};

/** One line of ebur128's frame log (`peak=true:framelog=info`), or null when it is not one. The loudest channel's peak counts. */
export function parseFrameLine(line: string): { time: number; momentary: number; peak: number } | null {
	const match = FRAME_LINE.exec(line);
	if (!match) return null;
	return { time: Number(match[1]), momentary: number(match[2]), peak: Math.max(...match[3].trim().split(/\s+/).map(number)) };
}

/** How much louder a mono recording measures once the editor plays it on both stereo channels (LU). */
export const MONO_IN_STEREO = 10 * Math.log10(2);

/** Collects frame log lines as they come (a long recording's log is never held whole). */
export function frameCollector() {
	const frames: FrameLoudness = { times: [], momentary: [], peaks: [] };
	return {
		line(line: string) {
			const frame = parseFrameLine(line);
			if (!frame) return false;
			frames.times.push(frame.time);
			frames.momentary.push(frame.momentary);
			frames.peaks.push(frame.peak);
			return true;
		},
		/** The frames, their loudness raised by `offset` LU (a mono recording heard in stereo). */
		result: (offset = 0): FrameLoudness | null => (frames.times.length
			? { ...frames, momentary: offset ? frames.momentary.map((value) => value + offset) : frames.momentary } : null),
	};
}

/** The first frame ending after `time`. */
function firstAfter(times: number[], time: number) {
	let lo = 0, hi = times.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (times[mid] <= time) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

const energy = (lufs: number) => 10 ** ((lufs + 0.691) / 10);
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * The integrated loudness and true peak of pieces of recordings (source seconds, each with its file's
 * frame log) heard one after another: the 400 ms blocks inside each piece, gated at -70 LUFS and then
 * 10 LU under their own level. A piece too short for a whole block counts the blocks centred in it.
 * Null when nothing is louder than the gate.
 */
export function spanLoudness(pieces: readonly { frames: FrameLoudness; start: number; end: number }[]): SpanLoudness {
	const blocks: number[] = [];
	let peak = -Infinity;
	for (const { frames: { times, momentary, peaks }, ...span } of pieces) {
		const inside: number[] = [], centred: number[] = [];
		for (let i = firstAfter(times, span.start + EPS); i < times.length && times[i] - BLOCK / 2 <= span.end + EPS; i++) {
			// The frame's peak counts when the frame overlaps the span.
			if (times[i] - FRAME < span.end - EPS) peak = Math.max(peak, peaks[i]);
			const blockStart = times[i] - BLOCK;
			if (blockStart < -EPS) continue;
			if (blockStart >= span.start - EPS && times[i] <= span.end + EPS) inside.push(momentary[i]);
			else if (blockStart + BLOCK / 2 >= span.start - EPS && blockStart + BLOCK / 2 <= span.end + EPS) centred.push(momentary[i]);
		}
		blocks.push(...(inside.length ? inside : centred));
	}
	const truePeak = Number.isFinite(peak) ? Math.round(peak * 10) / 10 : null;
	const loud = blocks.filter((value) => value > -70).map(energy);
	if (!loud.length) return { integrated: null, truePeak };
	const relative = mean(loud) / 10;
	const kept = loud.filter((value) => value > relative);
	return { integrated: Math.round((-0.691 + 10 * Math.log10(mean(kept))) * 10) / 10, truePeak };
}

/**
 * The gain (dB) that brings `loudness` to `target` LUFS without its true peak going over `ceiling`
 * dBTP (no limiter: the peak holds the gain back instead). Null when the loudness is not known.
 */
export function loudnessGain({ integrated, truePeak }: SpanLoudness, { target, ceiling }: { target: number; ceiling: number }): number | null {
	if (integrated === null) return null;
	const gain = Math.min(target - integrated, truePeak === null ? Infinity : ceiling - truePeak);
	return Math.round(Math.min(VOLUME_DB_MAX, Math.max(VOLUME_DB_MIN, gain)) * 10) / 10;
}
