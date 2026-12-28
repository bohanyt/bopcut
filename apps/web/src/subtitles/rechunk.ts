// "Words per caption" on captions already on the timeline: the words keep their times, and the captions
// around them are made again with another count, as the Captions panel would have made them.
import { isPathAnimated } from "@/animation/rule-edits";
import type { SourceWord } from "@/media/words";
import { captionTokens, fittedCaption } from "@/text/caption";
import type { SceneTracks, TextElement, TimelineElement } from "@/timeline";
import { followClipLinks } from "@/timeline/caption-link";
import { changedHumanFields, withHumanFields } from "@/timeline/human-fields";
import { MIN_CAPTION_DURATION_SECONDS } from "@/transcription/caption-defaults";
import { wordsToCues } from "@/transcription/service-captions";
import { generateUUID } from "@/utils/id";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { subtitleEdges } from "./replace-placement";

/** Whether a caption can be made again from its words: it has some, and no keyframes. */
export function canRechunkCaption(element: TimelineElement): element is TextElement {
	return element.type === "text" && !!element.caption?.words.length
		&& !Object.keys(element.animations ?? {}).some((propertyPath) => isPathAnimated({ animations: element.animations, propertyPath }));
}

type Word = SourceWord & { highlight?: boolean; approximate?: boolean; from: TextElement };

/**
 * The words a caption shows, in timeline seconds, one per token (old data may hold two words in one):
 * a trim hides the words outside it, and a word it cuts keeps its shown part. A guessed time stays marked as one.
 */
function shownWords(caption: TextElement): Word[] {
	const origin = (caption.startTime - caption.trimStart) / TICKS_PER_SECOND;
	const from = caption.trimStart / TICKS_PER_SECOND;
	const to = (caption.trimStart + caption.duration) / TICKS_PER_SECOND;
	const { words, approximate } = caption.caption!;
	// Old data says it of the caption only.
	const all = approximate && !words.some((word) => word.approximate);
	return words
		.filter((word) => word.end > from && word.start < to)
		.flatMap((word) => {
			const start = Math.max(word.start, from);
			const tokens = captionTokens(word.text);
			const step = (Math.min(word.end, to) - start) / Math.max(1, tokens.length);
			return tokens.map((text, index) => ({
				text, start: origin + start + step * index, end: origin + start + step * (index + 1),
				...(word.highlight ? { highlight: true } : {}), ...(all || word.approximate ? { approximate: true } : {}), from: caption,
			}));
		});
}

/**
 * Where a caption ends, in timeline seconds; for one that lasts past its last word only because it would be too
 * short otherwise (wordsToCues), where that word ends.
 */
function ownEnd(caption: TextElement): number {
	const end = (caption.startTime + caption.duration) / TICKS_PER_SECOND;
	const words = shownWords(caption);
	const spoken = Math.max(...words.map((word) => word.end));
	return end > spoken && Math.abs(end - words[0].start - MIN_CAPTION_DURATION_SECONDS) < 0.002 ? spoken : end;
}

/**
 * The captions of one track made again with at most `wordsPerCue` words each (wordsToCues: a new one
 * after a pause or the end of a sentence), from the times their words keep. `captions` are the ones to
 * change; `track` is every clip of their track. Captions next to each other on the track, linked to
 * the same voice clip, are made again together; another clip between them, a caption left out, or
 * another voice keeps them apart. A caption with keyframes stays as it was (`kept`); `guessed` are the new
 * ones with a word whose time is a guess. Each new caption takes everything else (style, placement, animation, voice link) from the
 * caption its first word was in, and keeps that caption's bottom edge (top edge, for one in the upper
 * half of the frame) when it shows more or fewer lines. The first new caption a caption gives its look
 * to keeps that caption's id (and agent id, transition links and human-edit marks); the others are new
 * clips without them, with the agent id `nameOf` gives a piece of that caption. With `human`, a kept agent caption marks its new timing and words as the human's.
 */
