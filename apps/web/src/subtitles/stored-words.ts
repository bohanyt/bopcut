// Captions from the words the timeline's recordings already have (Get words, or an agent's): no sound is
// read or sent again. Only when every clip heard has its words stored; otherwise the sound is listened to, or
// takes named after lines of the script get its words (see revoice/script-words).
import { audibleClips, mapPhrases, type AudibleClip, type TranscriptMedia } from "@/agent/packed-transcript";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { linesOfTake } from "@/recording/script-store";
import type { TScene } from "@/timeline";

/**
 * The stored words of each clip heard, or null when one has none: a clip of media whose file was never read
 * for words, or whose media is missing. An empty list counts (its file was read: no speech in it). A sound
 * from the library is not speech and is passed over, and with `known` so is every clip without words.
 */
function storedWordLists<M extends TranscriptMedia>(clips: readonly AudibleClip<M>[], known: boolean): { clip: AudibleClip<M>; words: unknown[] }[] | null {
	const lists: { clip: AudibleClip<M>; words: unknown[] }[] = [];
	for (const clip of clips) {
		if (clip.element.type === "audio" && clip.element.sourceType === "library") continue;
		const words = clip.asset?.words;
		if (!Array.isArray(words)) {
			if (known) continue;
			return null;
		}
		lists.push({ clip, words });
	}
	return lists;
}

/** Each list of stored words parsed once: the panel asks again on every change to the timeline. */
const parsed = new WeakMap<unknown[], SourceWord[] | null>();
function parsedWords(words: unknown[]): SourceWord[] | null {
	if (!parsed.has(words)) parsed.set(words, parseSourceWords(words));
	return parsed.get(words) ?? null;
}

/**
 * The words a clip plays from `from` to `to` (source seconds): each word belongs to the clip that plays
 * its middle, so a word split by a cut, or carried on by a transition, is written once.
 */
function ownedWords(words: SourceWord[], from: number, to: number): SourceWord[] {
	const owned: SourceWord[] = [];
	for (const word of words) {
		if (word.start >= to) break;
		const middle = (word.start + word.end) / 2;
		if (middle >= from && middle < to) owned.push(word);
	}
	return owned;
}

/** Within this (seconds), the same word at the same time is one word heard twice (the take on two tracks). */
const SAME_WORD = 0.05;

/**
 * The words heard on `root`, in timeline seconds and in order, from the clips' stored words; null when some clip has
 * none (with `known`: those are passed over), or none is spoken.
 */
export function storedTimelineWords(root: TScene, scenes: TScene[], media: readonly TranscriptMedia[], { known = false }: { known?: boolean } = {}): SourceWord[] | null {
	const lists = storedWordLists(audibleClips(root, scenes, media), known);
	if (!lists) return null;
	const words: SourceWord[] = [];
	for (const { clip, words: list } of lists) {
		const stored = parsedWords(list);
		if (!stored) return null;
		const sourceEnd = clip.sourceStart + clip.speed.sourceAt(clip.end - clip.start);
		for (const word of mapPhrases(ownedWords(stored, clip.sourceStart, sourceEnd), clip.start, clip.end, clip.sourceStart, clip.speed, false))
			words.push({ text: word.text, start: word.start, end: word.end });
	}
	words.sort((a, b) => a.start - b.start || a.end - b.end);
	const heard: SourceWord[] = [];
	for (const word of words) {
		let twice = false;
		for (let i = heard.length - 1; i >= 0 && word.start - heard[i].start < SAME_WORD; i--) {
			if (heard[i].text === word.text && Math.abs(heard[i].end - word.end) < SAME_WORD) twice = true;
		}
		if (!twice) heard.push(word);
	}
	return heard.length ? heard : null;
}

/** The recordings heard on `root` that have no words but are named after lines of the script, which has them. */
export function heardScriptTakes<M extends TranscriptMedia>(root: TScene, scenes: TScene[], media: readonly M[]): M[] {
	return [...new Set(audibleClips(root, scenes, media).flatMap(({ asset }) => (asset && !Array.isArray(asset.words) && linesOfTake(asset.name) ? [asset] : [])))];
}

/** Whether captions of `root` are made from stored words alone (what Make captions does: see storedTimelineWords). */
export function storedWordsCover(root: TScene, scenes: TScene[], media: readonly TranscriptMedia[]): boolean {
	return storedTimelineWords(root, scenes, media) !== null;
}
