import { expect, test } from "bun:test";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import { collectElementsById, scenesDifferOnlyLive, tracksDifferOnlyLive } from "./live-audio";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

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

test("clips are found by id across all tracks", () => {
	const [main] = fixture();
	expect([...collectElementsById(main.tracks).keys()].sort()).toEqual(["bg", "box", "music", "title"]);
});
