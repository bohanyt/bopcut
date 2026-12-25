// The size keyframes of an op, held against the size its clip had. The paths transform.scaleX and
// transform.scaleY take the size itself, while the path scale counts from the clip's own: whoever mixes the
// two up makes a small icon that should pop in cover the picture, or a video that filled the frame shrink.

/** From this many times larger (or smaller) than the clip was, the op says so. */
const FAR = 1.5;
const SIZES = ["transform.scaleX", "transform.scaleY"];

const rounded = (value: number) => String(Math.round(value * 100) / 100);

/** Seconds past the end of a clip from which a keyframe was meant for another moment, not for its end. */
const PAST_END = 0.05;

/** What to say when keyframes come after the end of their clip (`duration` in seconds), where they are put on its last moment. */
export function lateKeysWarning({ keyframes, start, duration, label }: {
	keyframes: readonly { path: string; time: number }[] | undefined; start: number; duration: number; label: string;
}): string[] {
	const late = Array.isArray(keyframes) ? keyframes.find((key) => typeof key?.time === "number" && key.time > duration + PAST_END) : undefined;
	if (!late) return [];
	const own = late.time - start;
	return [`${label}: a keyframe's time counts from the start of the clip, and ${rounded(late.time)} s is after its end (${rounded(duration)} s), so it is on its last moment` +
		(start > 0 && own >= -1e-6 && own <= duration + PAST_END ? `; for second ${rounded(late.time)} of the timeline send time ${rounded(Math.max(0, own))}` : "")];
}

/**
 * What to say about the size keyframes `keyframes` give a clip whose size is in `params`; none when they fit it.
 * Keys of which one is the clip's own size were written by someone who knew it, so they are meant.
 */
export function scaleKeysWarning({ params, keyframes, label }: {
	params: Record<string, unknown>; keyframes: readonly { path: string; value: unknown }[] | undefined; label: string;
}): string[] {
	for (const path of SIZES) {
		const own = Math.abs(typeof params[path] === "number" ? params[path] : 1);
		// At size 1 both ways of counting are the same.
		if (!own || Math.abs(own - 1) < 0.05) continue;
		const sizes = (keyframes ?? []).filter((key) => key.path === path).map(({ value }) => Math.abs(Number(value)) / own).filter((size) => size > 0);
		if (!sizes.length || sizes.some((size) => Math.abs(size - 1) < 0.1)) continue;
		const largest = Math.max(...sizes);
		if (largest < FAR && largest > 1 / FAR) continue;
		return [`${label} was at size ${rounded(own)}, and these keyframes take it to ${rounded(largest * own)}: ${largest > 1 ? `${rounded(largest)} times as large` : `${rounded(1 / largest)} times as small`} as it was. ` +
			`If that is not meant, use the path scale, which counts from the clip's own size: 1 leaves it as it was.`];
	}
	return [];
}
