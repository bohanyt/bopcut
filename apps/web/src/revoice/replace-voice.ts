// The voice of a video, read again: the new recording takes the old one's place, and the clips, keyframes,
// captions and notes timed to the old words go to the same words of the new one (pure). Used by the
// `replace-voice` draft op.
import { alignNarration, narrationWords } from "@/agent/narration-alignment";
import type { SourceWord } from "@/media/words";
import { clipSpeed } from "@/retime";
import type { AudioTrack, SceneTracks, TimelineElement, TimelineTrack, TScene, UploadAudioElement } from "@/timeline";
import { followClipLinks } from "@/timeline/caption-link";
import { buildUploadAudioElement } from "@/timeline/element-utils";
import { isLockedElement, lockedClipError } from "@/timeline/lock";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { playedSpan } from "@/timeline/word-cuts";
import { generateUUID } from "@/utils/id";
import { mediaTime, mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import type { FrameRate } from "opencut-wasm";
import { layVoice, oneAfterAnother, type Recording } from "./lay-voice";
import { type Retimed, retimeScene, toFrame } from "./retime-clips";
import { voiceMap } from "./time-map";
import { VoiceError } from "./voice-error";

/** The least part of the old words that the new voice says. With fewer it is another script: nothing can follow it. */
export const SAME_SCRIPT = 0.5;
/** Stands for the track made for the voice until it is done. */
const VOICE_TRACK = "new voice";
/** Changed passages told, at most. */
const PASSAGES = 12;

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;
const round = (value: number, by = 100) => Math.round(value * by) / by;
const nameOf = (clip: TimelineElement) => clip.agentId ?? clip.name;

/** A passage the two voices do not say alike; `at`: where the new voice is then (seconds). */
export interface Passage { at: number; was: string; now: string }
export interface ReplacedVoice extends Retimed {
	/** The new voice's clips, in order. */
	voice: string[];
	/** How long the voice was and is, from its first word to its last (seconds). */
	seconds: [was: number, now: number];
	changed: Passage[]; moreChanged: number;
}

/** The words a clip says, at their places on the timeline (seconds): those of its recording, or of a caption. */
export function spokenWords(clip: TimelineElement, wordsOf: (mediaId: string) => readonly SourceWord[] | undefined): SourceWord[] | undefined {
	const start = seconds(clip.startTime), end = seconds(clip.startTime + clip.duration);
	if (clip.type === "text") {
		const own = clip.caption?.words;
		return own?.length ? own.map((word) => ({ text: word.text, start: start - seconds(clip.trimStart) + word.start, end: start - seconds(clip.trimStart) + word.end }))
			.filter((word) => (word.start + word.end) / 2 >= start && (word.start + word.end) / 2 < end) : undefined;
	}
	const words = "mediaId" in clip && clip.mediaId ? wordsOf(clip.mediaId) : undefined;
	if (!words) return undefined;
	const { from, to } = playedSpan(clip);
	const speed = clipSpeed(clip, TICKS_PER_SECOND);
	const at = (source: number) => start + speed.clipAt(Math.min(to, Math.max(from, source)) - from);
	return words.filter((word) => (word.start + word.end) / 2 >= from && (word.start + word.end) / 2 < to).map((word) => ({ text: word.text, start: at(word.start), end: at(word.end) }));
}

/** In order, with a length and none over the next, as lining up needs them. */
export function inOrder(words: readonly SourceWord[]): SourceWord[] {
	const result: SourceWord[] = [];
	for (const word of [...words].sort((a, b) => a.start - b.start || a.end - b.end)) {
		if (!word.text.trim()) continue;
		const start = Math.max(word.start, result[result.length - 1]?.end ?? 0);
		result.push({ ...word, start, end: Math.max(word.end, start + 0.001) });
	}
	return result;
}

/** What the two voices do not say alike, in order. */
function passages(old: readonly SourceWord[], next: readonly SourceWord[], matches: readonly { old: number; next: number }[]): Passage[] {
	const found: Passage[] = [];
	let i = 0, j = 0;
	for (const match of [...matches, { old: old.length, next: next.length }]) {
		const was = old.slice(i, match.old), now = next.slice(j, match.next);
		// A word heard almost alike was lined up already; here one side says something else.
		if (was.length || now.length) found.push({ at: round(now[0]?.start ?? next[match.next]?.start ?? next[next.length - 1].end), was: was.map(({ text }) => text).join(" "), now: now.map(({ text }) => text).join(" ") });
		[i, j] = [match.old + 1, match.next + 1];
	}
	return found;
}

/**
 * The scenes with a new voice in `sceneId`. `old`: the clips of the old voice, or captions with its words.
 * `recordings` are laid out where the old voice was; `placed` are clips of the new voice that are on the
 * timeline already. They stay where they are, unless the old voice is somewhere else: then they go there as they
 * are to each other. `keep`: clips that stay where they are. `guessed`: the new words' times are guesses, which
 * the captions then say of theirs. Throws with a reason when nothing can follow.
 */
export function replaceVoice({ scenes, sceneId, old: oldIds, recordings, placed = [], keep = [], wordsOf, guessed, fps }: {
	scenes: readonly TScene[]; sceneId: string; old: readonly string[];
	recordings?: readonly Recording[]; placed?: readonly string[]; keep?: readonly string[];
	wordsOf: (mediaId: string) => readonly SourceWord[] | undefined; guessed?: boolean; fps: FrameRate;
}): { scenes: TScene[]; told: ReplacedVoice } {
	const scene = scenes.find(({ id }) => id === sceneId)!;
	const all = tracksOf(scene.tracks).flatMap((track) => track.elements.map((element: TimelineElement) => ({ element, track })));
	const clipsOf = (ids: readonly string[]) => all.filter(({ element }) => ids.includes(element.id)).sort((a, b) => a.element.startTime - b.element.startTime);
	const oldClips = clipsOf(oldIds);
	let newClips = clipsOf(placed);
	const say = ({ element }: (typeof all)[number]) => {
		const words = spokenWords(element, wordsOf);
		if (!words) throw new VoiceError("no-words", `${nameOf(element)} has no words with their times; get its words first`, element.name);
		return words;
	};
	const raw = inOrder(oldClips.flatMap(say));
	if (!raw.length) throw new VoiceError("silent", "the old voice says nothing on this timeline", oldClips[0]?.element.name);
	const old = narrationWords(raw);
	const laid = recordings && oneAfterAnother(recordings);
	let heard = narrationWords(inOrder(laid ? laid.words : newClips.flatMap(say)));
	if (!heard.length) throw new VoiceError("silent", "the new voice says nothing", newClips[0]?.element.name);
	const fixed = oldClips.find(({ element, track }) => element.type === "audio" && isLockedElement(track, element))?.element;
	if (fixed) throw new VoiceError("locked", lockedClipError(fixed).message, fixed.name);
	// Recorded after the end, or before the old voice begins: brought to where that is said.
	const frame = (ticks: number) => toFrame(ticks, fps);
	const away = !laid && (heard[0].start >= old[old.length - 1].end || heard[heard.length - 1].end <= old[0].start);
	if (away) {
		const held = newClips.find(({ element, track }) => isLockedElement(track, element))?.element;
		if (held) throw new VoiceError("locked", lockedClipError(held).message, held.name);
		const by = Math.max(frame((old[0].start - heard[0].start) * TICKS_PER_SECOND), -newClips[0].element.startTime);
		newClips = newClips.map(({ element, track }) => ({ track, element: { ...element, startTime: mediaTime({ ticks: element.startTime + by }) } as TimelineElement }));
		heard = narrationWords(inOrder(newClips.flatMap(say)));
	}
	const { matches } = alignNarration(old, heard);
	if (matches.length < old.length * SAME_SCRIPT) {
		throw new VoiceError("other-script", `only ${matches.length} of the old voice's ${old.length} words are in the new one: it reads another script, so nothing can follow it word by word`);
	}

	const layout = laid && layVoice({ recordings: recordings!, startOf: laid.startOf, old, next: heard, matches, grid: (at) => seconds(frame(at * TICKS_PER_SECOND)) });
	// The new voice's clips, like the old voice's: one for one where there are as many, else all like its first.
	const sounds = oldClips.filter(({ element }) => element.type === "audio") as { element: UploadAudioElement; track: TimelineTrack }[];
	const next = [...(layout?.words ?? heard)];
	if (!sounds.length) {
		// Made before there was a voice: what was to end with it ends with the recording, not at its last word.
		const last = next[next.length - 1], length = fps.denominator / fps.numerator, ends = layout ? layout.pieces.map((piece) => piece.start + piece.to - piece.from) : newClips.map(({ element }) => seconds(element.startTime + element.duration));
		// To the end of the frame it ends in, as the video does.
		next[next.length - 1] = { ...last, end: Math.ceil(Math.max(last.end, ...ends) / length - 1e-6) * length };
	}
	const voices = { old, next, matches, guessed };
	const map = voiceMap({ ...voices, frame: (TICKS_PER_SECOND * fps.denominator) / fps.numerator });

	const voice = layout?.pieces.map((piece, i): UploadAudioElement => {
		const recording = recordings![piece.recording], after = layout.pieces[i + 1];
		const model = recording.clip ?? (sounds.length === layout.pieces.length ? sounds[i].element : sounds[0]?.element);
		const name = model?.agentId, own = recording.clip ? layout.pieces[i - 1]?.recording !== piece.recording : sounds.length === layout.pieces.length || i === 0;
		const to = after ? Math.min(piece.to, piece.from + after.start - piece.start) : piece.to;
		const { retime: _, buffer: __, humanFields: ___, animations: ____, ...like } = model ?? buildUploadAudioElement({ mediaId: recording.mediaId, name: "Voice", duration: mediaTime({ ticks: 0 }), startTime: mediaTime({ ticks: 0 }) }) as UploadAudioElement;
		return {
			// An old voice that was muted to hear the new one is no reason to mute that.
			...like, ...(!recording.clip && like.params.muted === true && { params: { ...like.params, muted: false } }), id: generateUUID(), mediaId: recording.mediaId, ...(name && { agentId: own ? name : `${name}-${i + 1}` }),
			startTime: mediaTimeFromSeconds({ seconds: piece.start }), duration: mediaTimeFromSeconds({ seconds: to - piece.from }),
			trimStart: mediaTimeFromSeconds({ seconds: piece.from }), trimEnd: mediaTimeFromSeconds({ seconds: Math.max(0, recording.duration - to) }),
			sourceDuration: mediaTimeFromSeconds({ seconds: recording.duration }),
		};
	}) ?? newClips.map(({ element }) => element as UploadAudioElement);

	const taken = clipsOf(recordings?.flatMap(({ clip }) => clip?.id ?? []) ?? []);
	const gone = new Set([...sounds, ...taken].map(({ element }) => element.id));
	const { scenes: after, told } = retimeScene({
		scenes, map, voices, fps, starts: old.map((word) => word.start * TICKS_PER_SECOND),
		skip: new Set([...gone, ...placed, ...keep]),
		voiceAt: (at) => (voice.find((clip) => at < clip.startTime + clip.duration) ?? voice[voice.length - 1])?.id,
	}, sceneId);
	const added = layout || away ? voice : [];
	const left = after.find(({ id }) => id === sceneId)!.tracks.audio.map((track) => {
		const elements = track.elements.filter((element) => !gone.has(element.id) && !(away && placed.includes(element.id)));
		return elements.length === track.elements.length ? track : { ...track, elements };
	});
	// Where the old voice was, or the new one itself. A muted track is passed by, as nothing would be heard there.
	const homes = [...sounds, ...taken, ...newClips].map(({ track }) => track.id);
	const audio = added.reduce<AudioTrack[]>((tracks, clip) => {
		const free = tracks.filter((track) => !track.muted && canPlaceTimeSpansOnTrack({ track, timeSpans: [clip] }));
		const home = [...homes, VOICE_TRACK].flatMap((id) => free.find((track) => track.id === id) ?? [])[0];
		if (!home) return [...tracks, { id: tracks.some(({ id }) => id === VOICE_TRACK) ? generateUUID() : VOICE_TRACK, name: "Voice", type: "audio", muted: false, elements: [clip] }];
		return tracks.map((track) => (track === home ? { ...track, elements: [...track.elements, clip].sort((a, b) => a.startTime - b.startTime) } : track));
	}, left).map((track) => (track.id === VOICE_TRACK ? { ...track, id: generateUUID() } : track));
	const changed = passages(old, next, matches);
	const span = (words: readonly SourceWord[]) => round(words[words.length - 1].end - words[0].start);
	const done = after.map((each) => (each.id !== sceneId ? each : { ...each,
			tracks: { ...each.tracks, audio },
			// A note on the old voice is on the new one, where it now plays.
			bookmarks: each.bookmarks.map((note) => (note.elementIds?.some((id) => gone.has(id))
				? { ...note, elementIds: [...new Set(note.elementIds.map((id) => (gone.has(id) ? (voice.find((clip) => note.time < clip.startTime + clip.duration) ?? voice[voice.length - 1]).id : id)))] } : note)),
		}));
	return {
		// Transitions go with their clips, and what follows another clip stays on it.
		scenes: done.map((each) => {
			const was = scenes.find(({ id }) => id === each.id);
			return !was || was === each ? each : { ...each, tracks: followClipLinks({ before: was.tracks, after: each.tracks, space: each.space === "3d" }), updatedAt: new Date() };
		}),
		told: { voice: voice.map(({ id }) => id), seconds: [span(old), span(next)], changed: changed.slice(0, PASSAGES), moreChanged: Math.max(0, changed.length - PASSAGES), ...told },
	};
}
