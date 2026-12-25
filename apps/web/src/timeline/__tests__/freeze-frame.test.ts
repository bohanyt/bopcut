import { describe, expect, mock, test } from "bun:test";
import type { ImageElement, SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { freezeFrameTracks, stillFileName } = await import("@/timeline/freeze-frame");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

const video = (id: string, start: number, duration: number, extra: Partial<VideoElement> = {}) => ({
	id, type: "video", mediaId: `m-${id}`, name: id, startTime: T(start), duration: T(duration), trimStart: T(1), trimEnd: T(0),
	sourceDuration: T(duration + 1), params: { "transform.scaleX": 1, "transform.scaleY": 1, opacity: 1, volume: 0.8, fadeIn: 0.5 }, ...extra,
}) as VideoElement;
const text = (id: string, start: number, duration: number) =>
	({ id, type: "text", name: id, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(0), params: {} }) as unknown as TimelineElement;
const tracks = (main: TimelineElement[], overlay: TimelineElement[] = []): SceneTracks => ({
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main },
	overlay: [{ id: "t-text", name: "Labels", type: "text", hidden: false, elements: overlay }],
	audio: [],
}) as unknown as SceneTracks;
let n = 0;
const newId = () => `new-${++n}`;
const timing = (elements: TimelineElement[]) => elements.map((e) => [e.id, e.type, s(e.startTime), s(e.duration), s(e.trimStart)]);

