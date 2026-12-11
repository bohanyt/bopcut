import { expect, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { cutMarkedRange } from "./marked-range";
import { marksOf, useRangeMarksStore } from "./range-marks-store";
import { v17ToV18 } from "@/actions/keybindings/migrations/v17-to-v18";

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const fps = { numerator: 30, denominator: 1 };
const el = (id: string, type: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, type, name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10), sourceDuration: T(duration + 10), params: {}, ...extra }) as unknown as TimelineElement;
const scene = (overrides: Partial<TScene> = {}, locked = false): TScene => ({
	id: "main", name: "Main", isMain: true, createdAt: new Date(0), updatedAt: new Date(0),
	bookmarks: [{ time: T(1) }, { time: T(4) }, { time: T(7) }],
	tracks: {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [el("A", "video", 0, 2), el("B", "video", 2, 4), el("C", "video", 6, 2)] },
		overlay: [{ id: "t-text", name: "Captions", type: "text", hidden: false, locked, elements: [el("T", "text", 3, 1)] }],
		audio: [{ id: "t-audio", name: "Voice", type: "audio", muted: false, elements: [el("V", "audio", 0, 8)] }],
	} as unknown as SceneTracks,
	...overrides,
}) as TScene;
let n = 0;
const newId = () => `new-${++n}`;
const spans = (elements: TimelineElement[]) => elements.map((e) => [e.id, s(e.startTime), s(e.duration)]);

test("the marked range leaves every track, everything after it moves up, and notes follow", () => {
	n = 0;
	const result = cutMarkedRange({ scene: scene(), inTime: T(3), outTime: T(5), fps, newId });
	if ("error" in result) throw new Error(result.error);
	expect([s(result.start), s(result.end), result.removed, result.trimmed]).toEqual([3, 5, 1, 2]);
	expect(spans(result.scene.tracks.main.elements)).toEqual([["A", 0, 2], ["B", 2, 1], ["new-1", 3, 1], ["C", 4, 2]]);
	expect(spans(result.scene.tracks.overlay[0].elements)).toEqual([]);
	expect(spans(result.scene.tracks.audio[0].elements)).toEqual([["V", 0, 3], ["new-2", 3, 3]]);
	expect(result.scene.bookmarks.map((note) => s(note.time))).toEqual([1, 3, 5]);
});

test("a piece's new agentId is none used in another scene, and the pieces keep the clip's name (#1160)", () => {
	n = 0;
	const base = scene();
	const agentMade = { ...base, tracks: { ...base.tracks, main: { ...base.tracks.main, elements: base.tracks.main.elements.map((e) => ({ ...e, agentId: e.id })) } } } as TScene;
	// B~after was grouped into a compound clip after an earlier cut.
	const result = cutMarkedRange({ scene: agentMade, inTime: T(3), outTime: T(5), fps, newId, takenAgentIds: ["B~after"] });
	if ("error" in result) throw new Error(result.error);
	expect(result.scene.tracks.main.elements.map((e) => [e.agentId, e.name])).toEqual([["A", "A"], ["B", "B"], ["B~after2", "B"], ["C", "C"]]);
});

test("a transition goes with the clip it leads into when the range cuts that clip away", () => {
	const withFlash = (overrides: Partial<TScene> = {}) => {
		const base = scene(overrides);
		const flash = el("F", "graphic", 1.9, 0.2, { transitionOf: "B", agentId: "B~flash" });
		return { ...base, tracks: { ...base.tracks, overlay: [...base.tracks.overlay, { id: "t-fx", name: "Transitions", type: "graphic", hidden: false, elements: [flash] }] } } as TScene;
	};
	const transitions = (result: ReturnType<typeof cutMarkedRange>) => {
		if ("error" in result) throw new Error(result.error);
		return spans(result.scene.tracks.overlay[1].elements);
	};
	// B (2–6 s) is cut away whole: its flash goes too, not a half flash leading into C.
	expect(transitions(cutMarkedRange({ scene: withFlash(), inTime: T(2), outTime: T(6), fps, newId }))).toEqual([]);
	// B stays: its flash stays where it was.
	expect(transitions(cutMarkedRange({ scene: withFlash(), inTime: T(3), outTime: T(5), fps, newId }))).toEqual([["F", 1.9, 0.2]]);
	// A range before B moves B and its flash up together, once.
	expect(transitions(cutMarkedRange({ scene: withFlash(), inTime: T(0.5), outTime: T(1.5), fps, newId }))).toEqual([["F", 0.9, 0.2]]);
	// A range across the cut into B (#1131): B stays, cut to start at the range, and its flash goes along.
	expect(transitions(cutMarkedRange({ scene: withFlash(), inTime: T(1), outTime: T(3), fps, newId }))).toEqual([["F", 0.9, 0.2]]);
});

