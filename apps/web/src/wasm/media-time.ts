import {
	formatTimecode as _formatTimecode,
	lastFrameTime as _lastFrameTime,
	parseTimecode as _parseTimecode,
	roundToFrame as _roundToFrame,
	snappedSeekTime as _snappedSeekTime,
	mediaTimeFromSeconds as _mediaTimeFromSeconds,
	mediaTimeToSeconds as _mediaTimeToSeconds,
	type FrameRate,
	type TimeCodeFormat,
} from "opencut-wasm";

import { requireMediaTime, TICKS_PER_SECOND, type MediaTime } from "./ticks";

export { type MediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME, mediaTime, roundMediaTime } from "./ticks";

export function mediaTimeFromSeconds({
	seconds,
}: {
	seconds: number;
}): MediaTime {
	const result = _mediaTimeFromSeconds({ seconds });
	if (result === undefined) {
		throw new Error(
			`mediaTimeFromSeconds: rust returned undefined for seconds=${seconds}`,
		);
	}
	return requireMediaTime({
		value: result,
		context: "mediaTimeFromSeconds()",
	});
}

export function mediaTimeToSeconds({ time }: { time: MediaTime }): number {
	return _mediaTimeToSeconds({ time });
}

/**
 * Sum `MediaTime` values. Inputs are integer ticks, so the sum is integer too.
 */
export function addMediaTime({
	a,
	b,
}: {
	a: MediaTime;
	b: MediaTime;
}): MediaTime {
	return requireMediaTime({
		value: a + b,
		context: "addMediaTime()",
	});
}

export function subMediaTime({
	a,
	b,
}: {
	a: MediaTime;
	b: MediaTime;
}): MediaTime {
	return requireMediaTime({
		value: a - b,
		context: "subMediaTime()",
	});
}

export function maxMediaTime({
	a,
	b,
}: {
	a: MediaTime;
	b: MediaTime;
}): MediaTime {
	return a > b ? a : b;
}

export function minMediaTime({
	a,
	b,
}: {
	a: MediaTime;
	b: MediaTime;
}): MediaTime {
	return a < b ? a : b;
}

export function clampMediaTime({
	time,
	min,
	max,
}: {
	time: MediaTime;
	min: MediaTime;
	max: MediaTime;
}): MediaTime {
	if (time < min) return min;
	if (time > max) return max;
	return time;
}

export function roundFrameTime({
	time,
	fps,
}: {
	time: MediaTime;
	fps: FrameRate;
}): MediaTime {
	return requireMediaTime({
		value: _roundToFrame({ time, rate: fps }) ?? time,
		context: "roundFrameTime()",
	});
}

export function roundFrameTicks({
	ticks,
	fps,
}: {
	ticks: number;
	fps: FrameRate;
}): number {
	return _roundToFrame({ time: ticks, rate: fps }) ?? ticks;
}

export function snapSeekMediaTime({
	time,
	duration,
	fps,
}: {
	time: MediaTime;
	duration: MediaTime;
	fps: FrameRate;
}): MediaTime {
	return requireMediaTime({
		value: _snappedSeekTime({ time, duration, rate: fps }) ?? time,
		context: "snapSeekMediaTime()",
	});
}

export function lastFrameMediaTime({
	duration,
	fps,
}: {
	duration: MediaTime;
	fps: FrameRate;
}): MediaTime {
	return requireMediaTime({
		value: _lastFrameTime({ duration, rate: fps }) ?? duration,
		context: "lastFrameMediaTime()",
	});
}

// Frame timecode counts frames on a nominal integer clock. Convert through the frame
// index so NTSC-style rates never mix elapsed whole seconds with fractional frame lengths.
function frameTimecodeClock(format: TimeCodeFormat, fps: FrameRate) {
	if (format !== "HH:MM:SS:FF") return null;
	const nominalFps = Math.ceil(fps.numerator / fps.denominator);
	const frameTicks = TICKS_PER_SECOND * fps.denominator / fps.numerator;
	const nominalFrameTicks = TICKS_PER_SECOND / nominalFps;
	if (
		!Number.isInteger(frameTicks) || frameTicks <= 0 ||
		!Number.isInteger(nominalFrameTicks) || nominalFrameTicks <= 0 ||
		frameTicks === nominalFrameTicks
	) return null;

	return { rate: { numerator: nominalFps, denominator: 1 }, frameTicks, nominalFrameTicks };
}

export function formatMediaTimecode({
	time,
	format,
	fps,
}: {
	time: MediaTime;
	format: TimeCodeFormat;
	fps: FrameRate;
}): string | undefined {
	const clock = frameTimecodeClock(format, fps);
	if (!clock) return _formatTimecode({ time, format, rate: fps });
	const frame = Math.floor(Math.max(time, 0) / clock.frameTicks);
	return _formatTimecode({ time: frame * clock.nominalFrameTicks, format, rate: clock.rate });
}

export function parseMediaTimecode({
	timeCode,
	format,
	fps,
}: {
	timeCode: string;
	format: TimeCodeFormat;
	fps: FrameRate;
}): MediaTime | null {
	const clock = frameTimecodeClock(format, fps);
	const parsedTime = _parseTimecode({ timeCode, format, rate: clock?.rate ?? fps });
	if (parsedTime == null) {
		return null;
	}
	return requireMediaTime({
		value: clock ? (parsedTime / clock.nominalFrameTicks) * clock.frameTicks : parsedTime,
		context: "parseMediaTimecode()",
	});
}
