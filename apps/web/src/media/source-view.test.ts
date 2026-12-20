import { afterEach, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import type { ClipMediaAsset } from "@/media/types";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import {
	addSourcePart,
	opensLarge,
	opensSourceFirst,
	partElement,
	registerSourceControls,
	sourcePart,
	sourceViewTakes,
	useSourceView,
} from "./source-view";

const ticks = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
afterEach(() => {
	useSourceView.getState().close();
	registerSourceControls(null);
});

test("a recording of five minutes or more opens first; a part is In to Out, the whole without marks (#1726)", () => {
	expect(opensSourceFirst({ type: "video", duration: 300 })).toBe(true);
	expect(opensSourceFirst({ type: "audio", duration: 7200 })).toBe(true);
	expect(opensSourceFirst({ type: "video", duration: 299 })).toBe(false);
	expect(opensSourceFirst({ type: "image", duration: 600 })).toBe(false);
	expect(opensSourceFirst({ type: "video" })).toBe(false);
	expect(sourcePart({ duration: 600, marks: { in: null, out: null } })).toEqual({ from: 0, to: 600 });
	expect(sourcePart({ duration: 600, marks: { in: 120, out: null } })).toEqual({ from: 120, to: 600 });
	expect(sourcePart({ duration: 600, marks: { in: null, out: 30 } })).toEqual({ from: 0, to: 30 });
	expect(sourcePart({ duration: 600, marks: { in: -5, out: 900 } })).toEqual({ from: 0, to: 600 });
});

test("In and Out: a mark past the other one clears it; opening another recording starts unmarked", () => {
	const { open, mark } = useSourceView.getState();
	open("a");
	mark("in", 10);
	mark("out", 20);
	expect(useSourceView.getState().marks).toEqual({ in: 10, out: 20 });
	mark("in", 25);
	expect(useSourceView.getState().marks).toEqual({ in: 25, out: null });
	mark("out", 5);
	expect(useSourceView.getState().marks).toEqual({ in: null, out: 5 });
	open("a");
	expect(useSourceView.getState().marks).toEqual({ in: null, out: 5 });
	open("b");
	expect(useSourceView.getState()).toMatchObject({ mediaId: "b", marks: { in: null, out: null } });
});

test("the part's clip is trimmed to it, at the playhead, placed as the + places a file", () => {
	const asset = { id: "talk", type: "video", name: "Talk", duration: 600 } as ClipMediaAsset;
	const clip = partElement({ asset, duration: 600, part: { from: 120, to: 150 }, startTime: ticks(4) as MediaTime });
	expect(clip).toMatchObject({ type: "video", mediaId: "talk", startTime: ticks(4), trimStart: ticks(120), duration: ticks(30), trimEnd: ticks(450), sourceDuration: ticks(600) });

	const inserted: unknown[] = [];
	const editor = {
		timeline: { insertElement: (args: unknown) => inserted.push(args) },
		playback: { getCurrentTime: () => ticks(2) },
	} as unknown as EditorCore;
	useSourceView.getState().open("talk");
	useSourceView.getState().mark("in", 600);
	expect(addSourcePart(editor, asset, 600)).toBeNull();
	expect(inserted).toEqual([]);
	useSourceView.getState().mark("in", 60);
	useSourceView.getState().mark("out", 90);
	expect(addSourcePart(editor, asset, 600)).toEqual({ from: 60, to: 90 });
	expect(inserted).toEqual([{ element: expect.objectContaining({ trimStart: ticks(60), duration: ticks(30), startTime: ticks(2) }), placement: { mode: "auto" } }]);
});

function fakeControls(start: number) {
	const state = { at: start, toggled: 0, playing: false };
	registerSourceControls({
		toggle: () => { state.toggled++; },
		play: () => { state.playing = true; },
		pause: () => { state.playing = false; },
		time: () => state.at,
		seek: (seconds) => { state.at = seconds; },
		step: (seconds) => { state.at += seconds; },
		frame: () => 0.5,
	});
	return state;
}

test("the timeline's keys work on an open source view, and are the timeline's again once it closes", () => {
	const state = fakeControls(42);
	expect(sourceViewTakes("toggle-play")).toBe(false);
	useSourceView.getState().open("talk");
	expect(sourceViewTakes("toggle-play")).toBe(true);
	expect(sourceViewTakes("mark-in")).toBe(true);
	sourceViewTakes("seek-forward", 5);
	sourceViewTakes("frame-step-backward");
	expect(sourceViewTakes("mark-out")).toBe(true);
	expect([state.toggled, useSourceView.getState().marks]).toEqual([1, { in: 42, out: 46.5 }]);
	useSourceView.getState().close();
	expect(sourceViewTakes("mark-in")).toBe(false);
});

test("J, K, L, the jumps, Stop and Esc work on the source view too: L plays forward only", () => {
	const state = fakeControls(100);
	useSourceView.getState().open("talk");
	sourceViewTakes("shuttle-forward");
	expect(state.playing).toBe(true);
	sourceViewTakes("shuttle-backward");
	expect(state.playing).toBe(false);
	sourceViewTakes("shuttle-forward");
	sourceViewTakes("shuttle-stop");
	expect(state.playing).toBe(false);
	sourceViewTakes("jump-forward", 5);
	sourceViewTakes("jump-backward", 2);
	expect(state.at).toBe(103);
	sourceViewTakes("shuttle-forward");
	sourceViewTakes("stop-playback");
	expect([state.playing, state.at]).toEqual([false, 0]);
	expect(sourceViewTakes("close")).toBe(true);
	expect(useSourceView.getState().mediaId).toBeNull();
	expect(sourceViewTakes("close")).toBe(false);
});

test("recordings and 3D models open large; a view can give a key another meaning, else Home goes to the start (#1892)", () => {
	const named = (type: ClipMediaAsset["type"], name: string) => ({ type, file: { name } }) as ClipMediaAsset;
	expect([named("video", "a.mp4"), named("audio", "a.mp3"), named("image", "a.glb")].map(opensLarge)).toEqual([true, true, true]);
	expect(opensLarge(named("image", "a.png"))).toBe(false);

	const calls: unknown[] = [];
	const controls = {
		toggle: () => calls.push("toggle"), play: () => {}, pause: () => {}, time: () => 3,
		seek: (seconds: number) => calls.push(["seek", seconds]), step: (seconds: number) => calls.push(["step", seconds]), frame: () => 0.5,
	};
	useSourceView.getState().open("robot");
	registerSourceControls(controls);
	expect(sourceViewTakes("goto-start")).toBe(true);
	registerSourceControls({ ...controls, takes: (action) => action === "goto-start" || action === "frame-step-forward" });
	expect([sourceViewTakes("goto-start"), sourceViewTakes("frame-step-forward"), sourceViewTakes("frame-step-backward")]).toEqual([true, true, true]);
	expect(calls).toEqual([["seek", 0], ["step", -0.5]]);
});
