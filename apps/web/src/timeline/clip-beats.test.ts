import { describe, expect, test } from "bun:test";
import { type MediaBeats, parseMediaBeats, shownBeats } from "@/media/beats";
import type { AudioElement, SceneTracks, TimelineElement, TimelineTrack, VideoElement } from "@/timeline";
import { audio, t, video } from "@/timeline/__tests__/compound-fixtures";
import { type BeatStep, beatsOnClip, canCutOnBeats, cutOnBeats, getBeatSnapPoints } from "./clip-beats";
import { beatsPerMark } from "./components/beat-marks";

const FPS = { numerator: 30, denominator: 1 };
const s = (ticks: number) => Math.round((ticks / t(1)) * 1000) / 1000;
const image = (id: string, start: number, duration: number) => ({ ...video(id, start, duration), type: "image" }) as unknown as VideoElement;
/** A clip of a file of `source` seconds. */
const footage = (id: string, start: number, duration: number, source: number, trimStart = 0) =>
	({ ...video(id, start, duration), trimStart: t(trimStart), trimEnd: t(source - trimStart - duration), sourceDuration: t(source) }) as VideoElement;

/** A song with a beat every half second from 0.25 s, for 20 s; the third one starts a bar. */
const SONG: MediaBeats = { at: Array.from({ length: 40 }, (_, i) => 0.25 + i / 2), bar: 2 };
const media = [{ id: "media-song", beats: SONG }, { id: "media-a" }];

function timeline(main: TimelineElement[], sound: TimelineElement[] = [audio("song", 0, 20)], more: Partial<TimelineTrack> = {}): SceneTracks {
	return {
		overlay: [],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main as VideoElement[], ...more } as SceneTracks["main"],
		audio: [{ id: "t-song", name: "Music", type: "audio", muted: false, elements: sound as AudioElement[] }],
	};
}
const refs = (...ids: string[]) => ids.map((elementId) => ({ trackId: "t-main", elementId }));
const spans = (tracks: SceneTracks) => tracks.main.elements.map((clip) => [clip.id, s(clip.startTime), s(clip.startTime + clip.duration)]);
const cut = (tracks: SceneTracks, ids: string[], every: BeatStep = 1, ripples = false) =>
	cutOnBeats({ tracks, refs: refs(...ids), every, ripples, media, fps: FPS, scenes: [], newId: () => "new" });

describe("beats kept with a file", () => {
	test("are read back as they were stored, and refused when they are something else", () => {
		expect(parseMediaBeats({ at: [0.5, 1], bar: 1 })).toEqual({ at: [0.5, 1], bar: 1 });
		expect(parseMediaBeats({ at: [], bar: 0, hidden: true })).toEqual({ at: [], bar: 0, hidden: true });
		for (const wrong of [null, "1", { at: [1, 0.5], bar: 0 }, { at: [1, Number.NaN], bar: 0 }, { at: ["1"], bar: 0 }, { at: [1] }, { at: [1], bar: -1 }, { at: [1], bar: 0.5 }]) expect(parseMediaBeats(wrong)).toBeNull();
	});

	test("are shown unless they were hidden or there are none", () => {
		expect(shownBeats({ beats: SONG })).toBe(SONG);
		expect(shownBeats({ beats: { ...SONG, hidden: true } })).toBeNull();
		expect(shownBeats({ beats: { at: [], bar: 0 } })).toBeNull();
		expect(shownBeats(undefined)).toBeNull();
	});
});

