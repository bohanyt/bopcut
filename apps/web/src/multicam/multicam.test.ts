import { describe, expect, test } from "bun:test";
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { allTracks, getHost, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { deepCopyCompoundElements, expandCompoundAudioTracks, expandCompoundMainTrackMedia, ungroupCompoundElement } from "@/timeline/compound";
import { CLIPS, cutInto, FPS, multicam, pieceOf, recordings } from "./__tests__/multicam-fixtures";
import { angleOf, angleSpan, angleTracks, hasNoPicture, isMulticamScene, partsWithoutPicture, tracksHeard, tracksShownBy } from "./angles";
import { buildMulticam, chooseSound, multicamParts, nextMulticamName } from "./create";
import { heardTrack, movedAngle, renamedTrack, withAngle } from "./edit";

const contentOf = (scenes: TScene[]) => scenes.find(({ id }) => id === pieceOf(scenes).sceneId)!;
const seconds = ({ startTime, trimStart, duration, trimEnd }: TimelineElement) => [startTime, trimStart, duration, trimEnd].map((ticks) => ticks / t(1));
const clipsOf = (scene: TScene) => allTracks(scene.tracks).map((track) => [track.type, track.name, "muted" in track ? track.muted : null, ...(track.elements as TimelineElement[]).map((element) => `${element.name} ${element.startTime / t(1)}+${element.duration / t(1)}`)]);

describe("making the clip", () => {
	test("an angle per camera from Main upward, named by its file, and the microphone as the only sound", () => {
		const { scenes, angles, sound } = multicam();
		const content = contentOf(scenes);
		expect(angles).toEqual(["Host", "Guest"]);
		expect(sound).toEqual(["Mic"]);
		expect(content.multicam).toEqual({ angles: ["angle-1", "angle-2"] });
		// Angles are tracks over an empty Main, which would pull its first clip to 0.
		expect(clipsOf(content)).toEqual([["video", "Host", true, "Host.mp4 0+60"], ["video", "Guest", true, "Guest.mp4 4.5+50"], ["video", content.tracks.main.name, false], ["audio", "Mic", false, "Mic.wav 0+68"]]);
		// From where angle 1 and the sound both run to where there is still a picture; the sound goes on as trim.
		expect(pieceOf(scenes)).toMatchObject({ name: "Episode", angle: "angle-1", sceneId: content.id });
		expect(seconds(pieceOf(scenes))).toEqual([0, 0, 60, 8]);
		expect(getHost(scenes).tracks.main.elements).toHaveLength(1);
		expect([...getHost(scenes).tracks.overlay, ...getHost(scenes).tracks.audio].flatMap(({ elements }): unknown[] => elements)).toEqual([]);
	});

	test("each angle and sound keeps the sound effects of the track it was on", () => {
		const scenes = recordings();
		const host = getHost(scenes);
		const [fx, mainFx] = [{ compOn: true, compRatio: 3 }, { compOn: true, compRatio: 6 }];
		host.tracks.audio[0] = { ...host.tracks.audio[0], audioFx: fx };
		host.tracks.main = { ...host.tracks.main, audioFx: mainFx };
		const { overlay, audio: [mic] } = contentOf(multicam({ scenes }).scenes).tracks;
		expect(mic.audioFx).toEqual(fx);
		expect(overlay.map((track) => ("audioFx" in track ? track.audioFx : undefined))).toEqual([mainFx, undefined]);
	});

	test("starts where the first angle and the sound both run, unless that would move it away from the rest of the timeline", () => {
		const late = (extra: TimelineElement[] = []) => {
			const scenes = recordings();
			const host = getHost(scenes);
			host.tracks.audio[0].elements[0] = { ...host.tracks.audio[0].elements[0], startTime: t(3) } as never;
			if (extra.length) host.tracks.overlay.unshift({ id: "t-text", name: "Titles", type: "text", hidden: false, elements: extra } as never);
			return scenes;
		};
		// Alone on the timeline: the silent 3 s before the microphone are trimmed and the clip starts the timeline.
		expect(seconds(pieceOf(multicam({ scenes: late() }).scenes))).toEqual([0, 3, 57, 11]);
		// With a title timed to the picture nothing may shift, so it starts as Main did.
		expect(seconds(pieceOf(multicam({ scenes: late([text("title", 5, 2)]) }).scenes))).toEqual([0, 0, 60, 11]);
	});

	test("one file used twice at the same time gives two angles, the sound split off a camera stays with it", () => {
		const scenes = recordings();
		const host = getHost(scenes);
		host.tracks.overlay.unshift({ id: "t-again", name: "Again", type: "video", muted: false, hidden: false, elements: [{ ...video("again", 10, 5), name: "Guest.mp4", mediaId: "media-cam-2" } as never] });
		const parts = multicamParts(host.tracks, [...CLIPS, { trackId: "t-again", elementId: "again" }]);
		expect(parts.angles.map(({ name, clips }) => [name, clips.map(({ id }) => id)])).toEqual([["Host", ["cam-1"]], ["Guest", ["cam-2"]], ["Guest (2)", ["again"]]]);
		expect(parts.sounds.map(({ name }) => name)).toEqual(["Mic"]);
	});

	test("without a microphone the camera nearest to the voice is heard, and one without sound never", () => {
		const parts = multicamParts(getHost(recordings()).tracks, CLIPS);
		const silent = new Set<string>();
		const hasSound = (id: string) => !silent.has(id);
		expect(chooseSound(parts, { hasSound })).toEqual(["media-mic"]);
		silent.add("media-mic");
		expect(chooseSound(parts, { hasSound, ranges: new Map([["media-cam-1", 12], ["media-cam-2", 31]]) })).toEqual(["media-cam-2"]);
		silent.add("media-cam-2");
		expect(chooseSound(parts, { hasSound, ranges: new Map([["media-cam-2", 31]]) })).toEqual(["media-cam-1"]);
		silent.add("media-cam-1");
		expect(chooseSound(parts, { hasSound })).toEqual([]);
	});

	test("numbers its name, takes names for the angles, and refuses sounds alone and more than nine angles", () => {
		const scenes = multicam({ name: undefined, names: ["Ana", " "] }).scenes;
		expect(pieceOf(scenes).name).toBe("Multicam clip 1");
		expect(nextMulticamName(scenes)).toBe("Multicam clip 2");
		expect(angleTracks(contentOf(scenes)).map(({ name }) => name)).toEqual(["Ana", "Guest"]);
		expect(() => multicam({ refs: [CLIPS[2]] })).toThrow("needs a video");
		const many = recordings();
		getHost(many).tracks.overlay = Array.from({ length: 9 }, (_, index) => ({ id: `o${index}`, name: "", type: "video", muted: false, hidden: false, elements: [video(`c${index}`, 0, 5)] })) as never;
		expect(() => buildMulticam({ scenes: many, hostSceneId: "main", refs: [CLIPS[0], ...Array.from({ length: 9 }, (_, index) => ({ trackId: `o${index}`, elementId: `c${index}` }))], fps: FPS, sound: [], newId: () => crypto.randomUUID() })).toThrow("at most 9 angles");
	});
});

describe("what a piece shows", () => {
	const { scenes } = multicam();
	const content = contentOf(scenes);

	test("the angle it names, and the first one for a name that is gone", () => {
		expect(angleOf(content, { angle: "angle-2" })?.number).toBe(2);
		expect(angleOf(content, { angle: "gone" })?.number).toBe(1);
		expect(angleOf(content, {})?.number).toBe(1);
		expect(angleOf({ tracks: content.tracks }, { angle: "angle-2" })).toBeNull();
		expect([isMulticamScene(content), isMulticamScene({ ...content, multicam: { angles: ["gone"] } }), isMulticamScene(undefined)]).toEqual([true, false, false]);
	});

	test("other angles are hidden, and everything that is no angle stays", () => {
		const logo = { ...content, tracks: { ...content.tracks, overlay: [{ id: "logo", name: "Logo", type: "graphic", hidden: false, elements: [] } as never, ...content.tracks.overlay] } };
		const shown = tracksShownBy(logo, { angle: "angle-2" });
		expect(shown.overlay.map(({ id, hidden }) => [id, hidden ?? false])).toEqual([["logo", false], ["angle-1", true], ["angle-2", false]]);
		expect(shown.audio).toBe(logo.tracks.audio);
		// The same object for the same content, so what is kept by it is not made again.
		expect(tracksShownBy(logo, { angle: "angle-2" })).toBe(shown);
		expect(tracksShownBy({ tracks: content.tracks }, { angle: "angle-2" })).toBe(content.tracks);
	});

	test("an angle hidden to see the one below it, while the clip is open, shows and is heard all the same", () => {
		const hidden = { ...content, tracks: { ...content.tracks, overlay: content.tracks.overlay.map((track) => ({ ...track, hidden: true, muted: false }) as typeof track) } };
		expect(tracksShownBy(hidden, { angle: "angle-2" }).overlay.map(({ id, hidden: off }) => [id, off])).toEqual([["angle-1", true], ["angle-2", false]]);
		expect(tracksHeard(content)).toBe(content.tracks);
		const heard = expandCompoundAudioTracks({ tracks: getHost(scenes).tracks, scenes: scenes.map((scene) => (scene.id === content.id ? hidden : scene)) });
		expect([...heard.overlay, ...heard.audio].flatMap(({ elements }) => elements.map(({ name }) => name))).toEqual(["Host.mp4", "Guest.mp4", "Mic.wav"]);
	});

	test("where it has no picture, from its start", () => {
		const at = (from: number, to: number, angle: string) => partsWithoutPicture(content, { angle, trimStart: t(from), duration: t(to - from) }).map(({ from: start, to: end }) => [start / t(1), end / t(1)]);
		expect(at(0, 60, "angle-1")).toEqual([]);
		expect(at(0, 60, "angle-2")).toEqual([[0, 4.5], [54.5, 60]]);
		expect(at(50, 60, "angle-2")).toEqual([[4.5, 10]]);
		expect(hasNoPicture(content, { angle: "angle-2", trimStart: t(0), duration: t(4) })).toBe(true);
		expect(hasNoPicture(content, { angle: "angle-2", trimStart: t(0), duration: t(5) })).toBe(false);
		expect(angleSpan(content, { angle: "angle-2" })).toEqual({ from: t(4.5), to: t(54.5) });
	});
});

describe("changes", () => {
	const cut = cutInto(multicam().scenes, [[0, 10, 1], [10, 20, 2], [20, 60, 1]]);
	const ids = ["piece-2", "piece-3"].map((elementId) => ({ trackId: "t-main", elementId }));
	const numbers = (scenes: TScene[], tracks = getHost(scenes).tracks) => tracks.main.elements.map((element) => angleOf(contentOf(scenes), element as CompoundElement)?.number);

	test("the chosen pieces show another angle, and the tracks stay as they are when all do already", () => {
		const { tracks } = getHost(cut);
		expect(numbers(cut, withAngle({ tracks, scenes: cut, refs: ids, number: 2 }))).toEqual([1, 2, 2]);
		expect(withAngle({ tracks, scenes: cut, refs: [ids[0]], number: 2 })).toBe(tracks);
		expect(withAngle({ tracks, scenes: cut, refs: ids, number: 3 })).toBe(tracks);
	});

	test("another order gives the angles new numbers, and the pieces go on showing what they showed", () => {
		const moved = cut.map((scene) => (scene.multicam ? movedAngle(scene, "angle-2", 0) : scene));
		expect(contentOf(moved).multicam?.angles).toEqual(["angle-2", "angle-1"]);
		expect(numbers(moved)).toEqual([2, 1, 2]);
		expect(movedAngle(contentOf(cut), "angle-1", 0)).toBe(contentOf(cut));
		expect(movedAngle(contentOf(cut), "angle-3", 0)).toBe(contentOf(cut));
	});

	test("a name and who is heard", () => {
		const content = contentOf(cut);
		expect(angleTracks(renamedTrack(content, "angle-2", "Budi")).map(({ name }) => name)).toEqual(["Host", "Budi"]);
		expect(angleTracks(heardTrack(content, "angle-2", true)).map(({ muted }) => muted)).toEqual([true, false]);
		expect(heardTrack(content, "angle-3", false).tracks.audio[0].muted).toBe(true);
	});
});

describe("other tools on a piece", () => {
	test("Make normal clips gives the recording it shows on its own track, without its sound, and the microphone", () => {
		const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 20, 2]]);
		const { scenes: after } = ungroupCompoundElement({ scenes, hostSceneId: "main", ref: { trackId: "t-main", elementId: "piece-2" }, fps: FPS });
		const host = getHost(after);
		const guest = host.tracks.main.elements.find(({ name }) => name === "Guest.mp4")!;
		expect(seconds(guest)).toEqual([10, 5.5, 10, 34.5]);
		expect(guest.params.muted).toBe(true);
		expect(allTracks(host.tracks).flatMap((track) => (track.elements as TimelineElement[]).map(({ name, type, startTime }) => [track.type, type, name, startTime / t(1)])))
			.toEqual([["video", "compound", "Episode", 0], ["video", "video", "Guest.mp4", 10], ["audio", "audio", "Mic.wav", 10]]);
		// The first piece still shows the multicam clip, with all it had.
		expect(contentOf(after).multicam).toEqual({ angles: ["angle-1", "angle-2"] });
	});

	test("a camera that is heard but not shown comes out as sound", () => {
		const scenes = cutInto(multicam({ sound: ["media-cam-1"] }).scenes, [[10, 20, 2]]);
		const { scenes: after } = ungroupCompoundElement({ scenes, hostSceneId: "main", ref: { trackId: "t-main", elementId: pieceOf(scenes).id }, fps: FPS });
		expect(allTracks(getHost(after).tracks).flatMap((track) => (track.elements as TimelineElement[]).map(({ name, type }) => [track.type, type, name]))).toEqual([["video", "video", "Guest.mp4"], ["audio", "audio", "Host.mp4"]]);
	});

	test("a copy has its own content, and shows the same angle of it", () => {
		const { scenes } = multicam();
		const piece = { ...pieceOf(scenes), angle: "angle-2" };
		const { elements: [copy], scenes: [content] } = deepCopyCompoundElements({ elements: [piece], sourceScenes: scenes });
		expect(content.id).not.toBe(piece.sceneId);
		expect(content.multicam!.angles).toHaveLength(2);
		expect(content.multicam!.angles).not.toContain("angle-2");
		expect(angleOf(content, copy as CompoundElement)).toMatchObject({ number: 2, track: { name: "Guest" } });
	});

	test("the blurred background is the angle that shows", () => {
		const scenes = cutInto(multicam().scenes, [[10, 20, 2]]);
		expect(expandCompoundMainTrackMedia({ elements: [pieceOf(scenes)], scenes }).map((element) => [(element as { mediaId?: string }).mediaId, element.startTime / t(1), element.duration / t(1)])).toEqual([["media-cam-2", 10, 10]]);
	});
});
