// Which voice on the timeline a new one takes the place of (pure): the one that says the same words.
import { alignNarration, MAX_NARRATION_WORDS, narrationWords } from "@/agent/narration-alignment";
import type { SourceWord } from "@/media/words";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { inOrder, SAME_SCRIPT, spokenWords } from "./replace-voice";

type WordsOf = (mediaId: string) => readonly SourceWord[] | undefined;
/** A voice the new one may replace: its clips in order, or the captions that show its words. */
export interface OldVoice { clips: TimelineElement[]; track: string; /** How much of the new voice it says too, 0 to 1. */ share: number }
export type OldVoiceFound = { voices: OldVoice[] } | { refuse: "fetching" | "no-words"; clip: TimelineElement };

/** Two tracks that say other parts of the new voice are one voice; this much (0 to 1) may be said in both. */
const SAID_TWICE = 0.2;

/** The sound clips of `ids`, in order. */
export const voiceClips = (tracks: SceneTracks, ids: ReadonlySet<string>): TimelineElement[] =>
	tracks.audio.flatMap((track): TimelineElement[] => track.elements).filter(({ id }) => ids.has(id)).sort((a, b) => a.startTime - b.startTime);

/** Whether the timeline has another clip that says something: without one, no clip can be its new voice. */
export function hasOtherVoice(tracks: SceneTracks, ids: ReadonlySet<string>, wordsOf: WordsOf): boolean {
	return tracks.audio.some((track) => track.elements.some((clip) => !ids.has(clip.id) && "mediaId" in clip && !!wordsOf(clip.mediaId)?.length))
		|| tracks.overlay.some((track) => track.elements.some((clip) => clip.type === "text" && !!clip.caption?.words?.length && !ids.has(clip.captionOf ?? "")));
}

/**
 * The voices that say what the sound clips `ids` do, the closest one first. A track's old voice runs from the first
 * clip that fits to the last, and says enough of the same for `replaceVoice` to take it. Captions count only when
 * no sound clip does: then the old voice was deleted already.
 */
export function findOldVoice({ tracks, ids, wordsOf, fetching = () => false }: { tracks: SceneTracks; ids: ReadonlySet<string>; wordsOf: WordsOf; fetching?: (mediaId: string) => boolean }): OldVoiceFound {
	const next: SourceWord[] = [];
	let end = 0;
	for (const clip of voiceClips(tracks, ids)) {
		if ("mediaId" in clip && fetching(clip.mediaId)) return { refuse: "fetching", clip };
		const words = inOrder(spokenWords(clip, wordsOf) ?? []);
		if (!words.length) return { refuse: "no-words", clip };
		// One after the other: takes recorded at the same place are not mixed.
		const start = clip.startTime / TICKS_PER_SECOND;
		next.push(...words.map((word) => ({ ...word, start: end + word.start - start, end: end + word.end - start })));
		end += clip.duration / TICKS_PER_SECOND;
	}
	const heard = narrationWords(inOrder(next));

	/** The clips that say it, from the first that does to the last, and which of the new voice's words they say. */
	const match = (clips: readonly TimelineElement[]) => {
		const said: { clip: number; word: SourceWord }[] = [];
		for (const [clip, element] of clips.entries()) for (const word of narrationWords(inOrder(spokenWords(element, wordsOf) ?? []))) said.push({ clip, word });
		said.sort((a, b) => a.word.start - b.word.start);
		// Clips over each other on a track of captions: no word may begin before the last ends.
		const words = inOrder(said.map(({ word }) => word));
		if (!words.length || words.length !== said.length || Math.max(words.length, heard.length) > MAX_NARRATION_WORDS) return null;
		const { matches } = alignNarration(words, heard);
		const all = clips.map(() => 0), same = clips.map(() => 0);
		for (const { clip } of said) all[clip]++;
		for (const { old } of matches) if (said[old]) same[said[old].clip]++;
		const fits = clips.flatMap((_, i) => (all[i] && same[i] >= all[i] * SAME_SCRIPT ? [i] : []));
		if (!fits.length) return null;
		const first = fits[0], last = fits[fits.length - 1], within = (counts: number[]) => counts.slice(first, last + 1).reduce((sum, count) => sum + count, 0);
		if (within(same) < within(all) * SAME_SCRIPT) return null;
		return { clips: clips.slice(first, last + 1), says: new Set(matches.flatMap(({ old, next: index }) => (said[old] && said[old].clip >= first && said[old].clip <= last ? [index] : []))) };
	};
	const inTime = (clips: readonly TimelineElement[]) => [...clips].sort((a, b) => a.startTime - b.startTime);
	const found = (tracksWithVoice: readonly { name: string; clips: readonly TimelineElement[] }[]) => tracksWithVoice.flatMap(({ name, clips }) => {
		const own = match(inTime(clips));
		return own ? [{ track: name, ...own }] : [];
	}).sort((a, b) => b.says.size - a.says.size);

	// A piece of a voice that says nothing, as a breath, goes with the pieces around it.
	const speaks = (clip: TimelineElement) => "mediaId" in clip && !!clip.mediaId && !!wordsOf(clip.mediaId)?.length;
	let voices = found(tracks.audio.map((track) => ({ name: track.name, clips: track.elements.filter((clip) => !ids.has(clip.id) && speaks(clip)) })));
	// More of the old voice may be heard once its words are here.
	const waiting = tracks.audio.filter(({ elements }) => !voices.length || elements.some((clip) => voices.some(({ clips }) => clips.includes(clip))))
		.flatMap((track): TimelineElement[] => track.elements).find((clip) => !ids.has(clip.id) && !speaks(clip) && "mediaId" in clip && !!clip.mediaId && fetching(clip.mediaId));
	if (waiting) return { refuse: "fetching", clip: waiting };
	voices = voices.reduce<typeof voices>((kept, voice) => {
		// Takes laid on two tracks in turn.
		const other = kept.find(({ says }) => [...voice.says].filter((index) => says.has(index)).length <= voice.says.size * SAID_TWICE);
		if (!other) return [...kept, voice];
		return kept.map((each) => (each === other ? { track: each.track, clips: inTime([...each.clips, ...voice.clips]), says: new Set([...each.says, ...voice.says]) } : each));
	}, []);
	if (!voices.length) {
		voices = found(tracks.overlay.map((track) => ({ name: track.name, clips: track.elements.filter((clip) => clip.type === "text" && clip.caption?.words?.length && !ids.has(clip.captionOf ?? "")) }))).slice(0, 1);
	}
	return { voices: voices.map(({ track, clips, says }) => ({ track, clips, share: says.size / heard.length })) };
}
