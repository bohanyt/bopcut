// Where sound starts and stops in a source, from its audio levels: for media without words, a trimmed
// edge snaps into the quiet just before the sound starts or just after it stops, so the trim does not
// clip a sound. The same pause finder as Tighten pauses, worked out once per waveform summary.
import { autoSilenceLevel, findPauses, windowLevels } from "@/editing/tighten-pauses";
import type { SourceWaveformSummary } from "@/media/waveform-summary";
import type { SourceWord } from "@/media/words";

/** A quiet stretch at least this long (seconds) is a place to cut. */
const SNAP_PAUSE = 0.15;
/** The snapped edge stays this far into the quiet from the sound (seconds). */
const SNAP_KEEP = 0.03;

type LevelSource = Pick<SourceWaveformSummary, "amplitudes" | "bucketSize" | "sampleRate">;

const spansOf = new WeakMap<LevelSource, SourceWord[]>();

/**
 * The stretches of sound in a source (seconds), each widened by a little quiet on both sides, in the
 * shape of words without text. Empty when the source has no sound to tell from its noise.
 */
export function soundSpans(summary: LevelSource): SourceWord[] {
	const cached = spansOf.get(summary);
	if (cached) return cached;
	const duration = (summary.amplitudes.length * summary.bucketSize) / summary.sampleRate;
	const levels = windowLevels(summary, 0, duration);
	const silence = autoSilenceLevel(levels);
	const spans: SourceWord[] = [];
	if (silence !== null) {
		const pauses = findPauses({ levels, from: 0, to: duration, silence, minPause: SNAP_PAUSE, keep: SNAP_KEEP });
		let at = 0;
		for (const pause of pauses) {
			if (pause.start > at) spans.push({ text: "", start: at, end: pause.start });
			at = pause.end;
		}
		if (pauses.length && duration > at) spans.push({ text: "", start: at, end: duration });
	}
	spansOf.set(summary, spans);
	return spans;
}
