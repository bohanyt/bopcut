import { afterEach, describe, expect, mock, test } from "bun:test";
import type { TProject } from "@/project/types";
import { clipSpeed, shiftRetime } from "@/retime";
import { replaceClipMedia } from "@/timeline/replace-media";
import type { AudioElement, RetimeConfig, SpeedEasing, TextElement, VideoElement } from "@/timeline";
import { computeGroupResize } from "@/timeline/group-resize/compute-resize";
import { buildSeparatedAudioElement } from "@/timeline/audio-separation";
import { fixture, getHost, t, text, video } from "./compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

const FRAME = 4000; // 30 fps
const fps = { numerator: 30, denominator: 1 };
const ramp = (...points: [at: number, rate: number, easing?: SpeedEasing][]): RetimeConfig =>
	({ rate: 1, points: points.map(([at, rate, easing]) => ({ time: t(at), rate, ...(easing && { easing }) })) });
/** 1x, 4x, 0.3x and back, over 12 s of the file. */
const story = ramp([2, 1], [4, 4], [6, 4], [8, 0.3], [9, 0.3], [10, 1]);

afterEach(() => EditorCore.reset());

function setup(clips: VideoElement[], { captions = [], sound = [] }: { captions?: TextElement[]; sound?: AudioElement[] } = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const { tracks } = getHost(scenes);
	tracks.main.elements = clips;
	tracks.overlay = [{ id: "t-text", name: "Text", type: "text", hidden: false, elements: captions }];
	tracks.audio = [{ id: "t-voice", name: "Audio", type: "audio", muted: false, elements: sound }];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main", settings: { fps, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const now = () => editor.scenes.getActiveScene().tracks;
	const main = () => now().main.elements as VideoElement[];
	const clip = (id: string) => main().find((element) => element.id === id)!;
	const speedOf = (elementId: string, retime?: RetimeConfig) => editor.timeline.updateElementRetime({ trackId: "t-main", elementId, retime });
	return { editor, now, main, clip, speedOf };
}

/** The moment of the file a clip shows at a timeline time, in ticks. */
const shown = (clip: VideoElement | AudioElement, time: number) =>
	clip.trimStart + clipSpeed(clip as VideoElement).sourceAt(time - clip.startTime);
const played = (clip: VideoElement | AudioElement) => shown(clip, clip.startTime + clip.duration);
/** A 12 s file played along the story, as the editor stores it. */
function ramped(id = "clip") {
	const made = setup([{ ...video(id, 0, 12), sourceDuration: t(12) } as VideoElement]);
	made.editor.command.isRippleEnabled = true;
	made.speedOf(id, story);
	return made;
}

