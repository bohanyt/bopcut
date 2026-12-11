import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { EDITOR_STYLES, playsTransitionOnPick } from "@/editor/editor-style";
import { playSpanOnce } from "@/timeline/play-span";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { applyClipTransition, previewSpanOf } = await import("@/timeline/components/transition-menu");
const { setClipTransition } = await import("@/agent/clip-transition");
const { createTranslator } = await import("@/i18n/translate");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const S = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

/** Playback as the editor's: a seek or pause by anyone interrupts; `tick` moves the clock while playing. */
function fakePlayback(total = 100) {
	let time = 0;
	let playing = false;
	const update = new Set<(time: MediaTime) => void>();
	const interrupt = new Set<() => void>();
	const state = new Set<() => void>();
	const playback = {
		getCurrentTime: () => T(time),
		getIsPlaying: () => playing,
		seek: ({ time: to }: { time: MediaTime }) => {
			interrupt.forEach((fn) => fn());
			time = Math.min(S(to), total);
		},
		play: () => {
			if (playing || time >= total) return;
			playing = true;
			state.forEach((fn) => fn());
		},
		pause: () => {
			interrupt.forEach((fn) => fn());
			playing = false;
			state.forEach((fn) => fn());
		},
		onUpdate: (fn: (time: MediaTime) => void) => { update.add(fn); return () => { update.delete(fn); }; },
		onPlaybackInterrupt: (fn: () => void) => { interrupt.add(fn); return () => { interrupt.delete(fn); }; },
		subscribeState: (fn: () => void) => { state.add(fn); return () => { state.delete(fn); }; },
	};
	return {
		playback,
		at: () => time,
		playing: () => playing,
		listening: () => update.size + interrupt.size + state.size,
		tick(to: number) {
			if (!playing) return;
			time = Math.min(to, total);
			if (to >= total) {
				playing = false;
				state.forEach((fn) => fn());
				return;
			}
			update.forEach((fn) => fn(T(time)));
		},
		moveTo(to: number) { time = to; },
	};
}

describe("a transition plays once it is picked", () => {
	test("in bopcut, CapCut and Filmora; Premiere Pro and After Effects leave it to the person", () => {
		expect(EDITOR_STYLES.filter(playsTransitionOnPick)).toEqual(["bopcut", "filmora", "capcut"]);
	});

	test("from before its cut to after it, then the playhead goes back where it was", () => {
		const fake = fakePlayback();
		fake.moveTo(40);
		playSpanOnce(fake.playback, { from: T(10), to: T(12) });
		expect([fake.at(), fake.playing()]).toEqual([10, true]);
		fake.tick(11);
		expect(fake.playing()).toBe(true);
		fake.tick(12);
		expect([fake.at(), fake.playing(), fake.listening()]).toEqual([40, false, 0]);
	});

	test("a pause or a seek by the person ends it where it is", () => {
		for (const act of ["pause", "seek"] as const) {
			const fake = fakePlayback();
			fake.moveTo(40);
			playSpanOnce(fake.playback, { from: T(10), to: T(12) });
			fake.tick(11);
			if (act === "pause") fake.playback.pause();
			else fake.playback.seek({ time: T(30) });
			expect(`${act}: ${fake.at()} ${fake.listening()}`).toBe(`${act}: ${act === "pause" ? 11 : 30} 0`);
		}
	});

	test("the timeline's end ends it too, back where it was; a new pick ends the one playing", () => {
		const short = fakePlayback(11.5);
		short.moveTo(5);
		playSpanOnce(short.playback, { from: T(10), to: T(12) });
		short.tick(11.5);
		expect([short.at(), short.playing(), short.listening()]).toEqual([5, false, 0]);

		const fake = fakePlayback();
		playSpanOnce(fake.playback, { from: T(10), to: T(12) });
		const once = fake.listening();
		playSpanOnce(fake.playback, { from: T(20), to: T(22) });
		expect(fake.listening()).toBe(once);
		fake.tick(22);
		// The second one went back where it found the playhead: at the first one's start.
		expect([fake.at(), fake.listening()]).toEqual([10, 0]);
	});

	test("plays the transition's parts with half a second on each side, not before the start", () => {
		const video = (id: string, start: number, duration: number) =>
			({ id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: {} }) as unknown as TimelineElement;
		const scenes = (main: TimelineElement[]): TScene[] => [{
			id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main }, overlay: [], audio: [] } as unknown as SceneTracks,
		} as TScene];
		const spanOf = (main: TimelineElement[], type: "flash" | "crossfade") => {
			const result = setClipTransition({ scenes: scenes(main), sceneId: "main", elementId: "B", type, duration: 0.5, easing: "linear", canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 } });
			if ("error" in result) throw new Error(result.error);
			const span = previewSpanOf({ tracks: result.tracks, elementId: "B" });
			return span && [S(span.from), S(span.to)];
		};
		expect(spanOf([video("A", 0, 2), video("B", 2, 2)], "crossfade")).toEqual([1.5, 3]);
		// A flash sits on whole frames around the cut: 1.733 s to 2.233 s at 30 fps.
		expect(spanOf([video("A", 0, 2), video("B", 2, 2)], "flash")).toEqual([1.233, 2.733]);
		expect(spanOf([video("B", 0.2, 2)], "flash")).toEqual([0, 0.933]);
		expect(previewSpanOf({ tracks: scenes([video("B", 0, 2)])[0].tracks, elementId: "B" })).toBeNull();
	});

	test("a pick from the menu plays it when asked, unless playback is running", async () => {
		const video = (id: string, start: number) =>
			({ id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(2), trimStart: T(0), trimEnd: T(8), sourceDuration: T(10), params: {} }) as unknown as TimelineElement;
		const run = async ({ preview, playing }: { preview: boolean; playing: boolean }) => {
			let tracks = { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0), video("B", 2)] }, overlay: [], audio: [] } as unknown as SceneTracks;
			const scene = () => ({ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks }) as TScene;
			const fake = fakePlayback();
			fake.moveTo(30);
			if (playing) fake.playback.play();
			const editor = {
				project: { getActiveOrNull: () => ({ settings: { fps: { numerator: 30, denominator: 1 } } }), getCanvasSize: () => ({ width: 1080, height: 1920 }) },
				scenes: { getActiveSceneOrNull: scene, getScenes: () => [scene()] },
				command: { execute: ({ command }: { command: { after?: SceneTracks } }) => { tracks = (command as unknown as { after: SceneTracks }).after ?? tracks; } },
				playback: fake.playback,
			};
			await applyClipTransition({ editor: editor as never, t: createTranslator("en"), elementId: "B", trackId: "t-main", type: "crossfade", duration: 0.5, easing: "linear", preview });
			return [fake.at(), fake.playing()];
		};
		expect(await run({ preview: true, playing: false })).toEqual([1.5, true]);
		expect(await run({ preview: false, playing: false })).toEqual([30, false]);
		expect(await run({ preview: true, playing: true })).toEqual([30, true]);
	});
});
