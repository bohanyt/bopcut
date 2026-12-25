// A caption can belong to the voice clip whose words it shows: it stores the clip's id (`captionOf`).
// An edit to that clip carries over to its captions in the same step, as for transition parts: a
// moved clip takes them along, a trimmed one drops the words it no longer plays, a split one splits
// them between its pieces, and a deleted one takes them with it (pure).
import { followAttached } from "@/attach/links";
import { clipSourceEnd, clipSpeed, sameSpeed } from "@/retime";
import type { CaptionWord } from "@/text/caption";
import type { SceneTracks, TextElement, TimelineElement, TimelineTrack } from "@/timeline";
import { followProperties } from "@/timeline/property-follow";
import { followTransitionSources } from "@/timeline/transition-link";
import { generateUUID } from "@/utils/id";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

type Located = { element: TimelineElement; track: TimelineTrack };

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const retimeOf = (element: TimelineElement) => ("retime" in element ? element.retime : undefined);
const endOf = (element: TimelineElement) => element.startTime + element.duration;
/** The part of its file a clip plays, in ticks of the file. */
const sourceSpan = (clip: TimelineElement) => ({ from: clip.trimStart, to: clipSourceEnd(clip) });
const mediaOf = (element: TimelineElement) => ("mediaId" in element ? element.mediaId : undefined);

function indexById(tracks: SceneTracks): Map<string, Located> {
	const found = new Map<string, Located>();
	for (const track of tracksOf(tracks)) for (const element of track.elements) found.set(element.id, { element, track });
	return found;
}

/** Whether the element is a caption linked to a clip. */
export const isLinkedCaption = (element: TimelineElement): element is TextElement & { captionOf: string } =>
	element.type === "text" && typeof element.captionOf === "string";

/**
 * A piece of a caption cut together with the voice it belongs to: only the words it still covers (by their
 * middle), and their text. Null when none is left. A text without word times stays as it is.
 */
function withItsWords<T extends TimelineElement>(piece: T): T | null {
	if (piece.type !== "text" || !piece.caption?.words.length) return piece;
	const from = piece.trimStart / TICKS_PER_SECOND;
	const to = (piece.trimStart + piece.duration) / TICKS_PER_SECOND;
	const words = piece.caption.words.filter(({ start, end }) => (start + end) / 2 >= from && (start + end) / 2 < to);
	if (words.length === piece.caption.words.length) return piece;
	if (words.length === 0) return null;
	return { ...piece, params: { ...piece.params, content: words.map(({ text }) => text).join(" ") }, caption: { ...piece.caption, words } };
}

/**
 * The tracks after one edit cut captions and the voice they belong to at the same place (`changedByEdit`, so
 * followCaptionSources leaves them alone): each piece of a caption keeps the words it covers, and what comes
 * after the cut belongs to the voice's part after it. `after`: that part's id by the id of the voice clip;
 * `cut`: the pieces of captions; `later`: every caption at or after the end of the cut.
 */
export function shareOutCutCaptions({ tracks, voices, after, cut, later }: {
	tracks: SceneTracks;
	/** Ids of the voice clips the edit cut or moved. */
	voices: ReadonlySet<string>;
	after: ReadonlyMap<string, string>;
	cut: ReadonlySet<string>;
	later: ReadonlySet<string>;
}): SceneTracks {
	const share = <T extends { elements: TimelineElement[] }>(track: T): T => {
		if (!track.elements.some(isLinkedCaption)) return track;
		return { ...track, elements: track.elements.flatMap((element): TimelineElement[] => {
			if (!isLinkedCaption(element) || !voices.has(element.captionOf)) return [element];
			const piece = cut.has(element.id) ? withItsWords(element) : element;
			if (!piece) return [];
			const voice = later.has(element.id) ? after.get(element.captionOf) : undefined;
			return [voice ? { ...piece, captionOf: voice } : piece];
		}) };
	};
	return { ...tracks, main: share(tracks.main), overlay: tracks.overlay.map(share) };
}

/** Whether the caption itself was changed by the edit (moved, trimmed, retyped): then it is left as the edit made it. */
export function changedByEdit(before: TimelineElement, after: TimelineElement): boolean {
	return before.startTime !== after.startTime || before.duration !== after.duration || before.trimStart !== after.trimStart
		|| (before as TextElement).caption !== (after as TextElement).caption || before.params.content !== after.params.content;
}

