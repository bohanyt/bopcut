import { afterEach, describe, expect, mock, test } from "bun:test";
import type { DraftOp } from "@/agent/draft";
import type { TProject } from "@/project/types";
import { clipSourceEnd } from "@/retime/curve";
import type { AudioElement, ImageElement, RetimeConfig, SceneTracks, TextElement, TimelineElement, TimelineTrack, TScene, VideoElement } from "@/timeline";
import { buildSeparatedAudioElement } from "@/timeline/audio-separation";
import { type FineTrim, type FineTrimKind, framesToWord, startFineTrim } from "@/timeline/fine-trim";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("@/agent/draft");

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const FPS = { numerator: 30, denominator: 1 };

/** A clip of a 10 s recording, from `from` in it. */
function video({ id, start, duration, from = 3, retime, ...more }: { id: string; start: number; duration: number; from?: number; retime?: RetimeConfig } & Omit<Partial<VideoElement>, "duration">): VideoElement {
	const clip = {
		id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration),
		trimStart: T(from), trimEnd: T(0), sourceDuration: T(10), params: {}, ...(retime && { retime }), ...more,
	} as VideoElement;
	return { ...clip, trimEnd: mediaTime({ ticks: Math.round(T(10) - clipSourceEnd(clip)) }) };
}
const soundOf = (clip: VideoElement) => ({ ...buildSeparatedAudioElement({ sourceElement: clip }), id: `${clip.id}-sound` }) as AudioElement;
const tracksWith = (main: (VideoElement | ImageElement)[], audio: AudioElement[][] = [], overlay: SceneTracks["overlay"] = []): SceneTracks => ({
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
	overlay,
	audio: audio.map((elements, index) => ({ id: `t-audio-${index}`, name: "Audio", type: "audio", muted: false, elements })),
});
/** A, B and C, 2 s each, one after the other. */
const three = (more: Partial<Record<"A" | "B" | "C", Omit<Partial<VideoElement>, "duration"> & { from?: number }>> = {}) =>
	(["A", "B", "C"] as const).map((id, index) => video({ id, start: index * 2, duration: 2, ...more[id] }));

const elementsOf = (tracks: SceneTracks) => [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track: TimelineTrack): TimelineElement[] => track.elements);
const find = (tracks: SceneTracks, id: string) => elementsOf(tracks).find((element) => element.id === id)!;
/** Start, length and where in its recording a clip starts, in seconds. */
const span = (tracks: SceneTracks, id: string) => {
	const element = find(tracks, id);
	return [s(element.startTime), s(element.duration), s(element.trimStart)];
};
function start(tracks: SceneTracks, kind: FineTrimKind, elementId: string, more: Partial<Parameters<typeof startFineTrim>[0]> = {}): FineTrim {
	const trackId = [...tracks.overlay, tracks.main, ...tracks.audio].find((track) => track.elements.some(({ id }) => id === elementId))!.id;
	const trim = startFineTrim({ tracks, kind, ref: { trackId, elementId }, fps: FPS, ...more });
	if ("refused" in trim) throw new Error(`${trim.refused}: ${trim.elementId}`);
	return trim;
}
const refusal = (tracks: SceneTracks, kind: FineTrimKind, elementId: string, trackId = "t-main") => startFineTrim({ tracks, kind, ref: { trackId, elementId }, fps: FPS });