describe("freeze frame", () => {
	test("splits the clip, holds a still of the frame, and plays the rest after it", () => {
		n = 0;
		const before = tracks([video("A", 0, 4), video("B", 4, 2)], [text("label", 3, 1)]);
		const result = freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "A", at: T(1.5), duration: T(2), mediaId: "still-media", newId })!;
		expect(timing(result.tracks.main.elements)).toEqual([
			["A", "video", 0, 1.5, 1],
			["new-2", "image", 1.5, 2, 0],
			["new-1", "video", 3.5, 2.5, 2.5],
			["B", "video", 6, 2, 1],
		]);
		expect(result.stillId).toBe("new-2");
		expect((result.tracks.main.elements[1] as ImageElement).mediaId).toBe("still-media");
		// Without ripple editing, other tracks stay.
		expect(timing(result.tracks.overlay[0].elements)).toEqual([["label", "text", 3, 1, 0]]);
	});

	test("a transition goes with the clip it leads into when the freeze moves that clip", () => {
		const flash = { ...text("flash", 3.75, 0.5), type: "graphic", transitionOf: "B" } as unknown as TimelineElement;
		const before = tracks([video("A", 0, 4), video("B", 4, 2)], [flash]);
		const result = freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "A", at: T(1.5), duration: T(2), mediaId: "still-media", newId })!;
		// B moved 2 s later on its track; its flash moves with it, on another track and without ripple editing.
		expect(timing(result.tracks.main.elements).at(-1)).toEqual(["B", "video", 6, 2, 1]);
		expect(timing(result.tracks.overlay[0].elements)).toEqual([["flash", "graphic", 5.75, 0.5, 0]]);
		// With ripple editing the flash starts after the freeze and moves once, not twice.
		const rippled = freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "A", at: T(1.5), duration: T(2), mediaId: "still-media", newId, ripple: true })!;
		expect(timing(rippled.tracks.overlay[0].elements)).toEqual([["flash", "graphic", 5.75, 0.5, 0]]);
	});

	test("the clip's captions stay on their words and what is attached to it on both parts, with and without ripple editing", () => {
		const caption = (id: string, start: number, of: string) => ({
			...text(id, start, 2), captionOf: of, params: { content: "one two" },
			caption: { words: [{ text: "one", start: 0.2, end: 0.8 }, { text: "two", start: 1.2, end: 1.8 }], approximate: false },
		}) as unknown as TimelineElement;
		const rest = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotate: 0, z: 0, rotateX: 0, rotateY: 0 };
		const sticker = { ...text("sticker", 0, 1), attachedTo: { to: ["A"], rest } } as unknown as TimelineElement;
		const before = tracks([video("A", 0, 8), video("B", 8, 4)], [sticker, caption("over", 1, "A"), caption("late", 5, "A"), caption("b", 9, "B")]);
		for (const ripple of [false, true]) {
			n = 0;
			const result = freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "A", at: T(2), duration: T(2), mediaId: "m", newId, ripple })!;
			const [holding, ...captions] = result.tracks.overlay[0].elements;
			expect(captions.map((each) => [each.params.content, s(each.startTime), (each as { captionOf?: string }).captionOf])).toEqual([
				["one", 1, "A"], ["two", 4.2, "new-1"], ["one two", 7, "new-1"], ["one two", 11, "B"],
			]);
			expect(holding.attachedTo?.to).toEqual(["A", "new-1"]);
		}
	});

	test("with ripple editing, what starts after the freeze moves on every track", () => {
		const before = tracks([video("A", 0, 4)], [text("early", 0, 1), text("late", 3, 1)]);
		const result = freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "A", at: T(1.5), duration: T(2), mediaId: "m", newId, ripple: true })!;
		expect(timing(result.tracks.overlay[0].elements)).toEqual([["early", "text", 0, 1, 0], ["late", "text", 5, 1, 0]]);
	});

	test("at the clip's first frame the still goes before the whole clip", () => {
		n = 0;
		const result = freezeFrameTracks({ tracks: tracks([video("A", 2, 4)]), trackId: "t-main", elementId: "A", at: T(2), duration: T(1), mediaId: "m", newId })!;
		expect(timing(result.tracks.main.elements)).toEqual([["new-1", "image", 2, 1, 0], ["A", "video", 3, 4, 1]]);
	});

	test("outside the clip, or with no length, nothing changes", () => {
		const before = tracks([video("A", 0, 4)]);
		for (const at of [T(4), T(5)]) expect(freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "A", at, duration: T(2), mediaId: "m", newId })).toBeNull();
		expect(freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "A", at: T(1), duration: T(0), mediaId: "m", newId })).toBeNull();
		expect(freezeFrameTracks({ tracks: before, trackId: "t-main", elementId: "missing", at: T(1), duration: T(2), mediaId: "m", newId })).toBeNull();
	});

	test("a locked clip, or one on a locked track, is not frozen", () => {
		const locked = tracks([video("A", 0, 4, { locked: true })]);
		expect(freezeFrameTracks({ tracks: locked, trackId: "t-main", elementId: "A", at: T(1), duration: T(2), mediaId: "m", newId })).toBeNull();
		const onLockedTrack = tracks([video("A", 0, 4)]);
		onLockedTrack.main = { ...onLockedTrack.main, locked: true };
		expect(freezeFrameTracks({ tracks: onLockedTrack, trackId: "t-main", elementId: "A", at: T(1), duration: T(2), mediaId: "m", newId })).toBeNull();
	});

	test("the still looks like the frame: keyframed values fixed at that moment, no sound, no in or out animation", () => {
		const zoom = {
			"transform.scaleX": { keys: [
				{ id: "k1", time: T(0), value: 1, segmentToNext: "linear", tangentMode: "flat" },
				{ id: "k2", time: T(4), value: 2, segmentToNext: "linear", tangentMode: "flat" },
			] },
		};
		const clip = video("A", 0, 4, {
			animations: zoom as never,
			params: { "transform.scaleX": 1, "transform.scaleY": 1, opacity: 0.9, volume: 0.8, fadeIn: 0.5, fadeOut: 0.5, eqMid2Db: 3, compOn: true, compRatio: 6, audioEffect: "echo", pitch: 3, "animation.in": "pop", "animation.out": "fade" },
			effects: [{ id: "e1", type: "blur", params: { amount: 3 } }] as never,
			masks: [{ id: "mask", type: "rectangle", params: {} }] as never,
		});
		const result = freezeFrameTracks({ tracks: tracks([clip]), trackId: "t-main", elementId: "A", at: T(2), duration: T(2), mediaId: "m", newId })!;
		const still = result.tracks.main.elements.find((e) => e.type === "image") as ImageElement;
		expect(still.params["transform.scaleX"]).toBeCloseTo(1.5, 5);
		expect(still.params.opacity).toBe(0.9);
		for (const key of ["volume", "fadeIn", "fadeOut", "eqMid2Db", "compOn", "compRatio", "audioEffect", "pitch"]) expect(still.params).not.toHaveProperty(key);
		expect(still.params["animation.in"] ?? "none").toBe("none");
		expect(still.params["animation.out"] ?? "none").toBe("none");
		expect(still.animations).toBeUndefined();
		expect(still.effects).toEqual(clip.effects);
		expect(still.effects).not.toBe(clip.effects);
		expect(still.masks).toEqual(clip.masks);
	});

	test("a mask and an effect with keyframes stay as they are at that moment", () => {
		const ramp = (from: number, to: number) => ({ keys: [
			{ id: "k1", time: T(0), value: from, segmentToNext: "linear", tangentMode: "flat" },
			{ id: "k2", time: T(4), value: to, segmentToNext: "linear", tangentMode: "flat" },
		] });
		const clip = video("A", 0, 4, {
			animations: { "masks.mask.params.centerX": ramp(-1, 1), "effects.e1.params.intensity": ramp(0, 80) } as never,
			effects: [{ id: "e1", type: "blur", enabled: true, params: { intensity: 5 } }] as never,
			masks: [{ id: "mask", type: "rectangle", params: { centerX: 0.4, centerY: 0.2 } }] as never,
		});
		const result = freezeFrameTracks({ tracks: tracks([clip]), trackId: "t-main", elementId: "A", at: T(3), duration: T(2), mediaId: "m", newId })!;
		const still = result.tracks.main.elements.find((e) => e.type === "image") as ImageElement;
		expect(still.masks?.[0].params).toEqual({ centerX: 0.5, centerY: 0.2 } as never);
		expect(still.effects?.[0].params).toEqual({ intensity: 60 });
		expect(still.animations).toBeUndefined();
		// The clip itself keeps its settings under the keyframes.
		expect(clip.masks?.[0].params).toMatchObject({ centerX: 0.4 });
	});

	test("the still is named after the clip, without the parts splits add", () => {
		expect(stillFileName("A02 · gta6-066 (left) (left) (right)", 0.314)).toBe("A02 · gta6-066 freeze 0.31s.png");
		expect(stillFileName("intro.mp4", 12)).toBe("intro.mp4 freeze 12.00s.png");
		const result = freezeFrameTracks({ tracks: tracks([video("A", 0, 4, { name: "shot (left) (left)" })]), trackId: "t-main", elementId: "A", at: T(1), duration: T(1), mediaId: "m", newId })!;
		expect(result.tracks.main.elements.find((e) => e.type === "image")?.name).toBe("shot (freeze)");
	});

	test("the toolbar's Split menu and an action without a default key run it", async () => {
		const toolbar = await Bun.file(new URL("../components/timeline-toolbar.tsx", import.meta.url)).text();
		expect(toolbar).toContain('"freeze-frame": { icon: SnowIcon, labelKey: "timeline.freezeFrame", needsSelection: false }');
		expect(toolbar).toContain("onSelect={() => invokeAction(action)}");
		const actions = await Bun.file(new URL("../../actions/use-editor-actions.ts", import.meta.url)).text();
		expect(actions).toContain('"freeze-frame",');
		expect(actions).toContain("freezeFrameAtPlayhead(editor)");
		expect(actions).toContain('else if (outcome === "locked") toastLockedClips(1);');
		const { ACTIONS } = await import("@/actions/definitions");
		expect(ACTIONS["freeze-frame"].category).toBe("editing");
	});
});
