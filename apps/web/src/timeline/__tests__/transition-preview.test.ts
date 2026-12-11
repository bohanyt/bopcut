import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { EditorCore } from "@/core";
import { PlaybackManager } from "@/core/managers/playback-manager";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { EDITOR_STYLES, playsTransitionOnPick } from "@/editor/editor-style";
import { isPreviewPlaying, playSpanOnce, transitionPreviewSpan } from "@/timeline/play-span";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { applyClipTransition } = await import("@/timeline/components/transition-menu");
const { setClipTransition } = await import("@/agent/clip-transition");
const { createTranslator } = await import("@/i18n/translate");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const S = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

// The editor's own playback, on a clock and screen frames the test moves.
let clock = 0;
const frames: Array<() => void> = [];
const originals = ["requestAnimationFrame", "cancelAnimationFrame"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeAll(() => {
	Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, writable: true, value: (run: () => void) => frames.push(run) });
	Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, writable: true, value: () => { frames.length = 0; } });
});
afterAll(() => {
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});
const players: PlaybackManager[] = [];
afterEach(() => {
	// A preview left playing ends, with its timer.
	for (const playback of players.splice(0)) playback.pause();
	frames.length = 0;
	clock = 0;
});

function player(totalSeconds = 100) {
	const store = { subscribe: () => () => {} };
	const editor = {
		timeline: { ...store, getTotalDuration: () => T(totalSeconds) },
		scenes: store,
		project: { ...store, getActiveOrNull: () => null },
	} as unknown as EditorCore;
	const playback = new PlaybackManager(editor);
	playback.setPlaybackClock(() => clock);
	players.push(playback);
	return playback;
}
/** The wall clock reaches `seconds` and the next screen frame runs. */
function frame(seconds: number) {
	clock = seconds;
	for (const run of frames.splice(0)) run();
}
const at = (playback: PlaybackManager) => S(playback.getCurrentTime());