describe("roll", () => {
	test("moves the cut: one clip gets longer as the other gets shorter, and both keep their footage in place", () => {
		const tracks = tracksWith(three());
		const { frames, tracks: after, limit } = start(tracks, "roll", "B").at(15);
		expect([frames, limit]).toEqual([15, null]);
		expect([span(after, "A"), span(after, "B"), span(after, "C")]).toEqual([[0, 2.5, 3], [2.5, 1.5, 3.5], [4, 2, 3]]);
		expect(s(find(after, "A").trimEnd)).toBe(4.5);
		const back = start(tracks, "roll", "B").at(-15).tracks;
		expect([span(back, "A"), span(back, "B")]).toEqual([[0, 1.5, 3], [1.5, 2.5, 2.5]]);
	});

	test("the cut at the clip's end is the next clip's", () => {
		const trim = start(tracksWith(three()), "roll", "B", { edge: "end" });
		expect([trim.ref.elementId, trim.before?.elementId]).toEqual(["C", "B"]);
	});

	test("stops where a recording ends, and at a clip one frame long, and says which clip it was", () => {
		// A has 1 s left after it; B starts 0.5 s into its recording.
		const trim = start(tracksWith(three({ A: { from: 7 }, B: { from: 0.5 } })), "roll", "B");
		expect([trim.min, trim.max]).toEqual([-15, 30]);
		expect(trim.at(45)).toMatchObject({ frames: 30, limit: { reason: "recording", elementId: "A" } });
		expect(trim.at(-45)).toMatchObject({ frames: -15, limit: { reason: "recording", elementId: "B" } });
		const short = start(tracksWith(three()), "roll", "B").at(500);
		expect(short).toMatchObject({ frames: 59, limit: { reason: "length", elementId: "B" } });
		expect(s(find(short.tracks, "B").duration)).toBe(0.033);
	});

	test("a picture never runs out", () => {
		const [A, B] = three();
		const picture = { ...A, type: "image", sourceDuration: undefined, trimStart: T(0), trimEnd: T(0) } as unknown as ImageElement;
		expect(start(tracksWith([picture, B]), "roll", "B").at(30).tracks.main.elements.map((clip) => s(clip.duration))).toEqual([3, 1]);
	});

	test("keys stay with the footage", () => {
		const animations = { opacity: { keys: [{ id: "k", time: T(1), value: 1, segmentToNext: "linear", tangentMode: "auto" }] } };
		const after = start(tracksWith(three({ B: { animations: animations as never } })), "roll", "B").at(15).tracks;
		expect((find(after, "B").animations?.opacity as { keys: { time: number }[] }).keys.map(({ time }) => s(time))).toEqual([0.5]);
	});

	test("needs two clips that touch, and refuses a locked one", () => {
		const apart = [video({ id: "A", start: 0, duration: 2 }), video({ id: "B", start: 3, duration: 2 })];
		expect(refusal(tracksWith(apart), "roll", "B")).toEqual({ refused: "no-neighbour", elementId: "B" });
		expect(refusal(tracksWith(three()), "roll", "A")).toEqual({ refused: "no-neighbour", elementId: "A" });
		expect(refusal(tracksWith(three({ A: { locked: true } })), "roll", "B")).toEqual({ refused: "locked", elementId: "A" });
		expect(refusal(tracksWith(three()), "roll", "gone")).toEqual({ refused: "missing", elementId: "gone" });
	});
});

describe("slip", () => {
	test("shows another part of the recording, with the place and length as they were", () => {
		const after = start(tracksWith(three()), "slip", "B").at(30).tracks;
		expect([span(after, "A"), span(after, "B"), span(after, "C")]).toEqual([[0, 2, 3], [2, 2, 4], [4, 2, 3]]);
		expect(s(find(after, "B").trimEnd)).toBe(4);
	});

	test("stops at both ends of the recording", () => {
		const trim = start(tracksWith(three({ B: { from: 1 } })), "slip", "B");
		expect([trim.min, trim.max]).toEqual([-30, 210]);
		expect(trim.at(-99)).toMatchObject({ frames: -30, limit: { reason: "recording", elementId: "B" } });
		expect(s(find(trim.at(999).tracks, "B").trimEnd)).toBe(0);
	});

	test("at another speed, and on a speed ramp, the clip stays as long and inside its recording", () => {
		const fast = start(tracksWith(three({ B: { retime: { rate: 2 } } })), "slip", "B");
		expect(fast.max).toBe(45);
		expect(span(fast.at(30).tracks, "B")).toEqual([2, 2, 5]);
		const ramp: RetimeConfig = { rate: 1, points: [{ time: T(4), rate: 1 }, { time: T(6), rate: 0.5 }] };
		const slow = start(tracksWith(three({ B: { retime: ramp } })), "slip", "B");
		const last = find(slow.at(9999).tracks, "B");
		expect(s(last.duration)).toBe(2);
		expect(clipSourceEnd(last)).toBeLessThanOrEqual(T(10) + 2);
		// The part after the ramp plays at half speed: 2 s of the timeline are 1 s of it.
		expect(s(last.trimStart)).toBeCloseTo(9, 1);
	});

	test("a picture has nothing else to show", () => {
		const picture = { ...three()[1], type: "image", sourceDuration: undefined } as unknown as ImageElement;
		expect(refusal(tracksWith([picture]), "slip", "B")).toEqual({ refused: "no-recording", elementId: "B" });
	});
});

