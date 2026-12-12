// "Words per caption" on captions already on the timeline: the words keep their times, and the captions
// around them are made again with another count, as the Captions panel would have made them.
import { getElementKeyframes } from "@/animation/keyframe-query";
import type { SourceWord } from "@/media/words";
import { makeCaption } from "@/text/caption";
import type { TextElement, TimelineElement } from "@/timeline";
import { wordsToCues } from "@/transcription/service-captions";
import { generateUUID } from "@/utils/id";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { subtitleEdges } from "./replace-placement";

/** Whether a caption can be made again from its words: its word times are real (not even guesses) and it has no keyframes. */
export function canRechunkCaption(element: TimelineElement): element is TextElement {
	return element.type === "text" && !!element.caption?.words.length && !element.caption.approximate
		&& !element.caption.words.some((word) => word.approximate) && getElementKeyframes({ animations: element.animations }).length === 0;
}

type Word = SourceWord & { highlight?: boolean; from: TextElement; first: boolean };

/** The words a caption shows, in timeline seconds: a trim hides the words before its start and after its end. */
function shownWords(caption: TextElement): Word[] {
	const origin = (caption.startTime - caption.trimStart) / TICKS_PER_SECOND;
	const from = caption.trimStart / TICKS_PER_SECOND;
	const to = (caption.trimStart + caption.duration) / TICKS_PER_SECOND;
	return caption.caption!.words
		.filter((word) => word.start >= from && word.start < to)
		.map((word, index) => ({
			text: word.text, start: origin + word.start, end: origin + Math.min(word.end, to),
			...(word.highlight ? { highlight: true } : {}), from: caption, first: index === 0,
		}));
}

/**
 * The captions of one track made again with at most `wordsPerCue` words each (wordsToCues: a new one
 * after a pause or the end of a sentence), from the times their words keep. `captions` are the ones to
 * change; `track` is every clip of their track. Captions next to each other on the track, linked to
 * the same voice clip, are made again together; another clip between them, a caption left out, or
 * another voice keeps them apart. A caption with guessed word times or keyframes stays as it was
 * (`kept`). Each new caption takes everything else (style, placement, animation, voice link) from the
 * caption its first word was in, and keeps that caption's bottom edge (top edge, for one in the upper
 * half of the frame) when it shows more or fewer lines. The first new caption from a caption keeps its id.
 */
export function rechunkCaptions({ captions, track, wordsPerCue, canvasHeight, ctx }: {
	captions: readonly TextElement[];
	track: readonly TimelineElement[];
	wordsPerCue: number;
	canvasHeight: number;
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}): { removed: string[]; added: TextElement[]; kept: number } {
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
		if (!canRechunkCaption(element)) {
			kept++;
			close();
			continue;
		}
		if (run.length && run[0].captionOf !== element.captionOf) close();
		run.push(element);
	}
	close();
	// A new caption ends before the next clip of the track that stays.
	const changed = new Set(runs.flat().map(({ id }) => id));
	const stays = track.filter(({ id }) => !changed.has(id)).map(({ startTime }) => startTime / TICKS_PER_SECOND);
	const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

	for (const group of runs) {
		const words = group.flatMap(shownWords);
		if (!words.length) continue;
		const cues = wordsToCues(words, { wordsPerCue });
		// The run's own lead-in and tail stay: its first caption starts, and its last ends, where they did.
		const runStart = group[0].startTime / TICKS_PER_SECOND;
		const runEnd = Math.max(...group.map(({ startTime, duration }) => (startTime + duration) / TICKS_PER_SECOND));
		let next = 0;
		const made: TextElement[] = [];
		cues.forEach((cue, index) => {
			const own = words.slice(next, next + cue.words!.length);
			next += own.length;
			const base = own[0].from;
			const start = index === 0 ? Math.min(cue.startTime, runStart) : cue.startTime;
			const end = Math.min(
				index === cues.length - 1 ? Math.max(cue.startTime + cue.duration, runEnd) : cue.startTime + cue.duration,
				...stays.filter((at) => at > start),
			);
			const duration = round(end - start);
			const lead = cue.startTime - start;
			const timed = cue.words!.map((word, at) => ({
				text: word.text, start: round(word.start + lead), end: Math.min(round(word.end + lead), duration),
				...(own[at].highlight ? { highlight: true } : {}),
			}));
			const reuse = own[0].first && !made.some(({ id }) => id === base.id);
			const element: TextElement = {
				...base,
				id: reuse ? base.id : generateUUID(),
				startTime: mediaTimeFromSeconds({ seconds: start }),
				duration: mediaTimeFromSeconds({ seconds: duration }),
				trimStart: mediaTimeFromSeconds({ seconds: 0 }),
				trimEnd: mediaTimeFromSeconds({ seconds: 0 }),
				params: { ...base.params, content: cue.text },
				caption: makeCaption(cue.text, duration, timed),
			};
			// An agentId names one element only.
			if (!reuse) delete element.agentId;
			made.push(keepEdge({ base, element, canvasHeight, ctx }));
		});
		removed.push(...group.map(({ id }) => id));
		added.push(...made);
	}
	return { removed, added, kept };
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