describe("a speed ramp on the timeline", () => {
	test("keeps the part of the file the clip plays, ends on a frame, and one Undo takes it off", () => {
		const { editor, clip, main } = setup([{ ...video("clip", 0, 12), sourceDuration: t(12) } as VideoElement, video("next", 12, 1)]);
		editor.command.isRippleEnabled = true;
		editor.timeline.updateElementRetime({ trackId: "t-main", elementId: "clip", retime: story });
		const made = clip("clip");
		expect(made.retime).toEqual(story);
		expect(made.duration % FRAME).toBe(0);
		expect(Math.abs(played(made) + made.trimEnd - t(12))).toBeLessThan(2);
		// Less than a frame of the file is left over, at the 1x it ends on.
		expect(made.trimEnd).toBeLessThan(FRAME);
		expect(clip("next").startTime).toBe(made.duration);
		editor.command.undo();
		expect(main().map(({ duration, retime }) => [duration, retime])).toEqual([[t(12), undefined], [t(1), undefined]]);
	});

	test("a ramp that makes the clip run into the next one is refused without Ripple", () => {
		const { clip, speedOf } = setup([video("clip", 0, 4), video("next", 4, 1)]);
		expect(speedOf("clip", ramp([1, 1], [2, 0.3]))).toBe("overlap");
		expect(clip("clip").retime).toBeUndefined();
	});

	test("splitting anywhere on it changes no frame", () => {
		const whole = ramped().clip("clip");
		for (let frame = 5; frame * FRAME < whole.duration; frame += 17) {
			const { editor, main } = ramped();
			editor.timeline.splitElements({ elements: [{ trackId: "t-main", elementId: "clip" }], splitTime: t(frame * FRAME / 120_000) });
			const [left, right] = main();
			expect([left.duration + right.duration, right.startTime, left.trimEnd, right.trimEnd]).toEqual([whole.duration, left.duration, expect.any(Number), whole.trimEnd]);
			expect(right.retime).toEqual(story);
			for (let time = 0; time < whole.duration; time += FRAME) {
				const part = time < right.startTime ? left : right;
				// Less than a thousandth of a frame of the file.
				expect(Math.abs(shown(part, time) - shown(whole, time))).toBeLessThan(4);
			}
		}
	});

	test("trimming either side moves no picture that is left", () => {
		const whole = ramped().clip("clip");
		for (const [side, by] of [["left", 2], ["right", -3]] as const) {
			const { updates: [{ patch }] } = computeGroupResize({
				members: [{
					elementId: "clip", trackId: "t-main", startTime: whole.startTime, duration: whole.duration, trimStart: whole.trimStart, trimEnd: whole.trimEnd,
					sourceDuration: whole.sourceDuration, retime: whole.retime, leftNeighborBound: null, rightNeighborBound: null,
				}],
				side, deltaTime: t(by), fps,
			});
			const cut = { ...whole, ...patch } as VideoElement;
			expect(cut.duration).toBe(t(whole.duration / 120_000 - Math.abs(by)));
			for (let time: number = cut.startTime; time < cut.startTime + cut.duration; time += FRAME * 5) {
				expect(Math.abs(shown(cut, time) - shown(whole, time))).toBeLessThan(4);
			}
			// What plays and what is cut off add up to the file, so dragging it back finds everything.
			expect(Math.abs(played(cut) + cut.trimEnd - t(12))).toBeLessThan(4);
		}
	});

	test("an edge dragged out stops at the end of the file, at the speed there", () => {
		const { updates: [{ patch }] } = computeGroupResize({
			members: [{
				elementId: "clip", trackId: "t-main", startTime: t(0), duration: t(1), trimStart: t(0), trimEnd: t(3), sourceDuration: t(4),
				retime: ramp([1, 1, "hold"], [2, 0.5]), leftNeighborBound: null, rightNeighborBound: null,
			}],
			side: "right", deltaTime: t(60), fps,
		});
		// 2 s at 1x, and the last 2 s of the file at half speed.
		expect(patch).toMatchObject({ duration: t(6), trimEnd: 0 });
	});

	test("keyframes stay on the pictures they were set on", () => {
		const keys = [1, 5, 8.5, 11].map((at, index) => ({ id: `k${index}`, time: t(at), value: index / 4, segmentToNext: "linear", tangentMode: "auto" }));
		const { clip, editor, speedOf } = setup([{ ...video("clip", 0, 12), animations: { opacity: { keys } } } as unknown as VideoElement]);
		editor.command.isRippleEnabled = true;
		speedOf("clip", story);
		const made = clip("clip");
		const times = (made.animations as unknown as { opacity: { keys: { time: number }[] } }).opacity.keys.map(({ time }) => shown(made, time) / 120_000);
		expect(times).toHaveLength(4);
		for (const [index, at] of [1, 5, 8.5, 11].entries()) expect(times[index]).toBeCloseTo(at, 3);
		speedOf("clip", undefined);
		const back = (clip("clip").animations as unknown as { opacity: { keys: { time: number }[] } }).opacity.keys;
		for (const [index, at] of [1, 5, 8.5, 11].entries()) expect(back[index].time / 120_000).toBeCloseTo(at, 3);
	});

	test("the sound taken off a clip follows its ramp and ends with it", () => {
		const clip = { ...video("clip", 0, 12), sourceDuration: t(12), isSourceAudioEnabled: false } as VideoElement;
		const sound = { ...buildSeparatedAudioElement({ sourceElement: clip }), id: "sound" } as AudioElement;
		const made = setup([clip], { sound: [sound] });
		made.editor.command.isRippleEnabled = true;
		made.speedOf("clip", story);
		const [picture] = made.main();
		const [heard] = made.now().audio[0].elements as AudioElement[];
		expect([heard.startTime, heard.duration, heard.retime?.points]).toEqual([picture.startTime, picture.duration, story.points]);
		for (let time = 0; time < picture.duration; time += FRAME) expect(shown(heard, time)).toBe(shown(picture, time));
	});

	test("a caption stays on the words it captions", () => {
		const words = [{ text: "satu", start: 0, end: 1 }, { text: "dua", start: 1, end: 2 }];
		const caption = { ...text("C", 7, 2), params: { content: "satu dua" }, caption: { words, approximate: false }, captionOf: "clip" } as unknown as TextElement;
		const made = setup([{ ...video("clip", 0, 12), sourceDuration: t(12) } as VideoElement], { captions: [caption] });
		made.editor.command.isRippleEnabled = true;
		made.speedOf("clip", story);
		const [clip] = made.main();
		const [moved] = made.now().overlay[0].elements as TextElement[];
		expect(shown(clip, moved.startTime) / 120_000).toBeCloseTo(7, 2);
		expect(shown(clip, moved.startTime + moved.duration) / 120_000).toBeCloseTo(9, 2);
		expect(shown(clip, moved.startTime + t(moved.caption!.words[1].start)) / 120_000).toBeCloseTo(8, 2);
	});

	test("a shorter file in its place moves the ramp with the trim, so the clip plays as before", () => {
		const clip = { ...video("clip", 0, 3), trimStart: t(6), sourceDuration: t(20), trimEnd: t(0), retime: ramp([7, 1], [8, 2]) } as VideoElement;
		clip.trimEnd = t(20 - played(clip) / 120_000);
		const span = played(clip) - clip.trimStart;
		const { element, fit } = replaceClipMedia(clip, { id: "new", type: "video", duration: 7 }, { fps });
		expect(fit).toBe("moved-trim");
		expect(element.trimStart).toBe(t(7) - Math.round(span) as never);
		expect(element.retime).toEqual(shiftRetime(clip.retime!, element.trimStart - clip.trimStart));
		for (let time = 0; time < clip.duration; time += FRAME) {
			expect(shown(element, time) - element.trimStart).toBeCloseTo(shown(clip, time) - clip.trimStart, 3);
		}
	});
});
