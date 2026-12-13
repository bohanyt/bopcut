// A split recording (#1605) joined into one video: back to back, as the parts are, or in real time (#1625),
// each part where it started and the gaps between them filled with transparent or black frames and silence,
// so the join stays in sync with a separate audio recording. Pure: the concat list and the filters for FFmpeg,
// which split-join-server runs.

/** A part of the recording: its file, when it started (seconds from any fixed point), and how long its picture runs. */
export type JoinPart = { file: string; start: number; duration: number };

export type JoinGap = { start: number; end: number };

export type JoinPlan = {
	/** The concat demuxer's list (ffconcat). */
	list: string;
	/** The stretches of nothing between parts, in seconds from the join's start. */
	gaps: JoinGap[];
	/** Seconds the join runs. */
	duration: number;
	/** FFmpeg's video and audio filters; null for none. */
	videoFilter: string | null;
	audioFilter: string | null;
};

/** More gaps than this would make the gap filter longer than a command line takes: the recording is joined in pieces. */
export const MAX_JOIN_GAPS = 500;

/** One file in the concat demuxer's list, quotes escaped as it expects. */
export function concatFile(file: string): string {
	return `file '${file.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`;
}

/** A frame rate as FFmpeg takes it: whole rates as they are, 29.97 as 30000/1001 (and 23.976, 59.94), others to the thousandth. */
export function frameRate(fps: number): string {
	const whole = Math.round(fps);
	if (whole > 0 && Math.abs(fps - whole) < 0.005) return String(whole);
	const ntsc = Math.round(fps * 1.001);
	if (ntsc > 0 && Math.abs(fps - ntsc / 1.001) < 0.005) return `${ntsc * 1000}/1001`;
	return String(Number(fps.toFixed(3)));
}

const seconds = (value: number) => String(Number(value.toFixed(6)));

/**
 * How FFmpeg joins `parts` (in time order) at `fps` frames a second. Back to back, the concat demuxer puts each
 * part right after the one before. In real time, each part is given the length to the next one's start, so its
 * frames land at its own offset (counted from the part's own first timestamp, whatever it is); the fps filter
 * keeps one frame every 1/fps, a box paints the gaps transparent (`alpha`) or black, and the sound's gaps are
 * filled with silence. In an overlap of up to a frame (timecodes rounded to frames) the later part's first
 * frame takes the place of the earlier one's last; a longer overlap is refused, like a gap count past
 * MAX_JOIN_GAPS. A gap longer than a split recording's (DEFAULT_MAX_GAP_SECONDS) has already made two recordings.
 */
export function planSplitJoin(parts: readonly JoinPart[], { fps, alpha, realTime }: { fps: number; alpha: boolean; realTime: boolean }): JoinPlan {
	if (!parts.length) throw new RangeError("A join needs at least one part");
	if (!(fps > 0) || !Number.isFinite(fps)) throw new RangeError(`A frame rate of ${fps} cannot be joined`);
	const frame = 1 / fps;
	const origin = parts[0].start;
	const lines = ["ffconcat version 1.0"];
	const gaps: JoinGap[] = [];
	let duration = 0;
	for (const [index, part] of parts.entries()) {
		if (!(part.duration > 0) || !Number.isFinite(part.start)) throw new RangeError(`${part.file} has no length or start to join by`);
		lines.push(concatFile(part.file));
		const next = parts[index + 1];
		if (!realTime) {
			duration += part.duration;
			continue;
		}
		if (!next) {
			duration = part.start + part.duration - origin;
			continue;
		}
		const span = next.start - part.start;
		const overlap = part.duration - span;
		// A thousandth of a second over: the rounding of the times read, not a frame.
		if (span <= 0 || overlap > frame + 0.001) {
			throw new RangeError(`${next.file} starts ${seconds(overlap)} s before ${part.file} ends: more than a frame, so they are not one recording`);
		}
		// No outpoint for an overlap: FFmpeg compares it with the file's own timestamps, which need not start at 0.
		lines.push(`duration ${seconds(span)}`);
		// Less than half a frame is the rounding of the times, not a gap.
		if (-overlap >= frame / 2) gaps.push({ start: part.start + part.duration - origin, end: next.start - origin });
	}
	if (gaps.length > MAX_JOIN_GAPS) throw new RangeError(`The recording has ${gaps.length} gaps; at most ${MAX_JOIN_GAPS} are filled in one join`);
	const list = lines.join("\n") + "\n";
	if (!realTime) return { list, gaps, duration, videoFilter: null, audioFilter: null };
	// Frames whose time falls in a gap: from half a frame before its start (the last part frame ends at the
	// start) to half a frame before its end (the next part's first frame).
	const inGap = gaps.map((gap) => `between(t,${seconds(gap.start - frame / 2)},${seconds(gap.end - frame / 2)})`).join("+");
	const box = alpha ? "drawbox=x=0:y=0:w=iw:h=ih:t=fill:color=black@0:replace=1" : "drawbox=x=0:y=0:w=iw:h=ih:t=fill:color=black";
	const videoFilter = [`fps=${frameRate(fps)}`, ...(gaps.length ? [...(alpha ? ["format=yuva420p"] : []), `${box}:enable='${inGap}'`] : [])].join(",");
	// Silence where there is no sound: the gaps, after any sound a part recorded past its last frame. Sound that
	// runs on past the next part's start is dropped there, so each part's sound stays at its time.
	return { list, gaps, duration, videoFilter, audioFilter: "aresample=async=1:min_hard_comp=0.01:first_pts=0" };
}
