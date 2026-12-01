import { describe, expect, test } from "bun:test";
import { collectAudibleCandidates } from "@/media/audio";
import type { CompoundElement, SceneTracks, TScene } from "@/timeline";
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
