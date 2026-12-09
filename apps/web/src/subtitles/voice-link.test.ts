import { describe, expect, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { AudioElement, CompoundElement, SceneTracks, TScene, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm";
import { linkCuesToSpeakers, speakerAt } from "./voice-link";
import type { SubtitleCue } from "./types";

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const audio = (id: string, start: number, duration: number, params: Record<string, unknown> = {}): AudioElement => ({
	id, type: "audio", sourceType: "upload", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration),
	trimStart: T(0), trimEnd: T(0), sourceDuration: T(duration), params: { volume: 0, ...params },
});
const video = (id: string, start: number, duration: number, params: Record<string, unknown> = {}): VideoElement => ({
	id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration),
	trimStart: T(0), trimEnd: T(0), sourceDuration: T(duration), params: { volume: 0, ...params },
});
const assets = (...ids: string[]): MediaAsset[] => ids.map((id) => ({ id: `m-${id}`, name: id, type: id.startsWith("v") ? "video" : "audio", hasAudio: true }) as MediaAsset);
const tracksOf = ({ main = [], audio: lanes = [] }: { main?: VideoElement[]; audio?: AudioElement[][] }): SceneTracks => ({
	overlay: [],
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
	audio: lanes.map((elements, index) => ({ id: `t-a${index}`, name: `Audio ${index}`, type: "audio", muted: false, elements })),
});

describe("speakerAt", () => {
	test("the one clip playing speaks; nothing playing, nobody does", () => {
		const at = speakerAt({ tracks: tracksOf({ audio: [[audio("a", 1, 2), audio("b", 3, 2)]] }), mediaAssets: assets("a", "b") });
		expect([at(0.5), at(1), at(2.9), at(3), at(5)]).toEqual([undefined, "a", "a", "b", undefined]);
	});

	test("a voice over a music bed 10 dB lower speaks; two clips about as loud are ambiguous", () => {
		const bed = audio("music", 0, 10, { volume: -10 });
		const at = speakerAt({ tracks: tracksOf({ audio: [[audio("vo", 1, 2)], [bed]] }), mediaAssets: assets("vo", "music") });
		expect([at(0.5), at(2)]).toEqual(["music", "vo"]);
		const level = speakerAt({ tracks: tracksOf({ main: [video("v1", 0, 5)], audio: [[audio("vo", 1, 2, { volume: -3 })]] }), mediaAssets: assets("v1", "vo") });
		expect([level(0.5), level(2)]).toEqual(["v1", undefined]);
	});

	test("muted clips, muted tracks and videos without sound do not speak", () => {
		const tracks = tracksOf({ main: [video("v1", 0, 5)], audio: [[audio("vo", 0, 5, { muted: true })]] });
		expect(speakerAt({ tracks, mediaAssets: assets("v1", "vo") })(1)).toBe("v1");
		const silent = { ...tracks, main: { ...tracks.main, muted: true } };
		expect(speakerAt({ tracks: silent, mediaAssets: assets("v1", "vo") })(1)).toBeUndefined();
		const noSound = assets("v1", "vo").map((asset) => ({ ...asset, hasAudio: false }));
		expect(speakerAt({ tracks: tracksOf({ main: [video("v1", 0, 5)] }), mediaAssets: noSound })(1)).toBeUndefined();
	});

	test("the loudest clip inside a compound clip is not linked", () => {
		const nested: TScene = {
			id: "inner", name: "inner", isMain: false, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: tracksOf({ audio: [[audio("inner-vo", 0, 4)]] }),
		};
		const compound = {
			id: "c", type: "compound", name: "c", sceneId: "inner", startTime: T(0), duration: T(4), trimStart: T(0), trimEnd: T(0), params: {},
		} as unknown as CompoundElement;
		// A bed at the root, far below the voice inside the compound clip.
		const tracks: SceneTracks = {
			...tracksOf({ audio: [[audio("bed", 0, 8, { volume: -20 })]] }),
			overlay: [{ id: "t-c", name: "C", type: "video", muted: false, hidden: false, elements: [compound] }] as unknown as SceneTracks["overlay"],
		};
		const at = speakerAt({ tracks, mediaAssets: assets("inner-vo", "bed"), scenes: [nested] });
		expect([at(1), at(5)]).toEqual([undefined, "bed"]);
	});
});

describe("linkCuesToSpeakers", () => {
	const speaker = (seconds: number) => (seconds < 3 ? "a" : seconds < 6 ? "b" : undefined);

	test("a cue spoken by one clip names it", () => {
		const cue: SubtitleCue = { text: "satu dua", startTime: 1, duration: 1.5, words: [{ text: "satu", start: 0, end: 0.5 }, { text: "dua", start: 0.6, end: 1.2 }] };
		expect(linkCuesToSpeakers([cue], speaker)).toEqual([{ ...cue, captionOf: "a" }]);
	});

	test("a cue across a cut splits where the speaker changes", () => {
		const cue: SubtitleCue = {
			text: "satu dua tiga", startTime: 2, duration: 2,
			words: [{ text: "satu", start: 0, end: 0.4 }, { text: "dua", start: 0.5, end: 0.9 }, { text: "tiga", start: 1.2, end: 1.8 }],
		};
		expect(linkCuesToSpeakers([cue], speaker)).toEqual([
			{ text: "satu dua", startTime: 2, duration: 1.2, words: [{ text: "satu", start: 0, end: 0.4 }, { text: "dua", start: 0.5, end: 0.9 }], captionOf: "a" },
			{ text: "tiga", startTime: 3.2, duration: 0.8, words: [{ text: "tiga", start: 0, end: 0.6 }], captionOf: "b" },
		]);
	});

	test("words nobody clearly speaks stay unlinked", () => {
		const cue: SubtitleCue = { text: "lima enam", startTime: 5.5, duration: 1, words: [{ text: "lima", start: 0, end: 0.3 }, { text: "enam", start: 0.6, end: 0.9 }] };
		const [linked, plain] = linkCuesToSpeakers([cue], speaker);
		expect([linked.text, linked.captionOf, plain.text, plain.startTime, "captionOf" in plain]).toEqual(["lima", "b", "enam", 6.1, false]);
	});

	test("a cue without word timings is linked only when one clip speaks throughout", () => {
		const inside: SubtitleCue = { text: "halo semua", startTime: 3.5, duration: 2 };
		const across: SubtitleCue = { text: "halo lagi", startTime: 2, duration: 2 };
		expect(linkCuesToSpeakers([inside, across], speaker)).toEqual([{ ...inside, captionOf: "b" }, across]);
	});
});
