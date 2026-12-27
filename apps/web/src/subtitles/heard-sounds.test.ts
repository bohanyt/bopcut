import { describe, expect, test } from "bun:test";
import { audio, fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";
import { audibleClips } from "@/agent/packed-transcript";
import type { AudioElement, TScene } from "@/timeline";
import { canChooseSounds, heardSounds, onlyHeardSounds } from "./heard-sounds";
import { storedWordsCover } from "./stored-words";

const speech = [{ text: "Halo", start: 1.2, end: 1.5 }];
const beats = { bpm: 120, at: [0, 0.5, 1], bar: 0 };
const take = { id: "media-take", name: "take.mp4", hasAudio: true };
const music = { id: "media-music", name: "music.mp3" };

/** A take with its own sound, a music bed from the start, and a sound from the library. */
function timeline(): TScene[] {
	const scenes = fixture(), host = getHost(scenes);
	host.tracks.main.elements = [{ ...video("take", 2, 3), trimStart: t(1) }];
	const pop: AudioElement = { ...audio("pop", 0, 1), sourceType: "library", sourceUrl: "https://example.test/pop.mp3" } as never;
	host.tracks.audio[0].elements = [audio("music", 1, 5, 0.5), pop];
	return scenes;
}
const names = (root: TScene, scenes: TScene[], media: never[]) => audibleClips(root, scenes, media).map(({ element }) => element.name);

describe("what captions listen to (#5)", () => {
	test("music with its beats counted, or read and without words, is left out; a file nobody read is heard", () => {
		const scenes = timeline(), root = getHost(scenes);
		const heard = (media: Parameters<typeof heardSounds>[2], choices = {}) => heardSounds(root, scenes, media, choices).map(({ name, heard }) => [name, heard]);
		expect(heard([take, music])).toEqual([["music.mp3", true], ["take.mp4", true]]);
		expect(heard([take, { ...music, beats } as never])).toEqual([["music.mp3", false], ["take.mp4", true]]);
		expect(heard([take, { ...music, words: [] }])).toEqual([["music.mp3", false], ["take.mp4", true]]);
		// The person's own choice goes first, both ways.
		expect(heard([take, { ...music, words: [] }], { "media-music": true, "media-take": false })).toEqual([["music.mp3", true], ["take.mp4", false]]);
		// Nothing but music: it is listened to, as asked.
		expect(heard([{ ...take, words: [] }, { ...music, words: [] }])).toEqual([["music.mp3", true], ["take.mp4", true]]);
	});

	test("the sounds left out are silent, with the library's; the timeline itself and other scenes stay as they are", () => {
		const scenes = timeline(), root = getHost(scenes), media = [take, music];
		const only = onlyHeardSounds(root, scenes, heardSounds(root, scenes, media, { "media-music": false }));
		expect(names(only.root, only.scenes, media as never)).toEqual(["take"]);
		expect(names(root, scenes, media as never)).toHaveLength(3);
		expect(only.scenes.filter((scene, index) => scene !== scenes[index]).map(({ id }) => id)).toEqual([root.id]);
		// All of it left out: the button is off, and a library sound alone would still be heard.
		const none = onlyHeardSounds(root, scenes, []);
		expect(none.root).toBe(root);
	});

	test("with the song left out, a take whose words are stored needs no listening", () => {
		const scenes = timeline(), root = getHost(scenes), media = [{ ...take, words: speech }, music];
		expect(storedWordsCover(root, scenes, media)).toBe(false);
		const only = onlyHeardSounds(root, scenes, heardSounds(root, scenes, media, { "media-music": false }));
		expect(storedWordsCover(only.root, only.scenes, media)).toBe(true);
	});

	test("there is a choice only between two files, one of them a sound on its own", () => {
		const scenes = timeline(), root = getHost(scenes);
		expect(canChooseSounds(root, scenes, [take, music])).toBe(true);
		expect(canChooseSounds(root, scenes, [take])).toBe(false);
	});
});
