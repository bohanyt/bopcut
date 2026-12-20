import { expect, test } from "bun:test";
import type { SourceWord } from "@/media/words";
import type { SceneTracks, TextElement, TimelineElement } from "@/timeline";
import { audio, t, text } from "@/timeline/__tests__/compound-fixtures";
import { findOldVoice, hasOtherVoice } from "../old-voice";
import { LINE, project, say, voiceClip } from "./voice-fixtures";

const words: Record<string, SourceWord[]> = {
	old: say(LINE), take: say(LINE, { step: 0.6, start: 0.5 }), chat: say("hello everyone welcome to the stream today we play a game together"), quiet: [],
	a: say("every morning the baker opens"), b: say("his little shop before anyone wakes up"),
};
const wordsOf = (id: string) => words[id];
const find = (tracks: SceneTracks, ids: string[], more = {}) => findOldVoice({ tracks, ids: new Set(ids), wordsOf, ...more });
/** What was found, by clip and share. */
const voices = (tracks: SceneTracks, ids: string[]) => {
	const found = find(tracks, ids);
	return "voices" in found ? found.voices.map(({ clips, share }) => [clips.map(({ id }) => id).join(" "), Math.round(share * 100)]) : found;
};
const take = voiceClip("take", 0, 8, "take");
const caption = (id: string, start: number, line: string, captionOf?: string) => ({ ...text(id, start, 3), ...(captionOf && { captionOf }), caption: { words: say(line) } }) as unknown as TextElement;

test("the voice with the same words is the old one, whatever else is heard", () => {
	const { tracks } = project({ sounds: [take], music: [voiceClip("song", 0, 9, "chat"), audio("pop", 10, 1)] });
	expect(voices(tracks, ["take"])).toEqual([["voice", 100]]);
	expect(hasOtherVoice(tracks, new Set(["take"]), wordsOf)).toBe(true);
});

test("a voice of many clips is all of them, also those said differently in between, but not the talk around it", () => {
	const cut = (id: string, start: number, from: number, length: number, mediaId = "old") => ({ ...voiceClip(id, start, length, mediaId), trimStart: t(from) }) as TimelineElement;
	const { tracks } = project({ voice: [cut("intro", 0, 0, 3, "chat"), cut("one", 4, 0, 2.5), cut("other", 7, 0, 1, "chat"), cut("two", 8, 2.5, 3.5), cut("outro", 13, 0, 4, "chat")], sounds: [take] });
	expect(voices(tracks, ["take"])).toEqual([["one other two", 100]]);
	// The breath between two pieces goes with them, a sound effect there does not.
	const breath = project({ voice: [cut("one", 0, 0, 2.5), cut("breath", 2.5, 2.42, 0.05), audio("pop", 2.6, 0.3), cut("two", 3, 2.5, 3.5)], sounds: [take] });
	expect(voices(breath.tracks, ["take"])).toEqual([["one breath two", 100]]);
});

test("takes laid on two tracks in turn are one voice, and two readings of the same are two", () => {
	const turns = project({ voice: [voiceClip("first", 0, 3, "a")], sounds: [voiceClip("second", 3, 4, "b")], music: [take] });
	expect(voices(turns.tracks, ["take"])).toEqual([["first second", 100]]);
	const twice = project({ sounds: [voiceClip("again", 0, 8, "take")], music: [take] });
	expect(voices(twice.tracks, ["take"])).toEqual([["voice", 100], ["again", 100]]);
});

test("with the old voice deleted its captions say where the words were, and not those of the new one", () => {
	const { tracks } = project({ voice: [], sounds: [take], texts: [caption("c1", 0, "every morning the baker opens his"), caption("c2", 3, "little shop before anyone wakes up")] });
	expect(voices(tracks, ["take"])).toEqual([["c1 c2", 100]]);
	const own = project({ voice: [], sounds: [take], texts: [caption("c1", 0, LINE, "take")] });
	expect(voices(own.tracks, ["take"])).toEqual([]);
	expect(hasOtherVoice(own.tracks, new Set(["take"]), wordsOf)).toBe(false);
});

test("several takes are read in their order, and a clip without words is named", () => {
	const { tracks } = project({ sounds: [voiceClip("first", 20, 3, "a"), voiceClip("second", 23, 4, "b")], music: [voiceClip("mute", 0, 3, "quiet")] });
	expect(voices(tracks, ["second", "first"])).toEqual([["voice", 100]]);
	expect(find(tracks, ["first", "mute"])).toMatchObject({ refuse: "no-words", clip: { id: "mute" } });
	expect(find(tracks, ["first"], { fetching: (id: string) => id === "a" })).toMatchObject({ refuse: "fetching", clip: { id: "first" } });
	expect(voices(tracks, ["mute"])).toMatchObject({ refuse: "no-words" });
	// The rest of the old voice is still being written down; what is on a track without the voice is no reason to wait.
	const half = project({ voice: [voiceClip("a", 0, 3, "a"), voiceClip("later", 3, 4, "b-later")], sounds: [take], music: [voiceClip("stream", 0, 9, "stream")] });
	expect(find(half.tracks, ["take"], { fetching: (id: string) => id === "b-later" })).toMatchObject({ refuse: "fetching", clip: { id: "later" } });
	expect(find(half.tracks, ["take"], { fetching: (id: string) => id === "stream" })).toMatchObject({ voices: [{ share: expect.any(Number) }] });
	expect(hasOtherVoice(project({ voice: [] }).tracks, new Set(), wordsOf)).toBe(false);
});
