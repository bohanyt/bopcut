import { describe, expect, test } from "bun:test";
import { audio, fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { AudioElement, TScene } from "@/timeline";
import type { TranscriptMedia } from "@/agent/packed-transcript";
import type { SourceWord } from "@/media/words";
import { heardScriptTakes, storedTimelineWords, wordAt } from "./stored-words";

const storedWordsCover = (...timeline: Parameters<typeof storedTimelineWords>) => storedTimelineWords(...timeline) !== null;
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
	test("takes of the script that have no words are found, and other clips without words can be passed over", () => {
		const scenes = timeline(), [take, music] = media({});
		const named = [{ ...take, name: "Voice 1 · A01" }, music];
		expect(heardScriptTakes(getHost(scenes), scenes, named).map(({ id }) => id)).toEqual(["media-take"]);
		expect(heardScriptTakes(getHost(scenes), scenes, [{ ...named[0], words: speech }, music])).toEqual([]);
		expect(heardScriptTakes(getHost(scenes), scenes, media({}))).toEqual([]);
		expect(storedTimelineWords(getHost(scenes), scenes, media({ take: speech }), { known: true })?.map(({ text }) => text)).toEqual(["Halo", "semua"]);
		expect(storedTimelineWords(getHost(scenes), scenes, media({}), { known: true })).toBeNull();
	});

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

	test("a word split by a cut is written once, by the clip that plays its middle", () => {
		const scenes = timeline();
		// The take cut at source 1.7, in the middle of "semua" (1.6 to 2), both halves back to back.
		getHost(scenes).tracks.main.elements = [
			{ ...video("a", 2, 0.7), mediaId: "media-take", trimStart: t(1) },
			{ ...video("b", 2.7, 1.3), mediaId: "media-take", trimStart: t(1.7) },
		];
		expect(storedTimelineWords(getHost(scenes), scenes, media({ take: speech, music: [] }))).toEqual([
			{ text: "Halo", start: 2.2, end: 2.5 },
			{ text: "semua", start: 2.7, end: 3 },
		]);
	});

	test("the same take heard on two tracks at once is written once", () => {
		const scenes = timeline();
		getHost(scenes).tracks.audio[0].elements = [{ ...audio("copy", 2, 3), mediaId: "media-take", trimStart: t(1) } as AudioElement];
		expect(storedTimelineWords(getHost(scenes), scenes, media({ take: speech }))?.map(({ text }) => text)).toEqual(["Halo", "semua"]);
	});

	test("words stored but none played: the note says what the button does, listening", () => {
		const scenes = timeline();
		getHost(scenes).tracks.main.elements = [{ ...video("take", 2, 1), trimStart: t(5) }];
		expect(storedWordsCover(getHost(scenes), scenes, media({ take: speech, music: [] }))).toBe(false);
		expect(storedTimelineWords(getHost(scenes), scenes, media({ take: speech, music: [] }))).toBeNull();
	});

	test("a clip whose media is missing means listening to the sound", () => {
		const scenes = timeline();
		expect(storedWordsCover(getHost(scenes), scenes, media({ take: speech, music: [] }).slice(0, 1))).toBe(false);
	});
});

test("the word at a moment: the one being said, the nearest when two are, or the last one before", () => {
	const heard = [["halo", 1, 1.6, "a"], ["tunggu", 1.4, 1.8, "b"], ["dulu", 3, 3.4, "b"]].map(([text, start, end, clip]) => ({ text, start, end, clip, mediaId: clip })) as Parameters<typeof wordAt>[0];
	expect([0.5, 1.2, 1.42, 1.6, 2.5, 3.1].map((second) => wordAt(heard, second).text)).toEqual(["halo", "halo", "halo", "tunggu", "tunggu", "dulu"]);
});