describe("the beats of a clip", () => {
	const marks = (element: TimelineElement) => beatsOnClip(element, SONG, FPS).map(({ time, index }) => [s(time), index]);

	test("stay on the beat when it is moved, trimmed or sped up, on whole frames", () => {
		// 0.25 s is between two frames of 30: the marks are where a cut can be.
		expect(marks(audio("song", 0, 1.5))).toEqual([[0.267, -2], [0.767, -1], [1.267, 0]]);
		expect(marks(audio("song", 10, 1))).toEqual([[10.267, -2], [10.767, -1]]);
		expect(marks({ ...audio("song", 10, 1), trimStart: t(1) } as TimelineElement)).toEqual([[10.267, 0], [10.767, 1]]);
		// Twice as fast: beats of the file 0.5 s apart are 0.25 s apart, and two seconds of it play.
		expect(marks({ ...audio("song", 10, 1), retime: { rate: 2 } } as TimelineElement).map(([time]) => time)).toEqual([10.133, 10.367, 10.633, 10.867]);
	});

	test("are what edits snap to, but for the clips being moved and those that play no sound", () => {
		const tracks = timeline([footage("a", 0, 2, 9)], [audio("song", 0, 1)]);
		expect(getBeatSnapPoints({ tracks, media, fps: FPS })).toEqual([
			{ time: t(8 / 30), type: "beat", elementId: "song", trackId: "t-song" },
			{ time: t(23 / 30), type: "beat", elementId: "song", trackId: "t-song" },
		]);
		expect(getBeatSnapPoints({ tracks, media, fps: FPS, excludeElementIds: new Set(["song"]) })).toEqual([]);
		expect(getBeatSnapPoints({ tracks, media: [{ id: "media-song", beats: { ...SONG, hidden: true } }], fps: FPS })).toEqual([]);
		// A video with its own music, and the same with its sound taken out.
		const film = { ...video("film", 0, 1), mediaId: "media-song" } as VideoElement;
		expect(getBeatSnapPoints({ tracks: timeline([film], []), media, fps: FPS })).toHaveLength(2);
		expect(getBeatSnapPoints({ tracks: timeline([{ ...film, isSourceAudioEnabled: false }], []), media, fps: FPS })).toEqual([]);
	});

	test("are thinned out when zoomed out, down to whole bars", () => {
		const beats = beatsOnClip(audio("song", 0, 20), SONG, FPS);
		// 0.5 s apart: 50, 10, 5 and 2 pixels.
		expect([100, 20, 10, 4].map((zoom) => beatsPerMark(beats, zoom))).toEqual([1, 2, 4, 8]);
		expect(beatsPerMark([], 10)).toBe(1);
	});
});

