import { describe, expect, test } from "bun:test";
import { audio, fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { AudioElement, TScene } from "@/timeline";
import type { TranscriptMedia } from "@/agent/packed-transcript";
import type { SourceWord } from "@/media/words";
import { storedTimelineWords, storedWordsCover } from "./stored-words";

const speech = [{ text: "before", start: 0.2, end: 0.6 }, { text: "Halo", start: 1.2, end: 1.5 }, { text: "semua", start: 1.6, end: 2 }];

/** A take trimmed 1 s in and placed at 2 s, under a music bed. */
function timeline(): TScene[] {
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks.main.elements = [{ ...video("take", 2, 3), trimStart: t(1) }];
	host.tracks.audio[0].elements = [audio("music", 0, 6, 0.5)];
	return scenes;
}
const media = (words: Partial<Record<"take" | "music", SourceWord[]>>): TranscriptMedia[] => [
	{ id: "media-take", name: "take.mp4", hasAudio: true, words: words.take },
	{ id: "media-music", name: "music.mp3", words: words.music },
];

describe("captions from stored words (#1723)", () => {
	test("each clip's stored words land at their timeline time, through its trim; a word trimmed off stays out", () => {
		const scenes = timeline();
		const assets = media({ take: speech, music: [] });
		expect(storedWordsCover(getHost(scenes), scenes, assets)).toBe(true);
		expect(storedTimelineWords(getHost(scenes), scenes, assets)).toEqual([
			{ text: "Halo", start: 2.2, end: 2.5 },
			{ text: "semua", start: 2.6, end: 3 },
		]);
	});

	test("one clip heard whose file was never read for words means listening to the sound", () => {
		const scenes = timeline();
		const assets = media({ take: speech });
		expect(storedWordsCover(getHost(scenes), scenes, assets)).toBe(false);
		expect(storedTimelineWords(getHost(scenes), scenes, assets)).toBeNull();
		// Muted, it is not heard: the take's words are enough.
		getHost(scenes).tracks.audio[0].muted = true;
		expect(storedWordsCover(getHost(scenes), scenes, assets)).toBe(true);
	});

	test("a library sound is not speech; only empty lists are nothing to caption", () => {
		const scenes = timeline();
		const library = { ...audio("bed", 0, 6), sourceType: "library", sourceUrl: "https://example.com/bed.mp3" } as unknown as AudioElement;
		getHost(scenes).tracks.audio[0].elements = [library];
		expect(storedWordsCover(getHost(scenes), scenes, media({ take: speech }))).toBe(true);
		expect(storedWordsCover(getHost(scenes), scenes, media({ take: [] }))).toBe(false);
		expect(storedTimelineWords(getHost(scenes), scenes, media({ take: [] }))).toBeNull();
	});

	test("a clip whose media is missing means listening to the sound", () => {
		const scenes = timeline();
		expect(storedWordsCover(getHost(scenes), scenes, media({ take: speech, music: [] }).slice(0, 1))).toBe(false);
	});
});
