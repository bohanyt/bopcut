// The size keyframes of an op, held against the size its clip had. The paths transform.scaleX and
// transform.scaleY take the size itself, while the path scale counts from the clip's own: whoever mixes the
// two up makes a small icon that should pop in cover the picture, or a video that filled the frame shrink.

/** From this many times larger (or smaller) than the clip was, the op says so. */
const FAR = 1.5;
const SIZES = ["transform.scaleX", "transform.scaleY"];

const rounded = (value: number) => String(Math.round(value * 100) / 100);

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
