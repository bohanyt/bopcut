// The glossary applied to text already on the timeline (Captions panel → Glossary): its fixes, and its
// keywords highlighted in captions.
import { type CaptionWord, distributeWordTimings, reconcileCaptionEdit } from "@/text/caption";
import type { SceneTracks, TextElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { fixText, type GlossaryFix, keywordWords } from "@/transcription/glossary";
import type { SubtitleCue } from "./types";

type Keywords = readonly (readonly string[])[];

/** The words with every keyword highlighted, or null when none was left to highlight (highlights already there stay). */
export function highlightKeywords<T extends Pick<CaptionWord, "text" | "highlight">>({ words, keywords }: { words: readonly T[]; keywords: Keywords }): T[] | null {
	const marked = keywordWords({ words: words.map(({ text }) => text), keywords });
	if (!marked.some((keyword, index) => keyword && !words[index].highlight)) return null;
	return words.map((word, index) => (marked[index] && !word.highlight ? { ...word, highlight: true } : word));
}

/**
 * Updates for every text clip of the scene that the glossary changes: a fix in its text, or a keyword a
 * caption does not highlight yet. Locked tracks and clips are left as they are. Word timings follow the
 * text: the update keeps the words that stay and gives a replaced phrase the time of the words it
 * replaces (text/caption.ts editCaptionText). Highlights already set (word chips) stay.
 */
export function glossaryCaptionUpdates({ tracks, fixes, keywords = [] }: { tracks: SceneTracks; fixes: readonly GlossaryFix[]; keywords?: Keywords }): ElementUpdate[] {
	if (!fixes.length && !keywords.length) return [];
	const updates: ElementUpdate[] = [];
	for (const track of tracks.overlay) {
		if (track.type !== "text" || track.locked) continue;
		for (const element of track.elements) {
			if (element.locked || element.type !== "text") continue;
			const content = String(element.params.content ?? "");
			const fixed = fixText(content, fixes);
			const params = fixed === content ? element.params : { ...element.params, content: fixed };
			// The caption's words as the fix leaves them, then its keywords.
			const edited: TextElement = fixed === content ? element : reconcileCaptionEdit(element, { ...element, params });
			const words = edited.caption ? highlightKeywords({ words: edited.caption.words, keywords }) : null;
			if (fixed === content && !words) continue;
			const caption = words ? { ...edited.caption!, words } : edited.caption;
			updates.push({
				trackId: track.id, elementId: element.id,
				patch: { params, ...(caption !== element.caption ? { caption, trimEnd: edited.trimEnd } : {}) },
			});
		}
	}
	return updates;
}

/**
 * Captions about to be made with the glossary's keywords highlighted. A caption without word times gets
 * even ones (as it would anyway) so its keywords can be marked.
 */
export function highlightCueKeywords({ cues, keywords }: { cues: readonly SubtitleCue[]; keywords: Keywords }): SubtitleCue[] {
	if (!keywords.length) return [...cues];
	return cues.map((cue) => {
		const words = cue.words ?? (cue.duration > 0 ? distributeWordTimings(cue.text, cue.duration).words : undefined);
		const marked = words && highlightKeywords({ words, keywords });
		return marked ? { ...cue, words: marked } : cue;
	});
}