describe("Cut on the beats", () => {
	// Beats that start a bar: 1.25, 3.25, 5.25, … s; every one: 0.25, 0.75, 1.25, … s; all on the nearest frame.
	test("plays the clips one after another, each until the next beat that counts", () => {
		const pictures = timeline([image("a", 0, 5), image("b", 5, 5), image("c", 10, 5)]);
		const beats = cut(pictures, ["a", "b", "c"])!;
		expect(spans(beats.tracks)).toEqual([["a", 0, 0.267], ["b", 0.267, 0.767], ["c", 0.767, 1.267]]);
		expect([beats.onBeat, beats.offBeat]).toEqual([3, 0]);
		expect(spans(cut(pictures, ["a", "b", "c"], 4)!.tracks)).toEqual([["a", 0, 1.267], ["b", 1.267, 3.267], ["c", 3.267, 5.267]]);
		expect(spans(cut(pictures, ["a", "b", "c"], 8)!.tracks)).toEqual([["a", 0, 5.267], ["b", 5.267, 9.267], ["c", 9.267, 13.267]]);
	});

	test("does not leave a flash of the first clip when it starts just before a beat", () => {
		expect(spans(cut(timeline([image("a", 0.1, 5), image("b", 6, 5)]), ["a", "b"])!.tracks)).toEqual([["a", 0.1, 0.767], ["b", 0.767, 1.267]]);
	});

	test("keeps what a video shows from its start, longer or shorter, at any speed", () => {
		const fast = { ...footage("fast", 4, 1, 9, 1), retime: { rate: 2 }, trimEnd: t(6) } as VideoElement;
		const made = cut(timeline([footage("a", 0, 4, 9, 2), fast]), ["a", "fast"], 4)!;
		expect(spans(made.tracks)).toEqual([["a", 0, 1.267], ["fast", 1.267, 3.267]]);
		const [a, b] = made.tracks.main.elements as VideoElement[];
		expect([a.trimStart, a.trimEnd, b.trimStart, b.trimEnd].map(s)).toEqual([2, 5.733, 1, 4]);
	});

	test("a clip too short for it ends on the last beat it reaches; one that reaches none keeps all it has", () => {
		const made = cut(timeline([footage("a", 0, 1.1, 1.1), footage("b", 2, 0.3, 0.3), image("c", 3, 5)]), ["a", "b", "c"], 4)!;
		expect(spans(made.tracks)).toEqual([["a", 0, 0.767], ["b", 0.767, 1.067], ["c", 1.067, 3.267]]);
		expect([made.onBeat, made.offBeat]).toEqual([2, 1]);
	});

	test("clips past the end of the music, or before it starts, keep their length", () => {
		const early = timeline([image("a", 0, 2), image("b", 2, 2)], [audio("song", 10, 5)]);
		expect(spans(cut(early, ["a", "b"])!.tracks)).toEqual([["a", 0, 2], ["b", 2, 4]]);
		const late = cut(timeline([image("a", 0, 2), image("b", 2, 2), image("c", 4, 2)], [audio("song", 0, 1)]), ["a", "b", "c"])!;
		expect(spans(late.tracks)).toEqual([["a", 0, 0.267], ["b", 0.267, 0.767], ["c", 0.767, 2.767]]);
		expect(late.offBeat).toBe(1);
	});

	test("the clips after them stay, close up with ripple editing, and make room when there is none", () => {
		const tracks = timeline([image("a", 0, 5), image("b", 5, 5), image("c", 10, 5), image("d", 16, 1)]);
		expect(spans(cut(tracks, ["a", "b"])!.tracks).slice(2)).toEqual([["c", 10, 15], ["d", 16, 17]]);
		// What was 0 and 1 s after the clip before stays so.
		expect(spans(cut(tracks, ["a", "b"], 1, true)!.tracks).slice(2)).toEqual([["c", 0.767, 5.767], ["d", 6.767, 7.767]]);
		const tight = timeline([image("a", 0, 1), image("b", 1, 1), image("c", 2, 5)]);
		expect(spans(cut(tight, ["a", "b"], 4)!.tracks)).toEqual([["a", 0, 1.267], ["b", 1.267, 3.267], ["c", 3.267, 8.267]]);
	});

	test("sound taken out of a video goes with it: cut as long, and moved when it makes room", () => {
		const film = (id: string, start: number, duration: number) => ({ ...footage(id, start, duration, 9, 1), isSourceAudioEnabled: false }) as VideoElement;
		const sound = (of: string, start: number, duration: number, more: object = {}) =>
			({ ...audio(`${of}-sound`, start, duration), mediaId: `media-${of}`, trimStart: t(1), trimEnd: t(8 - duration), sourceDuration: t(9), ...more }) as AudioElement;
		const withSound = (sounds: AudioElement[]) => {
			const tracks = timeline([film("a", 0, 1), film("b", 1, 1), film("c", 2, 5)]);
			return { ...tracks, audio: [...tracks.audio, { id: "t-voice", name: "Voice", type: "audio" as const, muted: false, elements: sounds }] };
		};
		const heard = (tracks: SceneTracks) => tracks.audio[1].elements.map((clip) => [clip.id, s(clip.startTime), s(clip.startTime + clip.duration), s(clip.trimEnd)]);
		const made = cut(withSound([sound("a", 0, 1), sound("b", 1, 1), sound("c", 2, 5)]), ["a", "b"], 4)!.tracks;
		expect(spans(made)).toEqual([["a", 0, 1.267], ["b", 1.267, 3.267], ["c", 3.267, 8.267]]);
		expect(heard(made)).toEqual([["a-sound", 0, 1.267, 6.733], ["b-sound", 1.267, 3.267, 6], ["c-sound", 3.267, 8.267, 3]]);
		// One that is locked stays, and so does the rest where it would lie over that.
		expect(heard(cut(withSound([sound("a", 0, 1), sound("b", 1, 1, { locked: true })]), ["a", "b"], 4)!.tracks)).toEqual([["a-sound", 0, 1, 7], ["b-sound", 1, 2, 7]]);
	});

	test("is offered for clips that follow each other on one track, none of them locked, with beats after them", () => {
		const tracks = timeline([image("a", 0, 5), image("b", 5, 5), image("c", 10, 5)]);
		const can = (on: SceneTracks, ids: string[], files: Parameters<typeof canCutOnBeats>[0]["media"] = media) => canCutOnBeats({ tracks: on, refs: refs(...ids), media: files, fps: FPS });
		expect(can(tracks, ["a", "b"])).toBe(true);
		expect(can(tracks, ["b", "a", "c"])).toBe(true);
		expect(can(tracks, ["a"])).toBe(false);
		expect(can(tracks, ["a", "c"])).toBe(false);
		expect(can(tracks, ["a", "b"], [{ id: "media-song" }])).toBe(false);
		expect(can(timeline([image("a", 30, 5), image("b", 35, 5)]), ["a", "b"])).toBe(false);
		expect(can(timeline([image("a", 0, 5), { ...image("b", 5, 5), locked: true }]), ["a", "b"])).toBe(false);
		expect(canCutOnBeats({ tracks, refs: [{ trackId: "t-song", elementId: "song" }, { trackId: "t-main", elementId: "a" }], media, fps: FPS })).toBe(false);
		// A locked clip after them cannot make room.
		expect(cut(timeline([image("a", 0, 1), image("b", 1, 1), { ...image("c", 2, 5), locked: true }]), ["a", "b"], 4)).toBeNull();
	});
});
