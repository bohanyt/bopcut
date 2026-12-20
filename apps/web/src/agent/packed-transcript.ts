import { parseSourceWords, type SourceWord } from "@/media/words";
import { hasSpeedRamp, speedCurve, type SpeedCurve } from "@/retime/curve";
import { isSourceAudioEnabled } from "@/timeline/audio-separation";
import { isElementMuted } from "@/timeline/audio-state";
import { expandCompoundAudioTracks } from "@/timeline/compound";
import { isTrackSilent } from "@/timeline/track-capabilities";
import type { AudioElement, RetimeConfig, TScene, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { orderedTracks } from "./scene-graph";

export type TranscriptMedia = {
	id: string; name: string; duration?: number; hasAudio?: boolean; words?: SourceWord[];
};
type TimedWord = { start: number; end: number; sourceStart: number; sourceEnd: number; text: string };
export type Phrase = TimedWord & { cutStart?: boolean; cutEnd?: boolean; words?: TimedWord[] };
export type TranscriptClip = { id: string; name: string; media: string; mediaId?: string; mediaNameAmbiguous?: boolean; start: number; end: number;
	sourceStart: number; sourceEnd: number; known: boolean; phrases: Phrase[];
	/** The speed of a clip on a speed ramp. */
	retime?: RetimeConfig };
export const PHRASE_GAP = 0.5;
const MAX_PHRASE_SECONDS = 12;
const MAX_PHRASE_WORDS = 25;
const text = (value: string) => value.replace(/\s+/g, " ").trim();

/** Whether a word goes on the line of the words before it: no long pause, and the line not too long already. */
export const joinsPhrase = (line: { start: number; end: number; words: number }, word: { start: number; end: number }): boolean =>
	word.start - line.end < PHRASE_GAP - 1e-9 && line.words < MAX_PHRASE_WORDS && word.end - line.start <= MAX_PHRASE_SECONDS;

/** The words heard from `start` to `end` (timeline seconds) of a clip that plays its source from `sourceStart` on at `speed`. */
export function mapPhrases(words: SourceWord[], start: number, end: number, sourceStart: number, speed: SpeedCurve = speedCurve({ trimStart: 0 }), groupWords = true): Phrase[] {
	const phrases: Phrase[] = [];
	const sourceEnd = sourceStart + speed.sourceAt(end - start);
	for (const word of words) {
		if (word.start >= sourceEnd) break;
		if (word.end <= sourceStart) continue;
		const label = text(word.text);
		if (!label) continue;
		const a = Math.max(sourceStart, word.start);
		const b = Math.min(sourceEnd, word.end);
		const at = start + speed.clipAt(a - sourceStart);
		const until = start + speed.clipAt(b - sourceStart);
		const previous = phrases.at(-1);
		const timed = { start: at, end: until, sourceStart: a, sourceEnd: b, text: label };
		if (groupWords && previous && joinsPhrase({ start: previous.start, end: previous.end, words: previous.words?.length ?? 1 }, timed)) {
			(previous.words ??= [{ ...previous }]).push(timed);
			previous.end = Math.max(previous.end, until);
			previous.sourceEnd = Math.max(previous.sourceEnd, b);
			previous.text += " " + label;
		} else {
			phrases.push({
				...timed,
				...(!groupWords && a - word.start > 1e-9 && { cutStart: true }),
				...(!groupWords && word.end - b > 1e-9 && { cutEnd: true }),
			});
		}
	}
	return phrases;
}

const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;

/** A clip heard on the timeline, from `start` to `end` (timeline seconds), reading its source from `sourceStart` at `speed`. */
export type AudibleClip<M extends TranscriptMedia = TranscriptMedia> = {
	element: VideoElement | AudioElement; asset: M | undefined; start: number; end: number; sourceStart: number; speed: SpeedCurve;
};

/** The video and audio clips heard on the timeline (compound clips opened up) between `from` and `to` seconds. */
export function audibleClips<M extends TranscriptMedia>(root: TScene, scenes: TScene[], media: readonly M[], {
	from = 0, to = Infinity,
}: { from?: number; to?: number } = {}): AudibleClip<M>[] {
	const assets = new Map(media.map((asset) => [asset.id, asset]));
	const clips: AudibleClip<M>[] = [];
	for (const track of orderedTracks(expandCompoundAudioTracks({ tracks: root.tracks, scenes }))) {
		if (isTrackSilent(track)) continue;
		for (const element of track.elements) {
			if ((element.type !== "video" && element.type !== "audio") || isElementMuted({ element })) continue;
			const asset = "mediaId" in element ? assets.get(element.mediaId) : undefined;
			if (element.type === "video" && (asset?.hasAudio === false || !isSourceAudioEnabled({ element }))) continue;
			const start = Math.max(from, seconds(element.startTime));
			const end = Math.min(to, seconds(element.startTime + element.duration));
			if (end <= start) continue;
			const trimStart = seconds(element.trimStart);
			const heardFrom = (sourceStart: number) => speedCurve({ retime: element.retime, trimStart: sourceStart, unit: TICKS_PER_SECOND });
			const sourceStart = trimStart + heardFrom(trimStart).sourceAt(start - seconds(element.startTime));
			clips.push({ element, asset, start, end, speed: heardFrom(sourceStart), sourceStart });
		}
	}
	return clips;
}

export function timelineTranscript(root: TScene, scenes: TScene[], media: readonly TranscriptMedia[], {
	from = 0, to = Infinity, groupWords = true,
}: { from?: number; to?: number; groupWords?: boolean } = {}): TranscriptClip[] {
	const names = new Map<string, number>();
	for (const { name } of media) names.set(name, (names.get(name) ?? 0) + 1);
	const words = new Map<string, SourceWord[]>();
	const result: TranscriptClip[] = [];
	for (const { element, asset, start, end, speed, sourceStart } of audibleClips(root, scenes, media, { from, to })) {
		if (asset && !words.has(asset.id)) words.set(asset.id, parseSourceWords(asset.words) ?? []);
		const knownWords = asset ? words.get(asset.id) ?? [] : [];
		result.push({ id: element.id, name: element.name, media: asset?.name ?? element.name, mediaId: asset?.id,
			mediaNameAmbiguous: !!asset && (names.get(asset.name) ?? 0) > 1,
			start, end, sourceStart, sourceEnd: sourceStart + speed.sourceAt(end - start), ...(hasSpeedRamp(element.retime) && { retime: element.retime }),
			known: knownWords.length > 0, phrases: mapPhrases(knownWords, start, end, sourceStart, speed, groupWords) });
	}
	return result.sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function sourceTranscript(media: TranscriptMedia, mediaNameAmbiguous = false): TranscriptClip {
	const words = parseSourceWords(media.words) ?? [];
	const end = Math.max(media.duration ?? 0, words.reduce((maximum, word) => Math.max(maximum, word.end), 0));
	return { id: media.id, name: media.name, media: media.name, mediaId: media.id, mediaNameAmbiguous, start: 0, end, sourceStart: 0, sourceEnd: end,
		known: words.length > 0, phrases: mapPhrases(words, 0, end, 0) };
}

const MAX_BYTES = 19_500;
/** What an answer may hold before its last lines (what was left out, where to read on). */
export const MAX_CONTENT_BYTES = MAX_BYTES - 150;
const fmt = (second: number) => Number(second.toFixed(2)).toString();
export const interval = (start: number, end: number) => `${fmt(start)}-${fmt(end)}`;

/** The part of a transcript to read, in its own seconds. A word belongs where it starts, so parts in a row hold each word once. */
export type TranscriptRange = { from?: number; to?: number };
/** Half a millisecond: a start named in an answer is rounded to milliseconds. */
const ROUNDING = 0.0005;
export const startsIn = (start: number, { from = 0, to = Infinity }: TranscriptRange): boolean =>
	(from === 0 || start >= from - ROUNDING) && start < to - ROUNDING;
export const readOn = (second: number) => `Read on with from=${Number(second.toFixed(3))}.`;

/** The words of a phrase that start in the range, or null when none do. */
function phraseIn(phrase: Phrase, range: TranscriptRange): Phrase | null {
	const words = phrase.words ?? [phrase];
	const kept = words.filter((word) => startsIn(word.start, range));
	if (kept.length === words.length) return phrase;
	if (!kept.length) return null;
	return { ...kept[0], end: Math.max(...kept.map((word) => word.end)), sourceEnd: Math.max(...kept.map((word) => word.sourceEnd)),
		text: kept.map((word) => word.text).join(" "), words: kept };
}

/** Stable text with a bounded UTF-8 size. Each clip label is emitted only once, with the same number in every range. */
export function packTranscript(clips: TranscriptClip[], mode: "timeline" | "source", total: number, range: TranscriptRange = {}): string {
	const from = range.from ?? 0;
	const end = Math.min(total, range.to ?? Infinity);
	const heading = mode === "timeline"
		? "# timeline seconds | source seconds | preceding gap | clip | known words"
		: "# source seconds | preceding gap | media | known words";
	const events: { at: number; clip: number; phrase?: Phrase }[] = [];
	const mediaCounts = new Map<string, number>();
	const mediaLabels = new Map<string, string>();
	clips.forEach((clip, index) => {
		if ((from > 0 && clip.end <= from) || (range.to !== undefined && clip.start >= range.to)) return;
		events.push({ at: clip.start, clip: index });
		if (clip.mediaId && (clip.media !== clip.name || clip.mediaNameAmbiguous)) {
			mediaCounts.set(clip.mediaId, (mediaCounts.get(clip.mediaId) ?? 0) + 1);
		}
		for (const whole of clip.phrases) {
			const phrase = phraseIn(whole, range);
			if (phrase) events.push({ at: phrase.start, clip: index, phrase });
		}
	});
	events.sort((a, b) => a.at - b.at || a.clip - b.clip);
	const lines = [heading];
	const encoder = new TextEncoder();
	let size = encoder.encode(heading).length + 1;
	let spokenEnd = from;
	let truncated = false;
	const append = (line: string) => {
		const bytes = encoder.encode(line).length + 1;
		if (size + bytes >= MAX_CONTENT_BYTES) {
			truncated = true;
			return false;
		}
		size += bytes;
		lines.push(line);
		return true;
	};
	let omittedAt: number | undefined;
	for (const [index, { at, clip, phrase }] of events.entries()) {
		omittedAt = Math.max(at, from);
		const label = `#${clip + 1}`;
		const item = clips[clip];
		if (phrase) {
			const format = (part: TimedWord) => {
				const source = mode === "timeline" ? `|${interval(part.sourceStart, part.sourceEnd)} ` : "";
				return `${interval(part.start, part.end)} ${source}+${fmt(Math.max(0, part.start - spokenEnd))} ${label} ${part.text}`;
			};
			if (!append(format(phrase))) {
				const words = phrase.words ?? [];
				for (let count = words.length - 1; count > 0; count--) {
					const prefix = words.slice(0, count);
					if (append(format({ ...phrase, end: Math.max(...prefix.map((word) => word.end)),
						sourceEnd: Math.max(...prefix.map((word) => word.sourceEnd)), text: prefix.map((word) => word.text).join(" ") }))) {
						// Someone else can speak before this clip's next word.
						omittedAt = Math.min(words[count].start, events[index + 1]?.at ?? Infinity);
						break;
					}
				}
				break;
			}
			spokenEnd = Math.max(spokenEnd, phrase.end);
			continue;
		}
		const mediaName = text(item.media) + (item.mediaNameAmbiguous ? ` [${item.mediaId}]` : "");
		let media = item.name === item.media && !item.mediaNameAmbiguous ? "" : ` (${mediaName})`;
		if (media && item.mediaId && (mediaCounts.get(item.mediaId) ?? 0) > 1) {
			let reference = mediaLabels.get(item.mediaId);
			if (!reference) {
				reference = `@${mediaLabels.size + 1}`;
				mediaLabels.set(item.mediaId, reference);
				if (!append(`${reference} ${mediaName}`)) break;
			}
			media = " " + reference;
		}
		const source = mode === "timeline" ? ` |${interval(item.sourceStart, item.sourceEnd)}` : "";
		const coverage = !item.known ? " [no words stored]" : !item.phrases.length ? " [no known words in this span]" : "";
		if (!append(`${label} ${interval(item.start, item.end)}${source} ${text(item.name)}${media}${coverage}`)) break;
	}
	if (!truncated) {
		omittedAt = spokenEnd;
		if (end > spokenEnd) append(`# No known words ${interval(spokenEnd, end)}`);
		if (!events.length) append("# No audible clips.");
	}
	if (truncated) lines.push(`# Truncated at the output size limit. Entries omitted from ${fmt(omittedAt ?? 0)}s through ${fmt(end)}s. ${readOn(omittedAt ?? 0)}`);
	return lines.join("\n") + "\n";
}