describe("slide", () => {
	test("moves the clip between its neighbours, which give and take the room", () => {
		const after = start(tracksWith(three()), "slide", "B").at(-15).tracks;
		expect([span(after, "A"), span(after, "B"), span(after, "C")]).toEqual([[0, 1.5, 3], [1.5, 2, 3], [3.5, 2.5, 2.5]]);
	});

	test("stops at the neighbours' recordings", () => {
		const trim = start(tracksWith(three({ A: { from: 7.5 }, C: { from: 1 } })), "slide", "B");
		expect(trim.at(99)).toMatchObject({ frames: 15, limit: { reason: "recording", elementId: "A" } });
		expect(trim.at(-99)).toMatchObject({ frames: -30, limit: { reason: "recording", elementId: "C" } });
	});

	test("needs a clip on both sides", () => {
		expect(refusal(tracksWith(three()), "slide", "A")).toEqual({ refused: "no-neighbour", elementId: "A" });
		expect(refusal(tracksWith(three()), "slide", "C")).toEqual({ refused: "no-neighbour", elementId: "C" });
	});
});

describe("separated sound", () => {
	const clips = three({ A: { isSourceAudioEnabled: false }, B: { isSourceAudioEnabled: false }, C: { isSourceAudioEnabled: false } });
	const tracks = tracksWith(clips, [clips.map(soundOf)]);

	test("goes with its video in every edit", () => {
		for (const [kind, frames] of [["roll", 12], ["slip", -20], ["slide", 9]] as const) {
			const after = start(tracks, kind, "B").at(frames).tracks;
			for (const id of ["A", "B", "C"]) expect([kind, id, ...span(after, `${id}-sound`)]).toEqual([kind, id, ...span(after, id)]);
		}
	});

	test("stays where it is when asked", () => {
		const after = start(tracks, "roll", "B", { sound: false }).at(12).tracks;
		expect([span(after, "A-sound"), span(after, "B-sound")]).toEqual([[0, 2, 3], [2, 2, 3]]);
		expect(span(after, "B")).toEqual([2.4, 1.6, 3.4]);
	});

	test("rolled on its own, the sound changes before or after the picture", () => {
		const after = start(tracks, "roll", "B-sound").at(-12).tracks;
		expect([span(after, "B-sound"), span(after, "B")]).toEqual([[1.6, 2.4, 2.6], [2, 2, 3]]);
	});

	test("another clip on its track stops it, and a locked one refuses the edit", () => {
		const music = { ...soundOf(clips[0]), id: "music", mediaId: "music", startTime: T(2.5), duration: T(3) } as AudioElement;
		const trim = start(tracksWith(clips, [[soundOf(clips[0]), music]]), "roll", "B");
		expect(trim.at(60)).toMatchObject({ frames: 15, limit: { reason: "clip", elementId: "music" } });
		const locked = tracksWith(clips, [clips.map((clip) => ({ ...soundOf(clip), locked: clip.id === "A" }))]);
		expect(refusal(locked, "roll", "B")).toEqual({ refused: "locked", elementId: "A-sound" });
	});
});

