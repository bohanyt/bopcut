import { describe, expect, test } from "bun:test";
import type { SceneTracks, TimelineElement, UploadAudioElement, VideoElement } from "@/timeline/types";
import { gatherAudioClips } from "./audio";
import { collectSoundSettings, scenesDifferOnlyLive, soundsTheSame, tracksDifferOnlyLive } from "./live-audio";
import type { MediaAsset } from "./types";
import { audio, fixture, t, text, video } from "@/timeline/__tests__/compound-fixtures";

function withMusic(tracks: SceneTracks, change: (element: TimelineElement) => TimelineElement): SceneTracks {
	const [track] = tracks.audio;
	return { ...tracks, audio: [{ ...track, elements: track.elements.map(change) } as typeof track] };
}

const params = (element: TimelineElement, extra: Record<string, unknown>) =>
	({ ...element, params: { ...("params" in element ? element.params : {}), ...extra } }) as TimelineElement;

test("an equalizer change, with who edited it, is the only kind the playing sound can follow", () => {
	const [main] = fixture();
	const eq = withMusic(main.tracks, (element) => ({ ...params(element, { eqMid2Db: 4, eqLowCut: true }), humanFields: ["params.eqMid2Db"] }));
	expect(tracksDifferOnlyLive(main.tracks, eq)).toBe(true);
	expect(tracksDifferOnlyLive(main.tracks, withMusic(main.tracks, (element) => params(element, { volume: -6 })))).toBe(false);
	expect(tracksDifferOnlyLive(main.tracks, withMusic(main.tracks, (element) => params(element, { audioEffect: "echo" })))).toBe(false);
	expect(tracksDifferOnlyLive(main.tracks, withMusic(main.tracks, (element) => ({ ...element, startTime: element.startTime + 1 }) as TimelineElement))).toBe(false);
	const muted = { ...main.tracks, audio: [{ ...main.tracks.audio[0], muted: true }] };
	expect(tracksDifferOnlyLive(main.tracks, muted)).toBe(false);
	const fewer = { ...main.tracks, audio: [{ ...main.tracks.audio[0], elements: [] }] };
	expect(tracksDifferOnlyLive(main.tracks, fewer)).toBe(false);
});

test("scenes count as unchanged when only their equalizers and save times differ", () => {
	const scenes = fixture();
	const [main] = scenes;
	const eq = { ...main, updatedAt: new Date(5), tracks: withMusic(main.tracks, (element) => params(element, { eqHighDb: -3 })) };
	expect(scenesDifferOnlyLive(scenes, [eq])).toBe(true);
	expect(scenesDifferOnlyLive(scenes, [{ ...eq, name: "Renamed" }])).toBe(false);
	expect(scenesDifferOnlyLive(scenes, [eq, eq])).toBe(false);
});

test("a track's effects follow while the sound plays; another effect on it starts the sound again", () => {
	const [{ tracks }] = fixture();
	const withFx = (audioFx?: Record<string, number | boolean | string>) => ({ ...tracks, main: { ...tracks.main, ...(audioFx && { audioFx }) } });
	expect(tracksDifferOnlyLive(withFx({ compOn: true, compRatio: 2 }), withFx({ compOn: true, compRatio: 4 }))).toBe(true);
	// The first effect needs a new way to the mix, also when only its settings are written.
	expect(tracksDifferOnlyLive(withFx(), withFx({ compOn: true }))).toBe(false);
	expect(tracksDifferOnlyLive(withFx({ audioChain: "comp,eq", compOn: true, eqLowDb: 3 }), withFx({ audioChain: "eq,comp", compOn: true, eqLowDb: 3 }))).toBe(false);
	expect(collectSoundSettings(withFx({ compOn: true })).get(`track:${tracks.main.id}`)).toEqual({ compOn: true });
});

test("clips are found by id across all tracks", () => {
	const [main] = fixture();
	expect([...collectSoundSettings(main.tracks).keys()].filter((id) => !id.startsWith("track:")).sort()).toEqual(["bg", "box", "music", "title"]);
});

describe("whether the timeline still sounds the same", () => {
	const file = new File(["sound"], "a.wav");
	const assets = [{ id: "media-a", name: "a", type: "audio", file }, { id: "media-v", name: "v", type: "video", hasAudio: true, file }] as MediaAsset[];
	const tracks = (a: Partial<UploadAudioElement> = {}, v: Partial<VideoElement> = {}): SceneTracks => ({
		overlay: [{ id: "t", name: "T", type: "text", hidden: false, elements: [text("title", 0, 2)] }],
		main: { id: "m", name: "Main", type: "video", muted: false, hidden: false, elements: [{ ...video("v", 0, 5), isSourceAudioEnabled: true, ...v } as VideoElement] },
		audio: [{ id: "a", name: "A", type: "audio", muted: false, elements: [{ ...audio("a", 1, 4), ...a } as UploadAudioElement, { ...audio("b", 6, 1), mediaId: "gone" } as UploadAudioElement,
			{ ...audio("lib", 2, 3), sourceType: "library", sourceUrl: "https://example.test/a.mp3", mediaId: undefined } as unknown as UploadAudioElement] }],
	});
	const gathered = (value: SceneTracks, media = assets) => gatherAudioClips({ tracks: value, mediaAssets: media });
	const same = (after: SceneTracks, before = tracks()) => soundsTheSame(gathered(before), gathered(after));

	test("after a title, a moved picture, an equalizer or a muted clip", () => {
		expect(gathered(tracks()).clips).toHaveLength(2);
		expect(gathered(tracks()).library).toHaveLength(1);
		expect(same(tracks())).toBe(true);
		expect(same({ ...tracks(), overlay: [] })).toBe(true);
		expect(same(tracks({}, { params: { "transform.positionX": 5, opacity: 0.2 } }))).toBe(true);
		expect(same(tracks({ params: { volume: 0, eqMid2Db: 4 } }))).toBe(true);
		const { audio: [track] } = tracks();
		expect(same({ ...tracks(), audio: [track, { ...track, id: "muted", muted: true, elements: [audio("c", 0, 2) as UploadAudioElement] }] })).toBe(true);
	});

	test("not when a clip is heard elsewhere, longer, from another part, at another speed, louder, or from another file", () => {
		const keys = { volume: { keys: [{ id: "k", time: t(1), value: -6, segmentToNext: "linear", tangentMode: "auto" }] } } as never;
		const changes: Partial<UploadAudioElement>[] = [{ startTime: t(1.5) }, { duration: t(3) }, { trimStart: t(1) }, { retime: { rate: 1.5 } }, { params: { volume: -3 } }, { params: { volume: 0, fadeIn: 1 } },
			{ params: { volume: 0, audioEffect: "echo" } }, { animations: keys }, { params: { muted: true } }];
		for (const change of changes) expect([change, same(tracks(change))]).toEqual([change, false]);
		expect(same(tracks({ animations: keys }), tracks({ animations: structuredClone(keys) }))).toBe(true);
		const replaced = assets.map((asset) => ({ ...asset, file: new File(["other"], "a.wav") }));
		expect(soundsTheSame(gathered(tracks()), gathered(tracks(), replaced))).toBe(false);
		const library = tracks();
		library.audio[0].elements = library.audio[0].elements.map((element) => (element.id === "lib" ? { ...element, startTime: t(3) } : element));
		expect(same(library)).toBe(false);
	});
});