/**
 * The clips that now play what `clip` played: itself and the pieces this edit split off it (new clips
 * of its file, within what it played and beside it, not a copy over it). Without any, a clip a draft
 * put in its place (`replacement`).
 */
function successorsOf({ clip, was, now, after }: { clip: TimelineElement; was: Map<string, Located>; now: Map<string, Located>; after: SceneTracks }): { pieces: TimelineElement[]; replacement?: TimelineElement } {
	const current = now.get(clip.id)?.element;
	const old = sourceSpan(clip);
	const kept = current ? sourceSpan(current) : undefined;
	const media = mediaOf(clip);
	const pieces = media === undefined ? [] : tracksOf(after).flatMap((track): TimelineElement[] => track.elements).filter((element) => {
		if (was.has(element.id) || element.type !== clip.type || mediaOf(element) !== media) return false;
		const span = sourceSpan(element);
		if (span.from < old.from - 2 || span.to > old.to + 2) return false;
		return !kept || span.to <= kept.from + 2 || span.from >= kept.to - 2;
	});
	const found = [...(current ? [current] : []), ...pieces];
	if (found.length > 0 || clip.agentId === undefined) return { pieces: found };
	// A clip a draft replaced keeps its agentId, wherever it went.
	const replacement = tracksOf(after).flatMap((track): TimelineElement[] => track.elements).find((element) => !was.has(element.id) && element.agentId === clip.agentId);
	return { pieces: [], replacement };
}

const ticks = (value: number) => mediaTime({ ticks: Math.round(value) });
const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/**
 * The captions after an edit: `before` and `after` are one scene's tracks before and after it. Each
 * caption linked to a clip the edit changed follows it: its words stay with the moment of the file
 * they caption. A word whose moment the clip no longer plays is left out, and a caption left with no
 * words goes. A caption the edit changed itself, or a locked one, is left alone. `after` comes back as
 * it is when nothing follows.
 */
export function followCaptionSources({ before, after }: { before: SceneTracks; after: SceneTracks }): SceneTracks {
	if (before === after) return after;
	const linked = tracksOf(after).flatMap((track) => track.elements.filter(isLinkedCaption).map((element) => ({ element, track })));
	if (linked.length === 0) return after;
	const was = indexById(before);
	const now = indexById(after);
	// One clip speaks hundreds of captions: what became of it is looked up once.
	const became = new Map<string, ReturnType<typeof successorsOf>>();
	const replaced = new Map<string, TimelineElement[]>();
	for (const { element: caption, track } of linked) {
		const captionBefore = was.get(caption.id)?.element;
		if (!captionBefore || caption.locked || track.locked || changedByEdit(captionBefore, caption)) continue;
		const source = was.get(caption.captionOf);
		if (!source) continue;
		const clip = source.element;
		if (!became.has(clip.id)) became.set(clip.id, successorsOf({ clip, was, now, after }));
		const { pieces: successors, replacement } = became.get(clip.id)!;
		// Another file in its place (a new take): the caption names the new clip and stays as it is.
		if (replacement) {
			replaced.set(caption.id, [{ ...caption, captionOf: replacement.id }]);
			continue;
		}
		const unchanged = successors.length === 1 && successors[0].id === clip.id && successors[0].startTime === clip.startTime
			&& successors[0].duration === clip.duration && successors[0].trimStart === clip.trimStart && sameSpeed(retimeOf(successors[0]), retimeOf(clip));
		if (unchanged) continue;
		replaced.set(caption.id, follow({ caption, clip, successors }));
	}
	if (replaced.size === 0) return after;
	const swap = <TTrack extends TimelineTrack>(track: TTrack): TTrack =>
		track.elements.some((element) => replaced.has(element.id))
			? { ...track, elements: track.elements.flatMap((element) => replaced.get(element.id) ?? [element]) } as TTrack
			: track;
	return { main: swap(after.main), overlay: after.overlay.map(swap), audio: after.audio.map(swap) };
}

