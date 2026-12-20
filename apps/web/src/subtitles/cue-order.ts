import type { SubtitleCue } from "./types";

/**
 * The cues with text in the order they start, each with its place in the file. Clips on one track cannot overlap, and
 * rolling captions overlap the next cue a little: such a cue ends where the next one starts, before its words are
 * spread. Cues that start together (two speakers) cannot be shortened that way and keep their length.
 */
export function inOrder(captions: readonly SubtitleCue[]): { caption: SubtitleCue; index: number }[] {
	const cues = captions
		.map((caption, index) => ({ caption, index }))
		.filter(({ caption }) => caption.text)
		.sort((a, b) => a.caption.startTime - b.caption.startTime || a.index - b.index);
	let next = Infinity, after = Infinity;
	const fitted = cues.toReversed().map(({ caption, index }) => {
		if (caption.startTime < after) [next, after] = [after, caption.startTime];
		return { index, caption: next < caption.startTime + caption.duration ? { ...caption, duration: next - caption.startTime } : caption };
	});
	return fitted.toReversed();
}
