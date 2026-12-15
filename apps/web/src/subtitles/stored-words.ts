// Captions from the words the timeline's recordings already have (Get words, or an agent's): no sound is
// read or sent again. Only when every clip heard has its words stored; otherwise the sound is listened to.
import { audibleClips, mapPhrases, type AudibleClip, type TranscriptMedia } from "@/agent/packed-transcript";
import { parseSourceWords, type SourceWord } from "@/media/words";
import type { TScene } from "@/timeline";

/**
 * The stored words of each clip heard, or null when one has none: a clip of media whose file was never read
 * for words, or whose media is missing. An empty list counts (its file was read: no speech in it). A sound
 * from the library is not speech and is passed over.
 */
function storedWordLists<M extends TranscriptMedia>(clips: readonly AudibleClip<M>[]): { clip: AudibleClip<M>; words: unknown[] }[] | null {
	const lists: { clip: AudibleClip<M>; words: unknown[] }[] = [];
	for (const clip of clips) {
		if (clip.element.type === "audio" && clip.element.sourceType === "library") continue;
		const words = clip.asset?.words;
		if (!Array.isArray(words)) return null;
		lists.push({ clip, words });
	}
	return lists;
}

/** Whether captions of `root` can be made from stored words alone: every clip heard has them, and some are spoken. */
export function storedWordsCover(root: TScene, scenes: TScene[], media: readonly TranscriptMedia[]): boolean {
	const lists = storedWordLists(audibleClips(root, scenes, media));
	return !!lists?.some(({ words }) => words.length > 0);
}

/** The words heard on `root`, in timeline seconds and in order, from the clips' stored words; null when some clip has none (see storedWordsCover). */
export function storedTimelineWords(root: TScene, scenes: TScene[], media: readonly TranscriptMedia[]): SourceWord[] | null {
	const lists = storedWordLists(audibleClips(root, scenes, media));
	if (!lists) return null;
	const words: SourceWord[] = [];
	for (const { clip } of lists) {
		const stored = parseSourceWords(clip.asset?.words);
		if (!stored) return null;
		for (const word of mapPhrases(stored, clip.start, clip.end, clip.sourceStart, clip.rate, false))
			words.push({ text: word.text, start: word.start, end: word.end });
	}
	return words.length ? words.sort((a, b) => a.start - b.start || a.end - b.end) : null;
}