/** The caption, or its pieces, after its clip became `successors` (none: deleted). */
function follow({ caption, clip, successors }: { caption: TextElement & { captionOf: string }; clip: TimelineElement; successors: TimelineElement[] }): TimelineElement[] {
	if (successors.length === 0) return [];
	// Timeline ticks of the caption, to ticks of the clip's file (as the clip played it before the edit), and back through a successor.
	const speed = clipSpeed(clip);
	const toSource = (time: number) => clip.trimStart + speed.sourceAt(time - clip.startTime);
	const toTimeline = (piece: TimelineElement, source: number) => piece.startTime + clipSpeed(piece).clipAt(source - piece.trimStart);
	const holder = (source: number) => successors.find((piece) => {
		const { from, to } = sourceSpan(piece);
		return source >= from && source < to;
	});
	const at = (seconds: number) => caption.startTime + seconds * TICKS_PER_SECOND - caption.trimStart;
	// A text without word timings counts as one word over its whole length.
	const timed = !!caption.caption?.words.length;
	const words: CaptionWord[] = timed ? caption.caption!.words : [{
		text: String(caption.params.content ?? ""), start: caption.trimStart / TICKS_PER_SECOND, end: (caption.trimStart + caption.duration) / TICKS_PER_SECOND,
	}];

	// The clip only moved (or opened up): the caption moves by as much and keeps its keys.
	const only = successors.length === 1 ? successors[0] : undefined;
	if (only && sameSpeed(retimeOf(only), retimeOf(clip)) && sourceSpan(only).from <= sourceSpan(clip).from && sourceSpan(only).to >= sourceSpan(clip).to) {
		const shift = toTimeline(only, toSource(caption.startTime)) - caption.startTime;
		return [{ ...caption, startTime: ticks(caption.startTime + shift), captionOf: only.id }];
	}

	// Otherwise each word goes with the piece that plays its moment, and each piece's words make a caption.
	const groups: { piece: TimelineElement; words: { word: CaptionWord; index: number }[] }[] = [];
	for (const [index, word] of words.entries()) {
		const piece = holder(toSource(at((word.start + word.end) / 2)));
		if (!piece) continue;
		const last = groups.at(-1);
		if (last?.piece === piece) last.words.push({ word, index });
		else groups.push({ piece, words: [{ word, index }] });
	}
	return groups.flatMap(({ piece, words: kept }, order) => {
		const map = (time: number) => toTimeline(piece, toSource(time));
		const first = kept[0], last = kept[kept.length - 1];
		// The caption's own lead-in and tail stay where it had them, inside the piece.
		const start = Math.max(piece.startTime, first.index === 0 ? map(caption.startTime) : map(at(first.word.start)));
		const end = Math.min(endOf(piece), last.index === words.length - 1 ? map(endOf(caption)) : map(at(last.word.end)));
		if (end - start <= 0) return [];
		const seconds = (time: number) => round(Math.max(0, Math.min(end - start, time - start)) / TICKS_PER_SECOND);
		const moved = kept.map(({ word }) => ({ ...word, start: seconds(map(at(word.start))), end: seconds(map(at(word.end))) }));
		const whole = kept.length === words.length;
		const element: TextElement = {
			...caption,
			id: order === 0 ? caption.id : generateUUID(),
			startTime: ticks(start), duration: ticks(end - start), trimStart: ticks(0), trimEnd: ticks(0),
			captionOf: piece.id,
			params: whole ? caption.params : { ...caption.params, content: moved.map(({ text }) => text).join(" ") },
			...(timed && { caption: { ...caption.caption!, words: moved } }),
		};
		// A piece is a new element: an agentId names one element only.
		if (order > 0) delete element.agentId;
		return [element];
	});
}

/**
 * Transition parts and captions follow the clips they belong to (see followTransitionSources and
 * followCaptionSources), attached clips what they are attached to (see followAttached), and single properties the one of
 * another clip they follow (see followProperties). `space`: in a 3D scene.
 */
export function followClipLinks({ before, after, space }: { before: SceneTracks; after: SceneTracks; space?: boolean }): SceneTracks {
	const attached = followAttached({ before, after: followCaptionSources({ before, after: followTransitionSources({ before, after }) }), space });
	return followProperties({ before, after: attached });
}