export function rechunkCaptions({ captions, track, wordsPerCue, canvasHeight, ctx, human = false, nameOf }: {
	captions: readonly TextElement[];
	track: readonly TimelineElement[];
	wordsPerCue: number;
	canvasHeight: number;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	human?: boolean;
	nameOf?: (caption: TextElement) => string | undefined;
}): { removed: string[]; added: TextElement[]; kept: number; guessed: number } {
	const chosen = new Set(captions.map(({ id }) => id));
	const removed: string[] = [];
	const added: TextElement[] = [];
	let kept = 0;
	// Runs of captions to make again together.
	const runs: TextElement[][] = [];
	let run: TextElement[] = [];
	const close = () => {
		if (run.length) runs.push(run);
		run = [];
	};
	for (const element of [...track].sort((a, b) => a.startTime - b.startTime)) {
		if (!chosen.has(element.id)) {
			close();
			continue;
		}
		// A caption trimmed to show none of its words has nothing to give: it stays.
		if (!canRechunkCaption(element) || !shownWords(element).length) {
			kept++;
			close();
			continue;
		}
		if (run.length && run[0].captionOf !== element.captionOf) close();
		run.push(element);
	}
	close();
	const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

	for (const group of runs) {
		// A new caption ends before the next clip of the track that is not one of this run's captions
		// (the next run's first caption starts where it did).
		const own = new Set(group.map(({ id }) => id));
		const limits = track.filter(({ id }) => !own.has(id)).map(({ startTime }) => startTime / TICKS_PER_SECOND);
		const words = group.flatMap(shownWords);
		const cues = wordsToCues(words, { wordsPerCue });
		// The run's own lead-in and tail stay: its first caption starts, and its last ends, where they did.
		// The time a short last caption got to be readable is no tail: with more words it may not need it.
		const runStart = group[0].startTime / TICKS_PER_SECOND;
		const runEnd = Math.max(...group.map(ownEnd));
		let next = 0;
		const made: TextElement[] = [];
		for (const [index, cue] of cues.entries()) {
			const mine = words.slice(next, next + cue.words!.length);
			next += mine.length;
			const base = mine[0].from;
			const start = index === 0 ? Math.min(cue.startTime, runStart) : cue.startTime;
			const end = Math.min(
				index === cues.length - 1 ? Math.max(cue.startTime + cue.duration, runEnd) : cue.startTime + cue.duration,
				...limits.filter((at) => at > start),
			);
			const duration = round(end - start);
			// Clips already overlapping on the track (an old project) leave no room: the run stays as it was.
			if (duration <= 0) break;
			const lead = cue.startTime - start;
			const timed = cue.words!.map((word, at) => ({
				text: word.text, start: round(word.start + lead), end: Math.min(round(word.end + lead), duration),
				...(mine[at].highlight ? { highlight: true } : {}), ...(mine[at].approximate ? { approximate: true } : {}),
			}));
			const reuse = !made.some(({ id }) => id === base.id);
			let element: TextElement = {
				...base,
				id: reuse ? base.id : generateUUID(),
				startTime: mediaTimeFromSeconds({ seconds: start }),
				duration: mediaTimeFromSeconds({ seconds: duration }),
				trimStart: mediaTimeFromSeconds({ seconds: 0 }),
				trimEnd: mediaTimeFromSeconds({ seconds: 0 }),
				params: { ...base.params, content: cue.text },
				caption: fittedCaption({ text: cue.text, duration, words: timed }),
			};
			if (!reuse) {
				// A new clip: an agent id, human-edit marks and transition links name one clip only.
				delete element.agentId;
				delete element.humanFields;
				delete element.transitionOf;
				delete element.transitionFrom;
				const name = nameOf?.(base);
				if (name) element.agentId = name;
			} else if (human && base.agentId) {
				const timing = changedHumanFields(base, element).filter((field) => field === "start" || field === "duration" || field === "trimStart" || field === "caption");
				element = withHumanFields(element, [...(base.humanFields ?? []), ...timing]);
			}
			made.push(keepEdge({ base, element, canvasHeight, ctx }));
		}
		if (made.length < cues.length) {
			kept += group.length;
			continue;
		}
		removed.push(...group.map(({ id }) => id));
		added.push(...made);
	}
	return { removed, added, kept, guessed: added.filter(({ caption }) => caption?.approximate).length };
}

/** `rechunkCaptions` on a track of a timeline: the timeline after it, where what is linked to a caption follows it. */
export function rechunkTrack({ tracks, trackId, ...options }: { tracks: SceneTracks; trackId: string } & Omit<Parameters<typeof rechunkCaptions>[0], "track">): ReturnType<typeof rechunkCaptions> & { tracks: SceneTracks } {
	const own = [...tracks.overlay, tracks.main].find(({ id }) => id === trackId);
	const result = rechunkCaptions({ ...options, track: own?.elements ?? [] });
	const removed = new Set(result.removed);
	const withChunks = <T extends { id: string; elements: TimelineElement[] }>(lane: T): T =>
		lane.id !== trackId ? lane : {
			...lane,
			elements: [...lane.elements.filter(({ id }) => !removed.has(id)), ...result.added].sort((a, b) => a.startTime - b.startTime),
		};
	return { ...result, tracks: followClipLinks({ before: tracks, after: { ...tracks, main: withChunks(tracks.main), overlay: tracks.overlay.map(withChunks) } }) };
}

/** `element` moved up or down so its text keeps `base`'s edge: the bottom in the lower half of the frame, the top in the upper half, else the middle. */
function keepEdge({ base, element, canvasHeight, ctx }: {
	base: TextElement;
	element: TextElement;
	canvasHeight: number;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}): TextElement {
	const was = subtitleEdges({ element: base, canvasHeight, ctx });
	const now = subtitleEdges({ element, canvasHeight, ctx });
	const shift = was.top >= 0 ? was.bottom - now.bottom : was.bottom <= 0 ? was.top - now.top : 0;
	if (Math.abs(shift) < 0.5) return element;
	return { ...element, params: { ...element.params, "transform.positionY": Math.round((now.y + shift) * 100) / 100 } };
}