test("a crossfade into a clip the range cuts into carries on from where the clip before now ends", () => {
	const withCrossfade = () => {
		const base = scene();
		// A (0–2 s, source 0–2 s of 12 s) goes on under B for half a second: its source 2–2.5 s, fading out.
		const tail = el("X", "video", 2, 0.5, { transitionOf: "B", agentId: "B~crossfade", mediaId: "m-A", trimStart: T(2), trimEnd: T(9.5), sourceDuration: T(12) });
		return { ...base, tracks: { ...base.tracks, overlay: [...base.tracks.overlay, { id: "t-fx", name: "Transitions", type: "video", hidden: false, elements: [tail] }] } } as TScene;
	};
	const tail = (result: ReturnType<typeof cutMarkedRange>) => {
		if ("error" in result) throw new Error(result.error);
		return result.scene.tracks.overlay[1].elements.map((e) => [e.id, s(e.startTime), s(e.duration), s(e.trimStart), s(e.trimEnd)]);
	};
	// A now ends at 1 s (its source 1 s): the crossfade starts there with B and shows A's source from 1 s.
	expect(tail(cutMarkedRange({ scene: withCrossfade(), inTime: T(1), outTime: T(3), fps, newId }))).toEqual([["X", 1, 0.5, 1, 10.5]]);
	// A is cut away whole: nothing of it is left to fade out, so the crossfade goes.
	expect(tail(cutMarkedRange({ scene: withCrossfade(), inTime: T(0), outTime: T(3), fps, newId }))).toEqual([]);
});

test("marks land on whole frames inward, and Out before In is the same range", () => {
	const frame = TICKS_PER_SECOND / 30;
	const result = cutMarkedRange({ scene: scene(), inTime: T(5) , outTime: (T(3) - frame / 2) as MediaTime, fps, newId });
	if ("error" in result) throw new Error(result.error);
	expect([s(result.start), s(result.end)]).toEqual([3, 5]);
	expect(cutMarkedRange({ scene: scene(), inTime: T(3), outTime: (T(3) + frame / 2) as MediaTime, fps, newId })).toEqual({ error: "short" });
});

test("a locked clip in the range, a compound clip's own timeline, or nothing to cut is refused", () => {
	expect(cutMarkedRange({ scene: scene({}, true), inTime: T(3), outTime: T(5), fps, newId })).toEqual({ error: "locked", name: "T" });
	// A locked clip after the range may move up.
	expect("scene" in cutMarkedRange({ scene: scene({}, true), inTime: T(0.5), outTime: T(1), fps, newId })).toBe(true);
	expect(cutMarkedRange({ scene: scene({ kind: "compound" }), inTime: T(3), outTime: T(5), fps, newId })).toEqual({ error: "compound" });
	expect(cutMarkedRange({ scene: scene(), inTime: T(20), outTime: T(30), fps, newId })).toEqual({ error: "empty" });
});

test("In and Out marks belong to their scene, and a mark on the wrong side of the other replaces it", () => {
	const store = useRangeMarksStore.getState();
	store.clear();
	store.markIn("main", T(2));
	store.markOut("main", T(4));
	expect(useRangeMarksStore.getState().marks).toEqual({ sceneId: "main", in: T(2), out: T(4) });
	expect(marksOf(useRangeMarksStore.getState().marks, "other")).toBeNull();
	store.markIn("main", T(5));
	expect(useRangeMarksStore.getState().marks).toEqual({ sceneId: "main", in: T(5) });
	store.markOut("main", T(1));
	expect(useRangeMarksStore.getState().marks).toEqual({ sceneId: "main", out: T(1) });
	store.markIn("other", T(0));
	expect(useRangeMarksStore.getState().marks).toEqual({ sceneId: "other", in: T(0) });
	store.clear();
});

test("saved shortcuts gain I, O, Alt+X and Shift+Delete, unless those keys are taken", () => {
	const migrated = v17ToV18({ state: { keybindings: { i: "toggle-snapping", s: "split" }, isCustomized: true } }) as { keybindings: Record<string, string> };
	expect(migrated.keybindings).toEqual({
		i: "toggle-snapping",
		s: "split",
		o: "mark-out",
		"alt+x": "clear-range-marks",
		"shift+delete": "cut-marked-range",
		"shift+backspace": "cut-marked-range",
	});
});