describe("captions and transitions", () => {
	const root = (tracks: SceneTracks): TScene => ({ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks });
	const draft = (tracks: SceneTracks, ops: DraftOp[]) => {
		const out = computeAgentDraft({ scenes: [root(tracks)], rootSceneId: "main", ops, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: FPS, ripple: false });
		for (const result of out.results) expect(result).toMatchObject({ ok: true });
		return out.scenes[0].tracks;
	};
	const partOf = (tracks: SceneTracks, id: string) => elementsOf(tracks).find((element) => element.agentId?.startsWith(`${id}~`));

	test("a caption stays with the words its clip says", () => {
		const caption = {
			id: "caption", type: "text", name: "caption", startTime: T(2.5), duration: T(1), trimStart: T(0), trimEnd: T(0), captionOf: "B", params: { content: "halo" },
			caption: { words: [{ text: "halo", start: 0, end: 1 }] },
		} as unknown as TextElement;
		const tracks = tracksWith(three(), [], [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [caption] }]);
		expect(span(start(tracks, "slide", "B").at(15).tracks, "caption")[0]).toBe(3);
		expect(span(start(tracks, "slip", "B").at(9).tracks, "caption")[0]).toBe(2.2);
		expect(span(start(tracks, "roll", "B").at(-9).tracks, "caption")[0]).toBe(2.5);
	});

	test("a crossfade moves with its cut and goes on from the clip's new end", () => {
		const tracks = draft(tracksWith(three()), [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
		const after = start(tracks, "roll", "B").at(15).tracks;
		const part = partOf(after, "B")!;
		expect([s(part.startTime), s(part.duration), s(part.trimStart)]).toEqual([2.5, 0.5, 5.5]);
	});

	test("the cut stops where the transition would run out of footage or of clip", () => {
		// A ends 1 s before its recording does, and the crossfade shows half of that.
		const tracks = draft(tracksWith(three({ A: { from: 7 } })), [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
		const roll = start(tracks, "roll", "B");
		expect(roll.at(60)).toMatchObject({ frames: 15, limit: { reason: "transition", elementId: "A" } });
		expect(s(partOf(roll.at(60).tracks, "B")!.duration)).toBe(0.5);
		// A slip of A has the same half second.
		expect(start(tracks, "slip", "A").max).toBe(15);
		const flash = draft(tracksWith(three()), [{ op: "transition", match: { agentId: "B" }, type: "flash", duration: 1 }]);
		expect(start(flash, "roll", "B").at(60)).toMatchObject({ frames: 45, limit: { reason: "transition", elementId: "B" } });
	});

	test("a clip that slides in still starts outside the picture", () => {
		const tracks = draft(tracksWith(three()), [{ op: "transition", match: { agentId: "B" }, type: "slide-left", duration: 0.5 }]);
		const keysOf = (after: SceneTracks) => (find(after, "B").animations?.["transform.positionX"] as { keys: { time: number; value: number }[] }).keys.map(({ time, value }) => [s(time), value]);
		expect(keysOf(tracks)).toEqual([[0, 1080], [0.5, 0]]);
		for (const kind of ["roll", "slip", "slide"] as const) expect([kind, keysOf(start(tracks, kind, "B").at(9).tracks)]).toEqual([kind, keysOf(tracks)]);
	});
});

test("the timeline never changes length, clips never overlap and no clip plays past its recording, at any frame rate and speed", () => {
	for (const fps of [FPS, { numerator: 30000, denominator: 1001 }, { numerator: 24000, denominator: 1001 }, { numerator: 25, denominator: 1 }]) {
		const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
		const onFrames = (count: number) => Math.round(count * frame) / TICKS_PER_SECOND;
		for (const rate of [1, 0.7, 1.3]) {
			const clips = ["A", "B", "C"].map((id, index) => video({ id, start: onFrames(index * 50), duration: onFrames((index + 1) * 50) - onFrames(index * 50), from: 2.0007, retime: rate === 1 ? undefined : { rate } }));
			const tracks = tracksWith(clips);
			for (const kind of ["roll", "slip", "slide"] as const) {
				const trim = start(tracks, kind, "B", { fps });
				for (const frames of [-9999, -37, -1, 1, 37, 9999]) {
					const after = trim.at(frames).tracks.main.elements as VideoElement[];
					expect(after[0].startTime).toBe(T(0));
					for (const [index, clip] of after.entries()) {
						const next = after[index + 1];
						if (next) expect(clip.startTime + clip.duration).toBe(next.startTime);
						else expect(clip.startTime + clip.duration).toBe(clips[2].startTime + clips[2].duration);
						expect(clip.trimStart).toBeGreaterThanOrEqual(0);
						expect(Math.abs(clipSourceEnd(clip) + clip.trimEnd - T(10))).toBeLessThanOrEqual(2);
						// On the frames the project has.
						expect(Math.abs(clip.startTime / frame - Math.round(clip.startTime / frame))).toBeLessThan(0.001);
					}
				}
			}
		}
	}
});

describe("to a word", () => {
	const words = [{ text: "Halo,", start: 1, end: 1.4 }, { text: "ini", start: 3.5, end: 3.7 }, { text: "Ini", start: 4.21, end: 4.4 }, { text: "ini", start: 9, end: 9.2 }];
	const tracks = tracksWith(three());
	const to = (trim: FineTrim, word: Parameters<typeof framesToWord>[0]["word"], at: "starts" | "ends" = "starts", of = find(tracks, "B")) => {
		const found = framesToWord({ trim, of, words, word, at, fps: FPS });
		return typeof found === "string" ? found : [found.frames, found.word.start];
	};

	test("the nearest one within reach, on the frame that leaves it whole", () => {
		const roll = start(tracks, "roll", "B");
		expect(to(roll, "ini")).toEqual([15, 3.5]);
		expect(to(roll, { text: "ini", occurrence: 2 })).toEqual([36, 4.21]);
		expect(to(roll, "ini", "ends")).toEqual([21, 3.5]);
		expect(to(roll, "halo")).toBe('"halo" is out of reach');
		expect(to(roll, "dadah")).toBe('no "dadah" in the clip\'s words');
		expect(to(roll, { text: "ini", occurrence: 3 })).toBe('only 2 of "ini" within reach');
	});

	test("a slip brings the clip's start or end to the word", () => {
		const slip = start(tracks, "slip", "B");
		expect(to(slip, "halo")).toEqual([-60, 1]);
		expect(to(slip, { text: "ini", occurrence: 3 }, "ends")).toEqual([126, 9]);
	});

	test("a slide goes to a word of a clip that stays", () => {
		const voice = { ...soundOf(three()[0]), id: "voice", startTime: T(0), trimStart: T(0), duration: T(6) } as AudioElement;
		const slide = start(tracksWith(three(), [[voice]]), "slide", "B");
		expect(to(slide, "halo", "starts", voice)).toEqual([-30, 1]);
		expect(to(slide, { text: "ini", occurrence: 1 }, "ends", voice)).toEqual([-9, 3.5]);
	});
});

describe("in the editor", () => {
	afterEach(() => EditorCore.reset());
	function open(tracks: SceneTracks) {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const scenes = [{ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks }] as TScene[];
		editor.project.setActiveProject({ project: {
			metadata: { id: "p", name: "p", duration: T(6), createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", version: 1,
			settings: { fps: FPS, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
		} as TProject });
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		return editor;
	}

	test("a drag previews, and is one Undo step of its own name; with ripple editing on nothing after it moves", () => {
		const clips = three({ A: { isSourceAudioEnabled: false } });
		const later = { ...soundOf(clips[2]), id: "later", startTime: T(5) } as AudioElement;
		const editor = open(tracksWith(clips, [[soundOf(clips[0]), later]]));
		editor.command.isRippleEnabled = true;
		const now = () => editor.scenes.getActiveScene().tracks;
		const before = now();
		const trim = editor.timeline.startFineTrim({ kind: "roll", ref: { trackId: "t-main", elementId: "B" } });
		if ("refused" in trim) throw new Error(trim.refused);
		editor.timeline.previewFineTrim({ trim, frames: -30 });
		expect(now()).toBe(before);
		expect(editor.timeline.isPreviewActive()).toBe(true);
		expect(editor.timeline.commitFineTrim({ trim, frames: -30 })).toMatchObject({ frames: -30, limit: null });
		expect(editor.timeline.isPreviewActive()).toBe(false);
		expect([span(now(), "B"), span(now(), "A-sound"), span(now(), "later")[0]]).toEqual([[1, 3, 2], [0, 1, 3], 5]);
		expect(find(now(), "B").humanFields).toEqual(expect.arrayContaining(["start", "duration", "trimStart"]));
		// Started from tracks that are gone: nothing to commit.
		expect(editor.timeline.commitFineTrim({ trim, frames: 5 })).toMatchObject({ frames: 0, command: null });
		editor.command.undo();
		expect(now()).toBe(before);
		expect(editor.command.canUndo()).toBe(false);
	});
});
