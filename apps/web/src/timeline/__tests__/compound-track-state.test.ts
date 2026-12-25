import { describe, expect, test } from "bun:test";
import { buildCompoundFromElements, expandCompoundAudioTracks, ungroupCompoundElement } from "@/timeline/compound";
import type { SceneTracks, TScene, VideoTrack } from "@/timeline";
import { audio, scene, text, video } from "./compound-fixtures";

const FX = { compOn: true, compRatio: 3 };
const project = (state: Partial<VideoTrack>, more: Partial<SceneTracks> = {}): TScene[] => [scene("main", {
	overlay: [], audio: [], ...more,
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, ...state, elements: [video("a", 0, 2), video("b", 2, 3), video("c", 5, 1)] },
})];
const main = (id: string) => ({ trackId: "t-main", elementId: id });
const hostOf = (scenes: TScene[]) => scenes[0].tracks;
const names = (tracks: SceneTracks) => tracks.main.elements.map(({ id, type }) => (type === "compound" ? "compound" : id)).sort();

describe("a compound of clips on a track with a state of its own", () => {
	for (const [name, state] of [["muted", { muted: true }], ["hidden", { hidden: true }], ["with sound effects", { audioFx: FX }]] as const) {
		test(`stays on a Main that is ${name}, without a hole, and comes apart as it was`, () => {
			const before = project(state), { scenes, compound, sceneId } = buildCompoundFromElements({ scenes: before, hostSceneId: "main", elements: [main("a"), main("b")] });
			expect(compound.trackId).toBe("t-main");
			expect(hostOf(scenes).overlay).toEqual([]);
			expect(hostOf(scenes).main).toMatchObject(state);
			expect(names(hostOf(scenes))).toEqual(["c", "compound"]);
			// The track does it once: not again inside.
			const inside = scenes.find(({ id }) => id === sceneId)!.tracks.main;
			expect([inside.muted, inside.hidden, inside.audioFx]).toEqual([false, false, undefined]);
			const after = ungroupCompoundElement({ scenes, hostSceneId: "main", ref: compound }).scenes;
			expect(hostOf(after).overlay).toEqual([]);
			expect(names(hostOf(after))).toEqual(["a", "b", "c"]);
			expect(hostOf(after).main).toMatchObject(state);
		});
	}

	test("also with a text over it, and its sound goes through the effects once", () => {
		const before = project({ audioFx: FX }, { overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [text("title", 1, 2)] }] });
		const { scenes, compound } = buildCompoundFromElements({ scenes: before, hostSceneId: "main", elements: [main("a"), main("b"), { trackId: "t-text", elementId: "title" }] });
		expect(compound.trackId).toBe("t-main");
		const heard = expandCompoundAudioTracks({ tracks: hostOf(scenes), scenes }).overlay.filter(({ elements }) => elements.some(({ type }) => type === "video")) as (VideoTrack & { outerBuses?: { params: object }[] })[];
		expect(heard).toHaveLength(1);
		expect(heard[0].audioFx).toBeUndefined();
		expect(heard[0].outerBuses?.map(({ params }) => params)).toEqual([FX]);
		const after = ungroupCompoundElement({ scenes, hostSceneId: "main", ref: compound }).scenes;
		expect(names(hostOf(after))).toEqual(["a", "b", "c"]);
		expect(hostOf(after).overlay.map(({ id }) => id)).toEqual(["t-text"]);
	});

	test("a hidden compound comes apart hidden and silent, and one on a hidden or muted track gives that to its other tracks", () => {
		const before = project({}, {
			overlay: [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [text("title", 1, 2)] }],
			audio: [{ id: "t-music", name: "Music", type: "audio", muted: false, elements: [audio("song", 0, 4)] }],
		});
		const all = [main("a"), main("b"), main("c"), { trackId: "t-text", elementId: "title" }, { trackId: "t-music", elementId: "song" }];
		const { scenes, compound } = buildCompoundFromElements({ scenes: before, hostSceneId: "main", elements: all });
		const apart = (track: Partial<VideoTrack>, clip: object = {}) => {
			const { main: on } = hostOf(scenes);
			const tracks = { ...hostOf(scenes), main: { ...on, ...track, elements: on.elements.map((each) => ({ ...each, ...clip })) } } as SceneTracks;
			return hostOf(ungroupCompoundElement({ scenes: [{ ...scenes[0], tracks }, ...scenes.slice(1)], hostSceneId: "main", ref: compound }).scenes);
		};
		const hidden = apart({}, { hidden: true });
		expect([...hidden.main.elements, ...hidden.overlay[0].elements].map((each) => "hidden" in each && each.hidden)).toEqual([true, true, true, true]);
		expect([hidden.audio[0].elements[0].params.muted, hidden.main.elements[0].params.muted === true]).toEqual([true, false]);
		expect(apart({ hidden: true })).toMatchObject({ main: { hidden: true }, overlay: [{ hidden: true }], audio: [{ muted: true }] });
		expect(apart({ muted: true })).toMatchObject({ main: { muted: true }, overlay: [{ hidden: false }], audio: [{ muted: true }] });
		expect(apart({ audioFx: FX })).toMatchObject({ main: { audioFx: FX }, audio: [{ audioFx: FX }] });
	});

	test("sound from another track does not come under the state of Main: that compound has a track of its own", () => {
		const before = project({ muted: true }, { audio: [{ id: "t-music", name: "Music", type: "audio", muted: false, elements: [audio("song", 0, 4)] }] });
		const { scenes, compound, sceneId } = buildCompoundFromElements({ scenes: before, hostSceneId: "main", elements: [main("a"), main("b"), { trackId: "t-music", elementId: "song" }] });
		expect(compound.trackId).not.toBe("t-main");
		expect(scenes.find(({ id }) => id === sceneId)!.tracks.main.muted).toBe(true);
	});
});
