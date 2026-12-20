// Where the pieces of a new voice go on the timeline (pure). Its first word is said when the old voice's first
// was. A recording plays as it was read; the pause to the next recording is the old voice's, and so is one that
// was left open on purpose: the recording is cut there.
import type { SourceWord } from "@/media/words";
import type { SceneTracks, TimelineElement, UploadAudioElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { TICKS_PER_SECOND } from "@/wasm";
import type { FrameRate } from "opencut-wasm";

/** A pause of the old voice this long (seconds) was left for something else than breath. */
export const LONG_PAUSE = 1;
/** The pause to the next recording, where the old voice does not say. */
const USUAL_PAUSE = 0.3;
/** Room kept before and after the words of a piece. */
const BEFORE = 0.1, AFTER = 0.2;

export interface Recording {
	mediaId: string; duration: number; words: readonly SourceWord[];
	/** Its clip on the timeline, which the new clips take the place of: they are like it (name, volume, effects), not like the old voice's. */
	clip?: UploadAudioElement;
}
/** A take nobody cut, sped up, keyframed or locked. */
export const asRecorded = (clip: TimelineElement, tracks: SceneTracks, fps: FrameRate): clip is UploadAudioElement =>
	clip.type === "audio" && clip.sourceType === "upload" && clip.trimStart === 0 && clip.trimEnd <= (TICKS_PER_SECOND * fps.denominator) / fps.numerator
	&& !clip.retime && !Object.keys(clip.animations ?? {}).length && !tracks.audio.some((track) => isLockedElement(track, clip) && (track.elements as TimelineElement[]).includes(clip));
/** Such a take as a recording to lay out again. */
export const recordingOf = (clip: UploadAudioElement, wordsOf: (mediaId: string) => readonly SourceWord[] | undefined): Recording => ({
	mediaId: clip.mediaId, duration: (clip.sourceDuration ?? clip.duration) / TICKS_PER_SECOND, words: wordsOf(clip.mediaId) ?? [], clip,
});

/** A part of a recording (seconds of it) and where it starts on the timeline (seconds). */
export interface VoicePiece { recording: number; from: number; to: number; start: number }

/** The words of all recordings as if played one after another, for lining them up with the old voice, and which recording each is of. */
export function oneAfterAnother(recordings: readonly Recording[]): { words: SourceWord[]; startOf: number[] } {
	const words: SourceWord[] = [], startOf: number[] = [];
	let at = 0;
	for (const { duration, words: own } of recordings) {
		startOf.push(at);
		for (const word of own) words.push({ ...word, start: at + word.start, end: at + word.end });
		at += duration;
	}
	return { words, startOf };
}

/**
 * `next` are the words of `oneAfterAnother` as they were lined up with `old` (timeline seconds) in `matches`.
 * Gives the pieces, and each word's place on the timeline. `grid` rounds a piece's start to a frame.
 */
export function layVoice({ recordings, startOf, old, next, matches, grid }: {
	recordings: readonly Recording[]; startOf: readonly number[]; old: readonly SourceWord[]; next: readonly SourceWord[];
	matches: readonly { old: number; next: number }[]; grid: (seconds: number) => number;
}): { pieces: VoicePiece[]; words: SourceWord[] } {
	const oldOf = new Map(matches.map((match) => [match.next, match.old]));
	/** The old voice's pause between the same two words, if it says both, one after the other. */
	const oldPause = (i: number) => {
		const a = oldOf.get(i), b = oldOf.get(i + 1);
		return a !== undefined && b === a + 1 ? old[b].start - old[a].end : undefined;
	};
	const recordingOf = (word: SourceWord) => {
		let index = 0;
		while (index + 1 < startOf.length && startOf[index + 1] <= word.start) index++;
		return index;
	};
	const pieces: VoicePiece[] = [], words: SourceWord[] = [];
	/** Words `a` to `b` are one piece: the first is said at `at` or as near to it as a frame allows. */
	const place = (a: number, b: number, at: number, room: { before: number; after: number }) => {
		const recording = recordingOf(next[a]), base = startOf[recording];
		const before = Math.min(room.before, next[a].start - base, at);
		const after = Math.min(room.after, base + recordings[recording].duration - next[b].end);
		const start = Math.max(0, grid(at - before));
		// A little more or less of the silence before it, so that the word is said right then.
		const exact = at - start, lead = exact >= 0 && exact <= next[a].start - base ? exact : before;
		const shift = start - (next[a].start - lead);
		pieces.push({ recording, from: next[a].start - lead - base, to: next[b].end + after - base, start });
		for (let i = a; i <= b; i++) words.push({ ...next[i], start: next[i].start + shift, end: next[i].end + shift });
	};
	let first = 0, at = old[0].start, before = BEFORE;
	for (let i = 0; i < next.length; i++) {
		const following = next[i + 1];
		const same = following && recordingOf(following) === recordingOf(next[i]);
		const natural = same ? following.start - next[i].end : 0, wanted = oldPause(i);
		const cut = !following || !same || (wanted !== undefined && wanted >= LONG_PAUSE && natural < wanted - 0.2);
		if (!cut) continue;
		const pause = wanted ?? USUAL_PAUSE;
		// Inside one recording the pause is shared, so nothing of it plays twice.
		const room = same ? natural / 2 : pause / 2;
		place(first, i, at, { before, after: following ? Math.min(AFTER, room) : AFTER });
		if (!following) break;
		[first, at, before] = [i + 1, words[words.length - 1].end + pause, Math.min(BEFORE, room)];
	}
	return { pieces, words };
}