describe("a transition plays once it is picked", () => {
	test("in bopcut, CapCut and Filmora; Premiere Pro and After Effects leave it to the person", () => {
		expect(EDITOR_STYLES.filter(playsTransitionOnPick)).toEqual(["bopcut", "filmora", "capcut"]);
	});

	test("from before its cut to after it, then the playhead goes back where it was", () => {
		const playback = player();
		playback.seek({ time: T(40) });
		playSpanOnce(playback, { from: T(10), to: T(12) });
		expect([at(playback), playback.getIsPlaying()]).toEqual([10, true]);
		frame(1);
		expect([at(playback), playback.getIsPlaying()]).toEqual([11, true]);
		frame(2.1);
		expect([at(playback), playback.getIsPlaying(), isPreviewPlaying(playback)]).toEqual([40, false, false]);
	});

	test("a pause, a seek or a backwards shuttle by the person ends it where it is", () => {
		for (const act of ["pause", "seek", "shuttle back"] as const) {
			clock = 0;
			const playback = player();
			playback.seek({ time: T(40) });
			playSpanOnce(playback, { from: T(10), to: T(12) });
			frame(1);
			if (act === "pause") playback.pause();
			else if (act === "seek") playback.seek({ time: T(30) });
			else playback.setRate(-1);
			frame(1.5);
			const expected = { pause: [11, false], seek: [30.5, true], "shuttle back": [10.5, true] }[act];
			expect(`${act}: ${at(playback)} ${playback.getIsPlaying()} ${isPreviewPlaying(playback)}`).toBe(`${act}: ${expected[0]} ${expected[1]} false`);
			playback.pause();
		}
	});

	test("the timeline's end ends it, back where it was", async () => {
		const playback = player(11.5);
		playback.seek({ time: T(5) });
		playSpanOnce(playback, { from: T(10), to: T(12) });
		frame(1.6);
		await Promise.resolve();
		expect([at(playback), playback.getIsPlaying(), isPreviewPlaying(playback)]).toEqual([5, false, false]);
	});

	test("plays forwards after a backwards shuttle that could not start (J at the start)", () => {
		const playback = player();
		playback.setRate(-1);
		playSpanOnce(playback, { from: T(10), to: T(12) });
		frame(1);
		expect(at(playback)).toBe(11);
		frame(2.1);
		expect([at(playback), playback.getIsPlaying()]).toEqual([0, false]);
	});

	test("in a hidden tab (no screen frames) it still ends on time", async () => {
		const playback = player();
		playback.seek({ time: T(40) });
		playSpanOnce(playback, { from: T(10), to: T(10.2) });
		clock = 0.3;
		await new Promise((resolve) => setTimeout(resolve, 450));
		expect([at(playback), playback.getIsPlaying()]).toEqual([40, false]);
	});

	test("a new pick while one plays replaces it, and goes back where the first one found the playhead", () => {
		const playback = player();
		playback.seek({ time: T(40) });
		playSpanOnce(playback, { from: T(10), to: T(12) });
		frame(1);
		playSpanOnce(playback, { from: T(20), to: T(22) });
		expect(at(playback)).toBe(20);
		frame(3.1);
		expect([at(playback), playback.getIsPlaying()]).toEqual([40, false]);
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
			const span = transitionPreviewSpan({ tracks: result.tracks, elementId: "B" });
			return span && [S(span.from), S(span.to)];
		};
		expect(spanOf([video("A", 0, 2), video("B", 2, 2)], "crossfade")).toEqual([1.5, 3]);
		// A flash sits on whole frames around the cut: 1.733 s to 2.233 s at 30 fps.
		expect(spanOf([video("A", 0, 2), video("B", 2, 2)], "flash")).toEqual([1.233, 2.733]);
		expect(spanOf([video("B", 0.2, 2)], "flash")).toEqual([0, 0.933]);
		expect(transitionPreviewSpan({ tracks: scenes([video("B", 0, 2)])[0].tracks, elementId: "B" })).toBeNull();
	});

	test("a pick from the menu plays it when asked, not over the person's own playback, again over its own preview", async () => {
		const video = (id: string, start: number) =>
			({ id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(2), trimStart: T(0), trimEnd: T(8), sourceDuration: T(10), params: {} }) as unknown as TimelineElement;
		const setup = () => {
			let tracks = { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0), video("B", 2)] }, overlay: [], audio: [] } as unknown as SceneTracks;
			const scene = () => ({ id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0), tracks }) as TScene;
			const playback = player();
			playback.seek({ time: T(3.5) });
			const editor = {
				project: { getActiveOrNull: () => ({ settings: { fps: { numerator: 30, denominator: 1 } } }), getCanvasSize: () => ({ width: 1080, height: 1920 }) },
				scenes: { getActiveSceneOrNull: scene, getScenes: () => [scene()] },
				command: { execute: ({ command }: { command: unknown }) => { tracks = (command as { after: SceneTracks }).after; } },
				playback,
			};
			const pick = (type: "crossfade" | "whip", preview = true) =>
				applyClipTransition({ editor: editor as never, t: createTranslator("en"), elementId: "B", trackId: "t-main", type, duration: 0.5, easing: "linear", preview });
			return { playback, pick };
		};
		const off = setup();
		await off.pick("crossfade", false);
		expect([at(off.playback), off.playback.getIsPlaying()]).toEqual([3.5, false]);

		const own = setup();
		own.playback.play();
		await own.pick("crossfade");
		expect(isPreviewPlaying(own.playback)).toBe(false);

		const on = setup();
		await on.pick("crossfade");
		expect([at(on.playback), on.playback.getIsPlaying()]).toEqual([1.5, true]);
		frame(0.5);
		await on.pick("whip");
		expect(at(on.playback)).toBe(1.5);
		frame(2.1);
		expect([at(on.playback), on.playback.getIsPlaying()]).toEqual([3.5, false]);
	});
});
