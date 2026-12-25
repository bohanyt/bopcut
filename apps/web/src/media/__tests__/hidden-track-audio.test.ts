import { describe, expect, test } from "bun:test";
import { collectAudibleCandidates, timelineHasAudio, timelineHasSoundSource } from "@/media/audio";
import { clipAlone } from "@/media/clip-loudness";
import type { MediaAsset } from "@/media/types";
import type { CompoundElement, SceneTracks, TScene, TimelineElement } from "@/timeline";
import { createAudioGainResolver, isElementMuted, resolveEffectiveAudioGain } from "@/timeline/audio-state";
import { expandCompoundAudioTracks } from "@/timeline/compound";
import { allElements, allTracks, audio, fixture, getHost, scene, t, video } from "@/timeline/__tests__/compound-fixtures";

const media = [
	{ id: "media-bg", type: "video" as const, hasAudio: true },
	{ id: "media-cam", type: "video" as const, hasAudio: true },
	{ id: "media-music", type: "audio" as const },
];
const heard = (tracks: SceneTracks) => collectAudibleCandidates({ tracks, mediaAssets: media }).map(({ element }) => element.id).sort();

describe("a hidden track is silent too", () => {
	test("its clips' sound is left out of what the export mixes, like a muted track's", () => {
		const tracks = getHost(fixture()).tracks;
		expect(heard(tracks)).toEqual(["bg", "music"]);
		expect(heard({ ...tracks, main: { ...tracks.main, hidden: true } })).toEqual(["music"]);
		expect(heard({ ...tracks, main: { ...tracks.main, muted: true } })).toEqual(["music"]);
	});

	test("a compound on a hidden track is silent, and inside one a hidden track is", () => {
		const nested = (hidden: boolean) => scene("nested", {
			overlay: [],
			main: { id: "n-main", name: "Cam", type: "video", muted: false, hidden, elements: [video("cam", 0, 4)] },
			audio: [{ id: "n-music", name: "Music", type: "audio", muted: false, elements: [audio("music", 0, 4)] }],
		});
		const compound = {
			id: "comp", type: "compound", name: "comp", sceneId: "nested",
			startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: {},
		} as unknown as CompoundElement;
		const host = (hidden: boolean) => scene("main", {
			overlay: [{ id: "h-over", name: "Over", type: "video", muted: false, hidden, elements: [compound] }],
			main: { id: "h-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
			audio: [],
		});
		const sounds = (scenes: TScene[]) => allElements(allTracks(expandCompoundAudioTracks({ tracks: getHost(scenes).tracks, scenes })))
			.map((element) => element.id).filter((id) => id.startsWith("comp/")).sort();
		expect(sounds([host(false), nested(false)])).toEqual(["comp/cam", "comp/music"]);
		expect(sounds([host(true), nested(false)])).toEqual([]);
		expect(sounds([host(false), nested(true)])).toEqual(["comp/music"]);
	});
});

describe("a hidden clip is silent too", () => {
	const hide = (tracks: SceneTracks, id: string): SceneTracks => {
		const on = <T extends SceneTracks["main"] | SceneTracks["overlay"][number]>(track: T) => ({ ...track, elements: track.elements.map((element) => (element.id === id ? { ...element, hidden: true } : element)) }) as T;
		return { ...tracks, main: on(tracks.main), overlay: tracks.overlay.map(on) };
	};
	const gains = (tracks: SceneTracks, scenes?: TScene[]) => Object.fromEntries(collectAudibleCandidates({ tracks, mediaAssets: media, scenes })
		.map(({ element }) => [element.id, [resolveEffectiveAudioGain({ element, localTime: 1 }), createAudioGainResolver({ element })(1)]]));

	test("its sound is off, its Mute switch is not, and the others play on", () => {
		const { tracks } = getHost(fixture());
		expect(gains(tracks)).toEqual({ bg: [1, 1], music: [1, 1] });
		const hidden = hide(tracks, "bg");
		expect(gains(hidden)).toEqual({ bg: [0, 0], music: [1, 1] });
		expect(isElementMuted({ element: hidden.main.elements[0] as typeof hidden.main.elements[0] & { type: "video" } })).toBe(false);
	});

	test("a timeline with only a hidden video has a sound, switched off", () => {
		const tracks = { ...hide(getHost(fixture()).tracks, "bg"), audio: [] };
		expect([timelineHasAudio({ tracks, mediaAssets: media as MediaAsset[] }), timelineHasSoundSource({ tracks, mediaAssets: media })]).toEqual([false, true]);
	});

	test("a hidden compound is silent, and inside one a hidden clip is", () => {
		const nested = (inside: SceneTracks) => scene("nested", inside);
		const content: SceneTracks = {
			overlay: [],
			main: { id: "n-main", name: "Cam", type: "video", muted: false, hidden: false, elements: [video("cam", 0, 4)] },
			audio: [{ id: "n-music", name: "Music", type: "audio", muted: false, elements: [audio("music", 0, 4)] }],
		};
		const compound = {
			id: "comp", type: "compound", name: "comp", sceneId: "nested",
			startTime: t(0), duration: t(4), trimStart: t(0), trimEnd: t(0), params: {},
		} as unknown as CompoundElement;
		const host: SceneTracks = { overlay: [], main: { id: "h-main", name: "Main", type: "video", muted: false, hidden: false, elements: [compound] }, audio: [] };
		expect(gains(host, [nested(content)])).toEqual({ "comp/cam": [1, 1], "comp/music": [1, 1] });
		expect(gains(hide(host, "comp"), [nested(content)])).toEqual({});
		expect(gains(host, [nested(hide(content, "cam"))])).toEqual({ "comp/cam": [0, 0], "comp/music": [1, 1] });
	});

	test("its loudness can still be measured", () => {
		const { tracks } = getHost(fixture());
		const alone = clipAlone(hide(tracks, "bg"), { trackId: tracks.main.id, elementId: "bg" });
		const heardAlone = alone && allElements(allTracks(alone)).filter((element): element is TimelineElement & { type: "video" } => element.type === "video");
		expect(heardAlone?.map((element) => resolveEffectiveAudioGain({ element, localTime: 1 }))).toEqual([1]);
	});
});
