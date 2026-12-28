import { afterEach, describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement, TimelineTrack, VideoElement } from "@/timeline";
import type { TProject } from "@/project/types";
import type { DraftOp } from "@/agent/draft";
import type { TransitionType } from "@/timeline/transition-types";
import { TICKS_PER_SECOND, mediaTime } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { DeleteElementsCommand, DuplicateElementsCommand, SplitElementsCommand, ToggleTrackVisibilityCommand, UpdateElementsCommand } = await import("@/commands/timeline");
const { computeAgentDraft } = await import("@/agent/draft");
const { collectVisibleMedia } = await import("@/services/renderer/scene-builder");
const { collectAudibleCandidates } = await import("@/media/audio");
const { followTransitionSources, holdsLastPicture, partsHiddenWithTheirClip } = await import("../transition-link");
const { copyClipboardEntry } = await import("@/clipboard");
const { PasteCommand } = await import("@/commands/timeline/clipboard");
const { freezeFrameTracks } = await import("@/timeline/freeze-frame");
const { buildCompoundFromElements, ungroupCompoundElement } = await import("@/timeline/compound");
const { cutMarkedRange } = await import("@/editing/marked-range");
const { resolveAnimationPathValueAtTime } = await import("@/animation/resolve");
const { upsertAgentKeyframe } = await import("@/agent/compound-content");

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const video = ({ id, start, duration }: { id: string; start: number; duration: number }): VideoElement => ({
	id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration),
	trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: {},
});
const root = (main: VideoElement[]): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main }, overlay: [], audio: [] },
}];
const draft = ({ scenes, ops }: { scenes: TScene[]; ops: DraftOp[] }) => {
	const out = computeAgentDraft({ scenes, rootSceneId: "main", ops, mediaFor: () => ({ id: "m-C", type: "video", width: 1080, height: 1920, duration: 10 }), canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	for (const result of out.results) expect(result).toMatchObject({ ok: true });
	return out.scenes;
};
/** A and B cut together at 2 s on Main, with a transition into B. */
const withTransition = (type: TransitionType) => draft({
	scenes: root([video({ id: "A", start: 0, duration: 2 }), video({ id: "B", start: 2, duration: 2 })]),
	ops: [{ op: "transition", match: { agentId: "B" }, type }],
});
const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const elementsOf = (tracks: SceneTracks) => tracksOf(tracks).flatMap((track): TimelineElement[] => track.elements);
const partIn = (tracks: SceneTracks) => elementsOf(tracks).find((element) => element.agentId?.startsWith("B~"));
const span = (element: TimelineElement | undefined) => element && [s(element.startTime), s(element.duration)];
const clipB = (tracks: SceneTracks) => tracks.main.elements.find((element) => element.id === "B");

describe("a slide that goes takes its slide-in off the clip", () => {
	const keys = (tracks: SceneTracks) => ["transform.positionX", "transform.positionY"].flatMap((path) => (clipB(tracks)?.animations?.[path] as { keys?: unknown[] } | undefined)?.keys ?? []).length;
	const without = (tracks: SceneTracks, gone: (element: TimelineElement) => boolean): SceneTracks => {
		const strip = <T extends TimelineTrack>(track: T) => ({ ...track, elements: track.elements.filter((element) => !gone(element)) }) as T;
		return { main: strip(tracks.main), overlay: tracks.overlay.map(strip), audio: tracks.audio };
	};

	test("when the clip before is deleted, no longer ends at the cut, or the part itself is deleted", () => {
		for (const type of ["slide-left", "slide-up", "whip"] as const) {
			const before = withTransition(type)[0].tracks;
			expect(keys(before)).toBe(2);
			const shorter = { ...before, main: { ...before.main, elements: before.main.elements.map((element) => element.id === "A" ? { ...element, duration: T(1) } : element) } };
			for (const after of [without(before, ({ id }) => id === "A"), shorter, without(before, ({ transitionOf }) => transitionOf === "B")]) {
				const followed = followTransitionSources({ before, after });
				expect(partIn(followed)).toBeUndefined();
				expect(keys(followed)).toBe(0);
			}
		}
	});

	test("the clip still comes in at its start with another speed, or its beginning trimmed or cut off", () => {
		const slide = (tracks: SceneTracks) => {
			const into = tracks.main.elements.find(({ id }) => id === partIn(tracks)?.transitionOf)!;
			return (into.animations?.["transform.positionX"] as { keys: { time: number; value: number }[] }).keys.map(({ time, value }) => [s(time), value]);
		};
		const B = { trackId: "t-main", elementId: "B" };
		const edits: ((editor: ReturnType<typeof load>) => void)[] = [
			(editor) => { editor.timeline.updateElementRetime({ ...B, retime: { rate: 0.5 } }); },
			(editor) => { editor.timeline.updateElementRetime({ ...B, retime: { rate: 1.5 } }); },
			(editor) => { editor.timeline.updateElements({ updates: [{ ...B, patch: { startTime: T(2.5), duration: T(1.5), trimStart: T(0.5) } }] }); },
			(editor) => { editor.command.execute({ command: new SplitElementsCommand({ elements: [B], splitTime: T(3), retainSide: "right" }) }); },
		];
		for (const edit of edits) {
			const editor = load(withTransition("slide-left"));
			editor.command.rippleScope = "main";
			const before = editor.scenes.getActiveScene().tracks;
			const length = s(partIn(before)!.duration);
			expect(slide(before)).toEqual([[0, 1080], [length, 0]]);
			edit(editor);
			expect(slide(editor.scenes.getActiveScene().tracks)).toEqual([[0, 1080], [length, 0]]);
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		}
	});

	test("not when another slide takes its place, on a locked clip, or when a crossfade goes", () => {
		const scenes = withTransition("slide-left");
		const again = draft({ scenes, ops: [{ op: "transition", match: { agentId: "B" }, type: "slide-left", duration: 0.2, replace: true } as DraftOp] })[0].tracks;
		expect([keys(again), partIn(again) && s(partIn(again)!.duration)]).toEqual([2, 0.2]);
		const before = scenes[0].tracks;
		const locked = { ...before, main: { ...before.main, elements: before.main.elements.map((element) => element.id === "B" ? { ...element, locked: true } : element) } };
		expect(keys(followTransitionSources({ before: locked, after: without(locked, ({ id }) => id === "A") }))).toBe(2);
		const faded = withTransition("crossfade")[0].tracks;
		const after = without(faded, ({ transitionOf }) => transitionOf === "B");
		expect(followTransitionSources({ before: faded, after })).toBe(after);
	});

	test("in the editor, deleting the clip before; one Undo brings all of it back", () => {
		const editor = load(withTransition("slide-left"));
		const before = editor.scenes.getActiveScene().tracks;
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [{ trackId: "t-main", elementId: "A" }] }) });
		expect(keys(editor.scenes.getActiveScene().tracks)).toBe(0);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	});
});

describe("a clip made shorter than the slide into it", () => {
	type Path = "transform.positionX" | "transform.positionY";
	const slid = (type: TransitionType, easing: "linear" | "ease-in-out" = "linear") => draft({
		scenes: root([video({ id: "A", start: 0, duration: 2 }), video({ id: "B", start: 2, duration: 2 })]),
		ops: [{ op: "transition", match: { agentId: "B" }, type, duration: 0.5, easing }],
	});
	const keysOf = (element: TimelineElement | undefined, path: Path = "transform.positionX") =>
		((element?.animations?.[path] as { keys: { time: number; value: number }[] } | undefined)?.keys ?? []).map(({ time, value }) => [s(time) + 0, Math.round(value) + 0]);
	const xAt = (element: TimelineElement | undefined, seconds: number, path: Path = "transform.positionX") =>
		resolveAnimationPathValueAtTime({ animations: element?.animations, propertyPath: path, localTime: T(seconds), fallbackValue: 0 });
	const intoB = (tracks: SceneTracks) => tracks.main.elements.find(({ id }) => id === partIn(tracks)?.transitionOf);
	const trimmed = (tracks: SceneTracks, seconds: number): SceneTracks => ({ ...tracks, main: { ...tracks.main, elements: tracks.main.elements.map((element) =>
		element.id === "B" ? { ...element, duration: T(seconds), trimEnd: T(10 - seconds) } : element) } });

	test("both pictures still go all the way, side by side, and arrive as the shorter transition ends", () => {
		for (const [type, path, size] of [["slide-left", "transform.positionX", 1080], ["slide-up", "transform.positionY", 1920], ["whip", "transform.positionX", 1080]] as const) {
			for (const easing of ["linear", "ease-in-out"] as const) {
				const before = slid(type, easing)[0].tracks;
				const after = followTransitionSources({ before, after: trimmed(before, 0.3) });
				expect(span(partIn(after))).toEqual([2, 0.3]);
				expect(keysOf(clipB(after), path)).toEqual([[0, size], [0.3, 0]]);
				expect(keysOf(partIn(after), path)).toEqual([[0, 0], [0.3, -size]]);
				for (const at of [0.05, 0.1, 0.2]) {
					expect(Math.abs(xAt(clipB(after), at, path) - xAt(partIn(after), at, path) - size)).toBeLessThan(1);
					// The same way in, only quicker.
					expect(Math.abs(xAt(clipB(after), at, path) - xAt(clipB(before), (at * 5) / 3, path))).toBeLessThan(1);
				}
				// And shorter once more; taken away, it leaves nothing behind.
				const again = followTransitionSources({ before: after, after: trimmed(after, 0.2) });
				expect([keysOf(clipB(again), path), keysOf(partIn(again), path)]).toEqual([[[0, size], [0.2, 0]], [[0, 0], [0.2, -size]]]);
				const gone = { ...again, overlay: again.overlay.map((track) => ({ ...track, elements: [] })) as SceneTracks["overlay"] };
				expect(keysOf(clipB(followTransitionSources({ before: again, after: gone })), path)).toEqual([]);
			}
		}
	});

	test("in the editor: from either end, to the playhead or by its speed; Undo and Redo, and longer again", () => {
		const edits: [number, (editor: ReturnType<typeof load>) => void][] = [
			[0.3, (editor) => editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...B, patch: { duration: T(0.3), trimEnd: T(9.7) } }] }) })],
			[0.3, (editor) => {
				editor.timeline.previewElements({ updates: [{ ...B, updates: { duration: T(0.3), trimEnd: T(9.7) } }] });
				editor.timeline.commitPreview();
			}],
			[0.3, (editor) => editor.command.execute({ command: new SplitElementsCommand({ elements: [B], splitTime: T(2.3), retainSide: "left" }) })],
			[0.3, (editor) => editor.timeline.updateElements({ updates: [{ ...B, patch: { startTime: T(3.7), duration: T(0.3), trimStart: T(1.7) } }] })],
			[0.4, (editor) => { editor.timeline.updateElementRetime({ ...B, retime: { rate: 5 } }); }],
		];
		for (const [length, edit] of edits) {
			const editor = load(slid("slide-left"));
			editor.command.rippleScope = "main";
			const before = tracksNow();
			edit(editor);
			const shorter = tracksNow();
			expect(s(partIn(shorter)!.duration)).toBe(length);
			expect(keysOf(intoB(shorter))).toEqual([[0, 1080], [length, 0]]);
			expect(keysOf(partIn(shorter))).toEqual([[0, 0], [length, -1080]]);
			editor.command.undo();
			expect(tracksNow()).toEqual(before);
			editor.command.redo();
			expect(tracksNow()).toEqual(shorter);
		}
		const editor = load(slid("slide-left"));
		for (const seconds of [0.3, 2]) editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...B, patch: { duration: T(seconds), trimEnd: T(10 - seconds) } }] }) });
		// The transition stays as short as it got, and is whole.
		expect(span(partIn(tracksNow()))).toEqual([2, 0.3]);
		expect([keysOf(clipB(tracksNow())), keysOf(partIn(tracksNow()))]).toEqual([[[0, 1080], [0.3, 0]], [[0, 0], [0.3, -1080]]]);
	});

	test("a key the person placed after the slide stays, and a slide with one inside is left as it is", () => {
		const made = slid("slide-left")[0].tracks;
		const withKey = (time: number, value: number): SceneTracks => ({ ...made, main: { ...made.main, elements: made.main.elements.map((element) =>
			element.id === "B" ? upsertAgentKeyframe(element, { propertyPath: "transform.positionX", time, value }) : element) } });
		const later = withKey(1.5, 200);
		expect(keysOf(clipB(followTransitionSources({ before: later, after: trimmed(later, 0.3) })))).toEqual([[0, 1080], [0.3, 0], [1.5, 200]]);
		const inside = withKey(0.25, 300);
		const after = followTransitionSources({ before: inside, after: trimmed(inside, 0.3) });
		expect(clipB(after)?.animations).toEqual(clipB(inside)?.animations);
		expect(keysOf(partIn(after))).toEqual([[0, 0], [0.5, -1080]]);
	});

	test("a key the person placed that lands on one of the slide's is not lost, and the slide does not bend", () => {
		const trimStart = (seconds: number) => (editor: ReturnType<typeof load>) => editor.timeline.updateElements({ updates: [{ ...B, patch: { startTime: T(2 + seconds), duration: T(2 - seconds), trimStart: T(seconds) } }] });
		const cases: [number, (editor: ReturnType<typeof load>) => void, number[][]][] = [
			// On the end of the slide, made shorter or not.
			[2, trimStart(1.7), [[0, 1080], [0.3, 0], [0.3, 200]]],
			[2, (editor) => { editor.timeline.updateElementRetime({ ...B, retime: { rate: 5 } }); }, [[0, 1080], [0.4, 0], [0.4, 200]]],
			[1.5, trimStart(1), [[0, 1080], [0.5, 0], [0.5, 200]]],
			// On its start: it goes before the clip, out of sight.
			[1, trimStart(1), [[0, 200], [0, 1080], [0.5, 0]]],
		];
		for (const [time, edit, expected] of cases) {
			const scenes = slid("slide-left");
			scenes[0].tracks.main.elements = scenes[0].tracks.main.elements.map((element) => element.id === "B" ? upsertAgentKeyframe(element, { propertyPath: "transform.positionX", time, value: 200 }) : element);
			const editor = load(scenes);
			editor.command.rippleScope = "main";
			const before = tracksNow();
			edit(editor);
			const after = tracksNow(), clip = intoB(after);
			expect(keysOf(clip)).toEqual(expected);
			// Each at a moment of its own, and the slide goes from side to side.
			const times = (clip?.animations?.["transform.positionX"] as { keys: { time: number }[] }).keys.map(({ time }) => time);
			expect(new Set(times).size).toBe(3);
			expect([0, s(partIn(after)!.duration)].map((at) => Math.round(xAt(clip, at)) + 0)).toEqual([1080, 0]);
			// The transition taken away, only the person's key is left.
			const gone = { ...after, overlay: after.overlay.map((track) => ({ ...track, elements: [] })) as SceneTracks["overlay"] };
			expect(keysOf(followTransitionSources({ before: after, after: gone }).main.elements.find(({ id }) => id === clip?.id)).map(([, value]) => value)).toEqual([200]);
			editor.command.undo();
			expect(tracksNow()).toEqual(before);
		}
	});

	test("a clip before that runs out of footage makes the slide quicker for both", () => {
		const compound = { ...video({ id: "A", start: 0, duration: 2 }), type: "compound", sceneId: "inner", mediaId: undefined } as unknown as VideoElement;
		const before = draft({ scenes: root([compound, video({ id: "B", start: 2, duration: 2 })]), ops: [{ op: "transition", match: { agentId: "B" }, type: "slide-left", duration: 0.5 }] })[0].tracks;
		const after = followTransitionSources({ before, after: { ...before, main: { ...before.main, elements: before.main.elements.map((element) =>
			element.id === "A" ? { ...element, duration: T(9.8), trimEnd: T(0.2) } : { ...element, startTime: T(9.8) }) } } });
		expect(span(partIn(after))).toEqual([9.8, 0.2]);
		expect([keysOf(clipB(after)), keysOf(partIn(after))]).toEqual([[[0, 1080], [0.2, 0]], [[0, 0], [0.2, -1080]]]);
	});

	test.each(["main", "overlay"] as const)("the slide out of it starts from where it really is as it ends (%s track)", (place) => {
		const clips = [video({ id: "A", start: 0, duration: 2 }), video({ id: "B", start: 2, duration: 2 }), video({ id: "C", start: 4, duration: 2 })];
		const scenes = root(place === "main" ? clips : [video({ id: "M", start: 0, duration: 8 })]);
		if (place === "overlay") scenes[0].tracks.overlay = [{ id: "t-over", name: "Over", type: "video", muted: false, hidden: false, elements: clips }];
		const before = draft({
			scenes,
			ops: ["B", "C"].map((agentId): DraftOp => ({ op: "transition", match: { agentId }, type: "slide-left", duration: 0.5 })),
		})[0].tracks;
		const edit = <TTrack extends TimelineTrack>(track: TTrack) => ({ ...track, elements: track.elements.map((element) =>
			element.id === "B" ? { ...element, duration: T(0.3), trimEnd: T(9.7) } : element.id === "C" ? { ...element, startTime: T(2.3) } : element) }) as TTrack;
		const after = followTransitionSources({ before, after: { ...before, main: edit(before.main), overlay: before.overlay.map(edit) } });
		const out = elementsOf(after).find((element) => element.agentId?.startsWith("C~"));
		expect(keysOf(elementsOf(after).find(({ id }) => id === "B"))).toEqual([[0, 1080], [0.3, 0]]);
		expect(span(out)).toEqual([2.3, 0.5]);
		// About a frame before its end, a ninth of the way is left.
		expect(keysOf(out)).toEqual([[0, 120], [0.5, -960]]);
	});
});

describe("a compound clip", () => {
	const ref = (elementId: string) => ({ trackId: "t-main", elementId });
	const part = (tracks: SceneTracks) => partIn(tracks);
	const nestedOf = (scenes: TScene[], sceneId: string) => scenes.find(({ id }) => id === sceneId)!.tracks;

	test("takes the transition between two of its clips in, and out again", () => {
		for (const type of ["crossfade", "slide-left", "flash"] as const) {
			const scenes = withTransition(type);
			const made = buildCompoundFromElements({ scenes, hostSceneId: "main", elements: [ref("A"), ref("B")] });
			expect(part(made.scenes[0].tracks)).toBeUndefined();
			expect(part(nestedOf(made.scenes, made.sceneId))).toMatchObject({ transitionOf: "B" });
			const apart = ungroupCompoundElement({ scenes: made.scenes, hostSceneId: "main", ref: made.compound }).scenes[0].tracks;
			expect(part(apart)).toMatchObject({ transitionOf: "B", startTime: part(scenes[0].tracks)!.startTime });
		}
	});

	test("a transition out of a clip beside it leads into the compound clip, and into its first clip again when it comes apart", () => {
		const scenes = withTransition("crossfade");
		const made = buildCompoundFromElements({ scenes, hostSceneId: "main", elements: [ref("B")] });
		expect(part(made.scenes[0].tracks)).toMatchObject({ transitionOf: made.compound.elementId, transitionFrom: "A" });
		// Moved with it, and gone with it.
		const without = { ...made.scenes[0].tracks, main: { ...made.scenes[0].tracks.main, elements: made.scenes[0].tracks.main.elements.filter(({ id }) => id === "A") } };
		expect(part(followTransitionSources({ before: made.scenes[0].tracks, after: without }))).toBeUndefined();
		const apart = ungroupCompoundElement({ scenes: made.scenes, hostSceneId: "main", ref: made.compound }).scenes[0].tracks;
		expect(part(apart)).toMatchObject({ transitionOf: "B", transitionFrom: "A" });
	});

	/** A and B in a compound clip that ends at 3 s with 1 s of B left, and C after it. */
	const beforeC = () => {
		const scenes = withTransition("crossfade");
		const made = buildCompoundFromElements({ scenes, hostSceneId: "main", elements: [ref("A"), ref("B")] });
		const [host, ...rest] = made.scenes;
		const main = [...host.tracks.main.elements.map((element) => ({ ...element, agentId: "X", duration: T(3), trimEnd: T(1) })), video({ id: "C", start: 3, duration: 2 })];
		return { compound: made.compound, scenes: [{ ...host, tracks: { ...host.tracks, main: { ...host.tracks.main, elements: main } } }, ...rest] as TScene[] };
	};
	/** A, and B in a compound clip after it, with a transition into that compound clip. */
	const intoCompound = (type: TransitionType) => {
		const made = buildCompoundFromElements({ scenes: root([video({ id: "A", start: 0, duration: 2 }), video({ id: "B", start: 2, duration: 2 })]), hostSceneId: "main", elements: [ref("B")] });
		const [host, ...rest] = made.scenes;
		const main = host.tracks.main.elements.map((element) => element.id === made.compound.elementId ? { ...element, agentId: "X" } : element);
		const scenes = draft({ scenes: [{ ...host, tracks: { ...host.tracks, main: { ...host.tracks.main, elements: main } } }, ...rest], ops: [{ op: "transition", match: { agentId: "X" }, type }] });
		return { scenes, compound: made.compound, sceneId: made.sceneId };
	};
	const only = (tracks: SceneTracks) => elementsOf(tracks).find(({ transitionOf }) => transitionOf !== undefined);
	/** The ids links name that no clip has. */
	const namesGone = (tracks: SceneTracks) => {
		const ids = new Set(elementsOf(tracks).map(({ id }) => id));
		return elementsOf(tracks).flatMap(({ transitionOf, transitionFrom }) => [transitionOf, transitionFrom]).filter((id) => id !== undefined && !ids.has(id));
	};

	test("a flash or dip into it, which starts before the cut, leads into its first clip when it comes apart", () => {
		for (const type of ["flash", "dip"] as const) {
			const made = intoCompound(type);
			const before = only(made.scenes[0].tracks)!;
			expect(before.transitionOf).toBe(made.compound.elementId);
			expect(before.startTime).toBeLessThan(T(2));
			const apart = ungroupCompoundElement({ scenes: made.scenes, hostSceneId: "main", ref: made.compound }).scenes[0].tracks;
			expect(only(apart)).toEqual({ ...before, transitionOf: "B" });
			// So it goes with that clip.
			const without = { ...apart, main: { ...apart.main, elements: apart.main.elements.filter(({ id }) => id !== "B") } };
			expect(only(followTransitionSources({ before: apart, after: without }))).toBeUndefined();
		}
	});

	test("a transition into one that shows nothing as it starts goes when it comes apart, with its track", () => {
		for (const type of ["crossfade", "flash"] as const) {
			const made = intoCompound(type);
			// Its clip comes in half a second after its start.
			const scenes = made.scenes.map((scene) => scene.id !== made.sceneId ? scene
				: { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: scene.tracks.main.elements.map((element) => ({ ...element, startTime: T(0.5) })) } } }) as TScene[];
			const apart = ungroupCompoundElement({ scenes, hostSceneId: "main", ref: made.compound }).scenes[0].tracks;
			expect(elementsOf(apart).map(({ id }) => id)).toEqual(["A", "B"]);
			expect(apart.overlay).toEqual([]);
		}
	});

	test("a transition out of it plays on as it did when it comes apart, and names no clip that is gone", () => {
		const { scenes: cut, compound } = beforeC();
		const scenes = draft({ scenes: cut, ops: [{ op: "transition", match: { agentId: "C" }, type: "crossfade" }] });
		const out = (tracks: SceneTracks) => elementsOf(tracks).find(({ transitionOf }) => transitionOf === "C");
		const before = out(scenes[0].tracks)!;
		expect(before.transitionFrom).toBe(compound.elementId);
		const { transitionFrom: _, ...rest } = before;
		const after = ungroupCompoundElement({ scenes, hostSceneId: "main", ref: compound }).scenes;
		expect(out(after[0].tracks)).toEqual(rest as TimelineElement);
		expect(after.some(({ id }) => "sceneId" in before && id === before.sceneId)).toBe(true);
		expect(namesGone(after[0].tracks)).toEqual([]);
	});

	test("one shown twice comes apart with its captions and transitions on the clips that came out", () => {
		const caption = { id: "cap", type: "text", name: "cap", startTime: T(2), duration: T(1), trimStart: T(0), trimEnd: T(0), params: { content: "hi" }, captionOf: "B" } as unknown as TimelineElement;
		const scenes = withTransition("crossfade").map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: [...scene.tracks.overlay, { id: "t-cap", name: "Captions", type: "text", hidden: false, elements: [caption] }] } })) as TScene[];
		const made = buildCompoundFromElements({ scenes, hostSceneId: "main", elements: [ref("A"), ref("B"), { trackId: "t-cap", elementId: "cap" }] });
		const host = made.scenes[0].tracks;
		const compound = host.main.elements[0];
		const again = { ...compound, id: "again", startTime: T(10) };
		// The second one shows only what plays from 2.2 s on: the clip before the cut does not come.
		const trimmed = { ...again, startTime: T(20), id: "end", trimStart: T(2.2), duration: T(1.8) };
		const twice = [{ ...made.scenes[0], tracks: { ...host, main: { ...host.main, elements: [compound, again, trimmed] } } }, ...made.scenes.slice(1)] as TScene[];
		for (const id of ["again", "end"]) {
			const { scenes: after, elements } = ungroupCompoundElement({ scenes: twice, hostSceneId: "main", ref: ref(id) });
			const came = elementsOf(after[0].tracks).filter((element) => elements.some(({ elementId }) => elementId === element.id));
			const by = (mediaId: string) => came.find((element) => "mediaId" in element && element.mediaId === mediaId && !element.transitionOf)?.id;
			expect(by("m-B")).toBeDefined();
			expect(came.find(({ type }) => type === "text")?.captionOf).toBe(by("m-B"));
			const into = came.find(({ transitionOf }) => transitionOf);
			if (id === "again" || into) expect(into).toMatchObject({ transitionOf: by("m-B") });
			expect(into?.transitionFrom).toBe(by("m-A"));
		}
	});
});

describe("agent drafts", () => {
	test("a transition part stores the clip it leads into", () => {
		expect(partIn(withTransition("crossfade")[0].tracks)?.transitionOf).toBe("B");
		expect(partIn(withTransition("flash")[0].tracks)?.transitionOf).toBe("B");
	});

	test("shortening the clip cuts its crossfade at the clip's end: no footage of the clip before after it", () => {
		const scenes = draft({ scenes: withTransition("crossfade"), ops: [{ op: "set", match: { agentId: "B" }, duration: 0.1 }] });
		const part = partIn(scenes[0].tracks);
		expect(span(part)).toEqual([2, 0.1]);
		// It still plays the same footage: what it no longer shows goes into its end trim.
		expect(part && s(part.trimStart + part.duration + part.trimEnd)).toBe(10);
	});

	test("deleting the clip deletes its parts", () => {
		for (const type of ["crossfade", "flash"] as const) {
			const scenes = draft({ scenes: withTransition(type), ops: [{ op: "delete", match: { agentId: "B" } }] });
			expect(partIn(scenes[0].tracks)).toBeUndefined();
		}
	});

	test("a clip the draft replaces passes its flash to the new clip", () => {
		const scenes = draft({ scenes: withTransition("flash"), ops: [{ op: "replace", match: { agentId: "B" }, element: { mediaId: "m-C" } }] });
		const clip = scenes[0].tracks.main.elements.find((element) => element.agentId === "B");
		expect(clip && clip.id !== "B" && clip.type === "video" && clip.mediaId).toBe("m-C");
		expect(partIn(scenes[0].tracks)?.transitionOf).toBe(clip?.id);
	});

	test("moving the clip takes its flash along", () => {
		const scenes = withTransition("flash");
		const before = partIn(scenes[0].tracks);
		const moved = draft({ scenes, ops: [{ op: "set", match: { agentId: "B" }, start: 3 }] });
		const after = partIn(moved[0].tracks);
		expect(after && before && s(after.startTime - before.startTime)).toBe(1);
		expect(after?.duration).toBe(before?.duration);
	});
});

function load(scenes: TScene[]) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const project: TProject = {
		metadata: { id: "p", name: "p", duration: T(4), createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main", version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
const tracksNow = () => EditorCore.getInstance().scenes.getActiveScene().tracks;
const B = { trackId: "t-main", elementId: "B" } as const;

afterEach(() => {
	EditorCore.getInstance().command.isRippleEnabled = false;
	EditorCore.reset();
});

describe("in the editor", () => {
	test("Delete takes the part along; Undo brings both back, Redo removes both", () => {
		const editor = load(withTransition("crossfade"));
		const part = partIn(tracksNow());
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [B] }) });
		expect(partIn(tracksNow())).toBeUndefined();
		editor.command.undo();
		expect(partIn(tracksNow())).toEqual(part);
		expect(clipB(tracksNow())).toBeDefined();
		editor.command.redo();
		expect(partIn(tracksNow())).toBeUndefined();
		expect(clipB(tracksNow())).toBeUndefined();
	});

	test("a shorter clip cuts its part, from a command or from a trim gesture, and Undo puts it back", () => {
		const editor = load(withTransition("crossfade"));
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...B, patch: { duration: T(0.2), trimEnd: T(9.8) } }] }) });
		expect(span(partIn(tracksNow()))).toEqual([2, 0.2]);
		editor.command.undo();
		expect(span(partIn(tracksNow()))).toEqual([2, 0.5]);

		editor.timeline.previewElements({ updates: [{ ...B, updates: { duration: T(0.1), trimEnd: T(9.9) } }] });
		editor.timeline.commitPreview();
		expect(span(partIn(tracksNow()))).toEqual([2, 0.1]);
		editor.command.undo();
		expect(span(partIn(tracksNow()))).toEqual([2, 0.5]);
	});

	test("a split inside the transition leaves it whole; trimming the start to the playhead moves it to the new start", () => {
		const editor = load(withTransition("crossfade"));
		editor.command.execute({ command: new SplitElementsCommand({ elements: [B], splitTime: T(2.2) }) });
		expect(span(partIn(tracksNow()))).toEqual([2, 0.5]);
		editor.command.undo();

		editor.command.execute({ command: new SplitElementsCommand({ elements: [B], splitTime: T(2.2), retainSide: "right" }) });
		const rest = tracksNow().main.elements.find((element) => element.type === "video" && element.mediaId === "m-B");
		expect(rest && rest.id !== "B" && s(rest.startTime)).toBe(2.2);
		const part = partIn(tracksNow());
		expect(span(part)).toEqual([2.2, 0.5]);
		expect(part?.transitionOf).toBe(rest?.id);
	});

	test("with ripple on, deleting the clip before moves the clip to the start, and its flash loses what would be before 0", () => {
		const editor = load(withTransition("flash"));
		editor.command.isRippleEnabled = true;
		const flash = partIn(tracksNow());
		if (!flash) throw new Error("no flash");
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [{ trackId: "t-main", elementId: "A" }] }) });
		expect(s(clipB(tracksNow())?.startTime ?? -1)).toBe(0);
		const after = partIn(tracksNow());
		expect(after?.startTime).toBe(T(0));
		expect(after && after.startTime + after.duration).toBe(flash.startTime + flash.duration - T(2));
	});

	describe("the sound of the clip before, going on under a crossfade", () => {
		const { main, overlay, audio } = withTransition("crossfade")[0].tracks;
		const part = partIn({ main, overlay, audio });
		/** What plays that sound with these changes to Main, or to the clip before the cut. */
		const heard = ({ track, clip }: { track?: object; clip?: object }) => {
			const elements = main.elements.map((element) => (element.id === "A" ? { ...element, ...clip } : element));
			const tracks = { overlay, audio, main: { ...main, ...track, elements } } as SceneTracks;
			const mediaAssets = ["A", "B"].map((id) => ({ id: `m-${id}`, type: "video" as const, hasAudio: true }));
			return collectAudibleCandidates({ tracks, mediaAssets }).filter(({ element }) => element.id === part?.id);
		};

		test("plays while the clip does, and is silent once the clip or its track is muted, hidden or without its sound", () => {
			expect(heard({})).toHaveLength(1);
			expect(heard({ track: { muted: true } })).toEqual([]);
			expect(heard({ track: { hidden: true } })).toEqual([]);
			expect(heard({ clip: { params: { muted: true } } })).toEqual([]);
			expect(heard({ clip: { hidden: true } })).toEqual([]);
			expect(heard({ clip: { isSourceAudioEnabled: false } })).toEqual([]);
		});

		test("is not heard while the clip after the cut is hidden, as the crossfade is not drawn", () => {
			const elements = main.elements.map((element) => (element.id === "B" ? { ...element, hidden: true } : element)) as VideoElement[];
			const tracks = { overlay, audio, main: { ...main, elements } } as SceneTracks;
			expect(collectAudibleCandidates({ tracks, mediaAssets: [{ id: "m-A", type: "video" as const, hasAudio: true }] }).map(({ element }) => element.id)).toEqual(["A"]);
		});

		test("goes through the effects of the clip's track, as the clip does", () => {
			const audioFx = { audioEffect: "radio", audioEffectAmount: 100 };
			expect(heard({ track: { audioFx } })[0].buses).toEqual([{ id: "track:t-main", params: audioFx }]);
		});
	});

	test("a crossfade out of a hidden clip is not drawn", () => {
		const { main, overlay, audio } = withTransition("crossfade")[0].tracks;
		const elements = main.elements.map((element) => (element.id === "A" ? { ...element, hidden: true } : element)) as VideoElement[];
		const tracks = { overlay, audio, main: { ...main, elements } };
		expect([...partsHiddenWithTheirClip(tracks)]).toEqual([partIn(tracks)?.id ?? ""]);
	});

	test("hiding the clip's track hides its part in the picture (and Undo shows it again)", () => {
		const editor = load(withTransition("crossfade"));
		const part = partIn(tracksNow());
		if (!part) throw new Error("no crossfade");
		const media = () => collectVisibleMedia({ tracks: tracksNow(), scenes: editor.scenes.getScenes(), duration: T(4) }).map((element) => element.id);
		expect(media()).toContain(part.id);
		editor.command.execute({ command: new ToggleTrackVisibilityCommand("t-main") });
		expect(partsHiddenWithTheirClip(tracksNow()).has(part.id)).toBe(true);
		expect(media()).toEqual([]);
		editor.command.undo();
		expect(media()).toContain(part.id);
	});

	test("a copy of a part is a plain clip: it stays when the clip is deleted", () => {
		const editor = load(withTransition("flash"));
		const part = partIn(tracksNow());
		const track = tracksNow().overlay.find((candidate) => candidate.elements.some((element) => element.id === part?.id));
		if (!part || !track) throw new Error("no flash");
		editor.command.execute({ command: new DuplicateElementsCommand({ elements: [{ trackId: track.id, elementId: part.id }] }) });
		const copy = elementsOf(tracksNow()).find((element) => element.type === "graphic" && element.id !== part.id);
		if (!copy) throw new Error("no copy");
		expect(copy.transitionOf).toBeUndefined();
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [B] }) });
		const left = elementsOf(tracksNow()).filter((element) => element.type === "graphic");
		expect(left.map((element) => element.id)).toEqual([copy.id]);
	});

	test.each([["linked", false], ["made before the link (found by its agentId)", true]] as const)("a part (%s) duplicated together with its clip belongs to the clip's copy, as with Paste (#1305)", (_, legacy) => {
		const scenes = withTransition("flash");
		if (legacy) for (const element of elementsOf(scenes[0].tracks)) delete element.transitionOf;
		const editor = load(scenes);
		const part = partIn(tracksNow());
		const track = tracksNow().overlay.find((candidate) => candidate.elements.some((element) => element.id === part?.id));
		if (!part || !track) throw new Error("no flash");
		editor.command.execute({ command: new DuplicateElementsCommand({ elements: [B, { trackId: track.id, elementId: part.id }] }) });
		const clipCopy = elementsOf(tracksNow()).find((element) => element.type === "video" && element.id !== "B");
		const partCopy = elementsOf(tracksNow()).find((element) => element.type === "graphic" && element.id !== part.id);
		if (!clipCopy || !partCopy) throw new Error("no copies");
		expect(partCopy.transitionOf).toBe(clipCopy.id);
		expect(part.transitionOf).toBe(legacy ? undefined : "B");
	});

	test("a part made before the link, copied and pasted together with its clip, belongs to the clip's paste", () => {
		const scenes = withTransition("flash");
		for (const element of elementsOf(scenes[0].tracks)) delete element.transitionOf;
		const editor = load(scenes);
		const part = partIn(tracksNow());
		const track = tracksNow().overlay.find((candidate) => candidate.elements.some((element) => element.id === part?.id));
		if (!part || !track) throw new Error("no flash");
		const entry = copyClipboardEntry({ context: { editor, selectedElements: [B, { trackId: track.id, elementId: part.id }], selectedKeyframes: [] } });
		if (entry?.type !== "elements") throw new Error("nothing copied");
		editor.command.execute({ command: new PasteCommand({ time: T(10), clipboardItems: entry.items, scenes: entry.scenes }) });
		const clipCopy = elementsOf(tracksNow()).find((element) => element.type === "video" && element.id !== "A" && element.id !== "B");
		const partCopy = elementsOf(tracksNow()).find((element) => element.type === "graphic" && element.id !== part.id);
		if (!clipCopy || !partCopy) throw new Error("no copies");
		expect(partCopy.transitionOf).toBe(clipCopy.id);
	});
});

describe("the clip before the cut", () => {
	const A = { trackId: "t-main", elementId: "A" } as const;
	const clipA = (tracks: SceneTracks) => tracks.main.elements.find((element) => element.id === "A");
	/** Start, length and where in the footage the crossfade starts, in seconds, and its speed. */
	const footage = (element: TimelineElement | undefined) => element && [
		s(element.startTime), s(element.duration), s(element.trimStart), s(element.trimEnd),
		("retime" in element && element.retime?.rate) || 1,
	];

	test("a crossfade stores the clip before the cut, a flash does not", () => {
		expect(partIn(withTransition("crossfade")[0].tracks)?.transitionFrom).toBe("A");
		expect(partIn(withTransition("flash")[0].tracks)?.transitionFrom).toBeUndefined();
	});

	test.each([false, true])("deleting the clip before removes its crossfade (ripple %p); Undo brings it back; a flash stays", (ripple) => {
		const editor = load(withTransition("crossfade"));
		editor.command.isRippleEnabled = ripple;
		const part = partIn(tracksNow());
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [A] }) });
		expect(partIn(tracksNow())).toBeUndefined();
		expect(s(clipB(tracksNow())?.startTime ?? -1)).toBe(ripple ? 0 : 2);
		editor.command.undo();
		expect(partIn(tracksNow())).toEqual(part);

		load(withTransition("flash"));
		EditorCore.getInstance().command.isRippleEnabled = ripple;
		EditorCore.getInstance().command.execute({ command: new DeleteElementsCommand({ elements: [A] }) });
		expect(partIn(tracksNow())).toBeDefined();
	});

	test("trimming the end of the clip before: with ripple the crossfade goes on from its new end, without it the gap removes it", () => {
		const editor = load(withTransition("crossfade"));
		expect(footage(partIn(tracksNow()))).toEqual([2, 0.5, 2, 7.5, 1]);
		editor.command.isRippleEnabled = true;
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { duration: T(1.5), trimEnd: T(8.5) } }] }) });
		expect(s(clipB(tracksNow())?.startTime ?? -1)).toBe(1.5);
		expect(footage(partIn(tracksNow()))).toEqual([1.5, 0.5, 1.5, 8, 1]);
		editor.command.undo();
		expect(footage(partIn(tracksNow()))).toEqual([2, 0.5, 2, 7.5, 1]);

		editor.command.isRippleEnabled = false;
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { duration: T(1.5), trimEnd: T(8.5) } }] }) });
		expect(partIn(tracksNow())).toBeUndefined();
		editor.command.undo();
		expect(partIn(tracksNow())).toBeDefined();
	});

	test("a speed change of the clip before: with ripple the crossfade plays on at the new speed, without it the gap removes it", () => {
		const editor = load(withTransition("crossfade"));
		editor.command.isRippleEnabled = true;
		editor.timeline.updateElementRetime({ ...A, retime: { rate: 2 } });
		expect(s(clipA(tracksNow())?.duration ?? -1)).toBe(1);
		// Same footage at the cut (A still ends at its 2 s), twice as fast: 1 s of it over the 0.5 s.
		expect(footage(partIn(tracksNow()))).toEqual([1, 0.5, 2, 7, 2]);
		editor.command.undo();
		editor.timeline.updateElementRetime({ ...A, retime: { rate: 0.5 } });
		expect(footage(partIn(tracksNow()))).toEqual([4, 0.5, 2, 7.75, 0.5]);
		editor.command.undo();
		expect(footage(partIn(tracksNow()))).toEqual([2, 0.5, 2, 7.5, 1]);

		editor.command.isRippleEnabled = false;
		editor.timeline.updateElementRetime({ ...A, retime: { rate: 2 } });
		expect(partIn(tracksNow())).toBeUndefined();
		editor.command.undo();
		editor.command.isRippleEnabled = true;
		editor.timeline.updateElementRetime({ ...A, retime: { rate: 2 } });
		expect(partIn(tracksNow())?.transitionFrom).toBe("A");
	});

	test("a split of the clip before keeps the crossfade, now going on from the piece at the cut", () => {
		const editor = load(withTransition("crossfade"));
		editor.command.execute({ command: new SplitElementsCommand({ elements: [A], splitTime: T(1) }) });
		const piece = tracksNow().main.elements.find((element) => element.type === "video" && element.mediaId === "m-A" && element.startTime === T(1));
		expect(piece && piece.id !== "A").toBe(true);
		const part = partIn(tracksNow());
		expect(footage(part)).toEqual([2, 0.5, 2, 7.5, 1]);
		// Deleting that piece now removes it.
		if (!piece) throw new Error("no piece");
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [{ trackId: "t-main", elementId: piece.id }] }) });
		expect(partIn(tracksNow())).toBeUndefined();
	});

	test("a crossfade made before this link finds the clip before by its footage", () => {
		const tracks = structuredClone(withTransition("crossfade")[0].tracks);
		for (const element of elementsOf(tracks)) {
			delete element.transitionOf;
			delete element.transitionFrom;
		}
		const withoutA = { ...tracks, main: { ...tracks.main, elements: tracks.main.elements.filter((element) => element.id !== "A") } };
		expect(partIn(followTransitionSources({ before: tracks, after: withoutA }))).toBeUndefined();
		const renamedA = { ...tracks, main: { ...tracks.main, elements: tracks.main.elements.map((element) => element.id === "A" ? { ...element, name: "renamed" } : element) } };
		expect(partIn(followTransitionSources({ before: tracks, after: renamedA }))).toEqual(partIn(tracks));
	});

	test("duplicating both clips takes their crossfade along, linked to the copies; the clip after alone takes only a flash", () => {
		const editor = load(withTransition("crossfade"));
		editor.command.execute({ command: new DuplicateElementsCommand({ elements: [A, B] }) });
		// The crossfade shows A's file too: a clip is the one not named after it.
		const copyOf = (id: string) => elementsOf(tracksNow()).find((element) =>
			element.id !== id && element.type === "video" && element.mediaId === `m-${id}` && !element.name.includes("(crossfade)"));
		const parts = elementsOf(tracksNow()).filter((element) => element.name.includes("(crossfade)"));
		expect(parts).toHaveLength(2);
		const copy = parts.find((element) => element.id !== partIn(tracksNow())?.id);
		expect(copy).toMatchObject({ transitionOf: copyOf("B")?.id, transitionFrom: copyOf("A")?.id });
		expect(copy?.startTime).toBe(copyOf("B")?.startTime);
		editor.command.undo();

		editor.command.execute({ command: new DuplicateElementsCommand({ elements: [B] }) });
		expect(elementsOf(tracksNow()).filter((element) => element.name.includes("(crossfade)"))).toHaveLength(1);

		const flashEditor = load(withTransition("flash"));
		flashEditor.command.execute({ command: new DuplicateElementsCommand({ elements: [B] }) });
		const flashes = elementsOf(tracksNow()).filter((element) => element.type === "graphic");
		expect(flashes).toHaveLength(2);
		expect(flashes.find((element) => element.id !== partIn(tracksNow())?.id)?.transitionOf).toBe(copyOf("B")?.id);
	});

	test("copying both clips and pasting them brings their crossfade, linked to the pasted clips", () => {
		const editor = load(withTransition("crossfade"));
		const entry = copyClipboardEntry({ context: { editor, selectedElements: [A, B], selectedKeyframes: [] } });
		if (entry?.type !== "elements") throw new Error("nothing copied");
		expect(entry.items).toHaveLength(3);
		editor.command.execute({ command: new PasteCommand({ time: T(10), clipboardItems: entry.items, scenes: entry.scenes }) });
		const pasted = (mediaId: string) => elementsOf(tracksNow()).find((element) =>
			element.type === "video" && element.mediaId === mediaId && element.startTime >= T(10) && !element.name.includes("(crossfade)"));
		const part = elementsOf(tracksNow()).find((element) => element.name.includes("(crossfade)") && element.startTime >= T(10));
		expect(part).toMatchObject({ transitionOf: pasted("m-B")?.id, transitionFrom: pasted("m-A")?.id });
		expect(part && s(part.startTime)).toBe(12);
		// The original stays with the original clips (the pasted clip before is not a piece of theirs).
		expect(partIn(tracksNow())?.transitionFrom).toBe("A");
		// The pasted crossfade follows the pasted clip before.
		const before = pasted("m-A");
		if (!before) throw new Error("no paste");
		editor.command.execute({ command: new DeleteElementsCommand({ elements: [{ trackId: "t-main", elementId: before.id }] }) });
		expect(elementsOf(tracksNow()).filter((element) => element.name.includes("(crossfade)"))).toHaveLength(1);
	});
});

describe("followTransitionSources", () => {
	/** `tracks` with clip B changed, or removed when `change` gives null. */
	const edit = ({ tracks, change }: { tracks: SceneTracks; change: (element: VideoElement) => VideoElement | null }): SceneTracks => ({
		...tracks,
		main: { ...tracks.main, elements: tracks.main.elements.flatMap((element) => {
			if (element.id !== "B" || element.type !== "video") return [element];
			const changed = change(element);
			return changed ? [changed] : [];
		}) },
	});

	test("a part made before the link (found by its agentId) still follows its clip", () => {
		const tracks = withTransition("flash")[0].tracks;
		const legacy = structuredClone(tracks);
		for (const element of elementsOf(legacy)) delete element.transitionOf;
		expect(partIn(legacy)?.transitionOf).toBeUndefined();
		expect(partIn(followTransitionSources({ before: legacy, after: edit({ tracks: legacy, change: () => null }) }))).toBeUndefined();
		const moved = followTransitionSources({ before: legacy, after: edit({ tracks: legacy, change: (element) => ({ ...element, startTime: T(3) }) }) });
		expect(partIn(moved)?.transitionOf).toBe("B");
	});

	test("a locked part, or one the same edit moved, is left as the edit made it", () => {
		const tracks = withTransition("flash")[0].tracks;
		const lock = (locked: SceneTracks) => ({ ...locked, overlay: locked.overlay.map((track) => ({ ...track, locked: true })) });
		const before = lock(tracks);
		const after = edit({ tracks: before, change: (element) => ({ ...element, startTime: T(3) }) });
		expect(followTransitionSources({ before, after })).toBe(after);

		const part = partIn(tracks);
		if (!part) throw new Error("no flash");
		const both = edit({ tracks, change: (element) => ({ ...element, startTime: T(3) }) });
		const movedToo = structuredClone(both);
		for (const element of elementsOf(movedToo)) if (element.id === part.id) element.startTime = T(2.5);
		expect(partIn(followTransitionSources({ before: tracks, after: movedToo }))?.startTime).toBe(T(2.5));
	});

	test("an edit that does not change the clip changes nothing", () => {
		const tracks = withTransition("crossfade")[0].tracks;
		const after = edit({ tracks, change: (element) => ({ ...element, name: "renamed" }) });
		expect(followTransitionSources({ before: tracks, after })).toBe(after);
	});
});

describe("the clip before the cut, after other edits", () => {
	const A = { trackId: "t-main", elementId: "A" } as const;
	const footage = (element: TimelineElement | undefined) => element && [
		s(element.startTime), s(element.duration), s(element.trimStart), s(element.trimEnd),
		("retime" in element && element.retime?.rate) || 1,
	];
	/** `tracks` without the element `id`, as an edit would leave them, and what follows. */
	const deleting = (tracks: SceneTracks, id: string) => followTransitionSources({ before: tracks, after: {
		...tracks, main: { ...tracks.main, elements: tracks.main.elements.filter((element) => element.id !== id) },
	} });
	/** The crossfade scene, with its clips named by agentIds or not. */
	const crossfade = (agentIds: boolean) => {
		const tracks = structuredClone(withTransition("crossfade")[0].tracks);
		if (!agentIds) for (const element of tracks.main.elements) delete element.agentId;
		return tracks;
	};
	let n = 0;
	const newId = () => `new-${++n}`;
	const zoom = (time: number, value: number) => ({ id: `k${time}`, time: T(time), value, segmentToNext: "linear" as const, tangentMode: "auto" as const });
	/** A, zooming from 1 to 2 and moving 100 px right over its 2 s. */
	const zoomingA = () => ({ ...video({ id: "A", start: 0, duration: 2 }), animations: {
		"transform.scaleX": { keys: [zoom(0, 1), zoom(2, 2)] },
		"transform.positionX": { keys: [zoom(0, 0), zoom(2, 100)] },
	} }) as VideoElement;
	/** How far along A's keys are on the last frame of A when it is `seconds` long. */
	const lastOf = (seconds: number) => (seconds - 1 / 30) / 2;

	test.each([
		[false, false], [false, true], [true, false], [true, true],
	])("a freeze frame inside the clip before (agentIds %p, ripple %p) keeps the crossfade, going on from the piece at the cut", (agentIds, ripple) => {
		const tracks = crossfade(agentIds);
		const frozen = freezeFrameTracks({ tracks, trackId: "t-main", elementId: "A", at: T(1), duration: T(2), mediaId: "still", newId, ripple });
		if (!frozen) throw new Error("no freeze");
		const part = partIn(frozen.tracks);
		// B moved 2 s later and its crossfade with it, still playing A's footage from its old end.
		expect(footage(part)).toEqual([4, 0.5, 2, 7.5, 1]);
		expect(part?.transitionFrom).toBe(frozen.afterId);
		// The piece after the still is now the clip before the cut: deleting it removes the crossfade, the
		// piece before the still does not.
		expect(partIn(deleting(frozen.tracks, frozen.afterId))).toBeUndefined();
		expect(partIn(deleting(frozen.tracks, "A"))).toBeDefined();
	});

	test("cutting a range out of the clip before moves the crossfade up, linked to the piece at the cut", () => {
		const [scene] = withTransition("crossfade");
		const cut = cutMarkedRange({ scene, inTime: T(0.5), outTime: T(1), fps: { numerator: 30, denominator: 1 }, newId });
		if ("error" in cut) throw new Error(cut.error);
		const tail = cut.scene.tracks.main.elements.find((element) => element.id !== "A" && element.type === "video" && element.mediaId === "m-A");
		const part = partIn(cut.scene.tracks);
		expect(footage(part)).toEqual([1.5, 0.5, 2, 7.5, 1]);
		expect(tail && part?.transitionFrom).toBe(tail?.id);
		if (!tail) throw new Error("no tail");
		expect(partIn(deleting(cut.scene.tracks, tail.id))).toBeUndefined();
	});

	test("cutting a range off the end of the clip before: the crossfade goes on from its new end", () => {
		const [scene] = withTransition("crossfade");
		const cut = cutMarkedRange({ scene, inTime: T(1.5), outTime: T(2), fps: { numerator: 30, denominator: 1 }, newId });
		if ("error" in cut) throw new Error(cut.error);
		const part = partIn(cut.scene.tracks);
		expect(footage(part)).toEqual([1.5, 0.5, 1.5, 8, 1]);
		expect(part?.transitionFrom).toBe("A");
	});

	test("cutting a range that takes the whole clip before removes its crossfade, as deleting it does", () => {
		const [scene] = withTransition("crossfade");
		const cut = cutMarkedRange({ scene, inTime: T(0), outTime: T(2), fps: { numerator: 30, denominator: 1 }, newId });
		if ("error" in cut) throw new Error(cut.error);
		expect(s(clipB(cut.scene.tracks)?.startTime ?? -1)).toBe(0);
		expect(partIn(cut.scene.tracks)).toBeUndefined();
	});

	test("cutting a range across the cut links the crossfade to the clip now before it", () => {
		const main = [
			video({ id: "Z", start: 0, duration: 1 }),
			{ ...video({ id: "A", start: 1, duration: 1 }), mediaId: "m-Z", trimStart: T(1), trimEnd: T(8) },
			video({ id: "B", start: 2, duration: 2 }),
		];
		const [scene] = draft({ scenes: root(main), ops: [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }] });
		expect(partIn(scene.tracks)?.transitionFrom).toBe("A");
		const cut = cutMarkedRange({ scene, inTime: T(1), outTime: T(2.5), fps: { numerator: 30, denominator: 1 }, newId });
		if ("error" in cut) throw new Error(cut.error);
		const part = partIn(cut.scene.tracks);
		// Z now ends where B starts: the crossfade goes on from Z's end.
		expect(footage(part)).toEqual([1, 0.5, 1, 8.5, 1]);
		expect(part?.transitionFrom).toBe("Z");
	});

	test("a crossfade of a clip that cannot hold its last picture gets shorter where it runs out, and still fades all the way", () => {
		const compound = { ...video({ id: "A", start: 0, duration: 2 }), type: "compound", sceneId: "inner", mediaId: undefined } as unknown as VideoElement;
		const tracks = draft({ scenes: root([compound, video({ id: "B", start: 2, duration: 2 })]), ops: [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }] })[0].tracks;
		// A lengthened to 0.2 s before the end of its file, B moved to its new end.
		const after = { ...tracks, main: { ...tracks.main, elements: tracks.main.elements.map((element) =>
			element.id === "A" ? { ...element, duration: T(9.8), trimEnd: T(0.2) }
				: element.id === "B" ? { ...element, startTime: T(9.8) } : element) } };
		const part = partIn(followTransitionSources({ before: tracks, after }));
		expect(footage(part)).toEqual([9.8, 0.2, 9.8, 0, 1]);
		const keys = (part?.animations?.opacity as { keys: { time: number; value: number }[] } | undefined)?.keys ?? [];
		expect(keys.map(({ time, value }) => [s(time), value])).toEqual([[0, 1], [0.2, 0]]);
	});

	test("a video before that is lengthened up to the end of its file holds its last picture, and goes on again when shortened", () => {
		const before = withTransition("crossfade")[0].tracks;
		/** A ends `left` seconds before the end of its file, with B at its end. */
		const ending = (tracks: SceneTracks, left: number): SceneTracks => ({ ...tracks, main: { ...tracks.main, elements: tracks.main.elements.map((element) =>
			element.id === "A" ? { ...element, duration: T(10 - left), trimEnd: T(left) } : element.id === "B" ? { ...element, startTime: T(10 - left) } : element) } });
		const follow = (tracks: SceneTracks, left: number) => followTransitionSources({ before: tracks, after: ending(tracks, left) });
		const some = follow(before, 0.2);
		expect(footage(partIn(some))?.slice(0, 4)).toEqual([9.8, 0.5, 9.8, 0]);
		expect(partIn(some)).toMatchObject({ isSourceAudioEnabled: false, retime: { rate: 1, points: [{ rate: 1, easing: "hold" }, { rate: 0.01 }] } });
		const none = follow(some, 0);
		expect(footage(partIn(none))).toEqual([10, 0.5, 9.995, 0, 0.01]);
		// Nothing changed: the part stays as it is.
		expect(partIn(follow(none, 0))).toBe(partIn(none));
		expect(partIn(follow(some, 0.2))).toBe(partIn(some));
		// Shortened again, from either: its own footage from the cut on.
		expect(footage(partIn(follow(none, 3)))).toEqual([7, 0.5, 7, 2.5, 1]);
		expect(footage(partIn(follow(some, 3)))).toEqual([7, 0.5, 7, 2.5, 1]);
		expect([before, some, none, follow(none, 3)].map((tracks) => holdsLastPicture({ tracks, elementId: "B" }))).toEqual([false, true, true, false]);
	});

	test("a crossfade starts from how the clip before looks at its new end (its own keys)", () => {
		const scenes = draft({ scenes: root([zoomingA(), video({ id: "B", start: 2, duration: 2 })]), ops: [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }] });
		const editor = load(scenes);
		const last = lastOf;
		expect(partIn(tracksNow())?.params["transform.scaleX"]).toBeCloseTo(1 + last(2), 6);
		editor.command.isRippleEnabled = true;
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { duration: T(1.5), trimEnd: T(8.5) } }] }) });
		const part = partIn(tracksNow());
		expect(footage(part)).toEqual([1.5, 0.5, 1.5, 8, 1]);
		expect(part?.params["transform.scaleX"]).toBeCloseTo(1 + last(1.5), 6);
		expect(part?.params["transform.positionX"]).toBeCloseTo(100 * last(1.5), 6);
		// Untouched where the clip does not animate.
		expect(part?.params["transform.scaleY"]).toBe(1);
		editor.command.undo();
		expect(partIn(tracksNow())?.params["transform.scaleX"]).toBeCloseTo(1 + last(2), 6);
	});

	test("a range across the cut: the crossfade starts from how the clip before looks at its new end", () => {
		const scenes = draft({ scenes: root([zoomingA(), video({ id: "B", start: 2, duration: 2 })]), ops: [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }] });
		const cut = cutMarkedRange({ scene: scenes[0], inTime: T(1), outTime: T(3), fps: { numerator: 30, denominator: 1 }, newId });
		if ("error" in cut) throw new Error(cut.error);
		const part = partIn(cut.scene.tracks);
		expect(footage(part)).toEqual([1, 0.5, 1, 8.5, 1]);
		expect(part?.params["transform.scaleX"]).toBeCloseTo(1 + lastOf(1), 6);
	});

	test("changing the look of the clip before at its end changes how the crossfade starts; Undo puts it back", () => {
		const editor = load(withTransition("crossfade"));
		const opacityKeys = () => ((partIn(tracksNow())?.animations?.opacity as { keys: { value: number }[] } | undefined)?.keys ?? []).map(({ value }) => value);
		expect(opacityKeys()).toEqual([1, 0]);
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { params: { opacity: 0.5 } } }] }) });
		expect(opacityKeys()).toEqual([0.5, 0]);
		editor.command.undo();
		expect(opacityKeys()).toEqual([1, 0]);
		// A value the same edit sets on the crossfade itself stays as set.
		const part = partIn(tracksNow());
		const track = tracksNow().overlay.find((candidate) => candidate.elements.some((element) => element.id === part?.id));
		if (!part || !track) throw new Error("no crossfade");
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [
			{ ...A, patch: { params: { "transform.scaleX": 2 } } },
			{ trackId: track.id, elementId: part.id, patch: { params: { "transform.scaleX": 3 } } },
		] }) });
		expect(partIn(tracksNow())?.params["transform.scaleX"]).toBe(3);
	});

	test("motion blur turned on or off for the clip before goes on in its continuation, unless the edit sets that itself", () => {
		const editor = load(withTransition("crossfade"));
		const blur = () => partIn(tracksNow())?.params.motionBlur;
		const turn = (motionBlur: boolean) => editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { params: { motionBlur } } }] }) });
		turn(true);
		expect(blur()).toBe(true);
		turn(false);
		expect(blur()).toBe(false);
		const part = partIn(tracksNow())!;
		const track = tracksNow().overlay.find(({ elements }) => elements.some(({ id }) => id === part.id))!;
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ trackId: track.id, elementId: part.id, patch: { params: { motionBlur: true } } }] }) });
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { params: { opacity: 0.5 } } }] }) });
		expect(blur()).toBe(true);
	});

	test("a range cut that links the crossfade to another clip of the same footage keeps it", () => {
		const main = [
			{ ...video({ id: "Z", start: 0, duration: 1 }), mediaId: "m-A", trimStart: T(1), trimEnd: T(8) },
			{ ...video({ id: "A", start: 1, duration: 1 }), trimStart: T(1), trimEnd: T(8) },
			video({ id: "B", start: 2, duration: 2 }),
		];
		const [scene] = draft({ scenes: root(main), ops: [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }] });
		const cut = cutMarkedRange({ scene, inTime: T(1), outTime: T(2.5), fps: { numerator: 30, denominator: 1 }, newId });
		if ("error" in cut) throw new Error(cut.error);
		const part = partIn(cut.scene.tracks);
		expect(footage(part)).toEqual([1, 0.5, 2, 7.5, 1]);
		expect(part?.transitionFrom).toBe("Z");
	});

	test("a range cut that would change a locked crossfade is refused", () => {
		const [scene] = withTransition("crossfade");
		const part = partIn(scene.tracks);
		const locked = { ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) =>
			track.elements.some((element) => element.id === part?.id) ? { ...track, locked: true } : track) } };
		expect(cutMarkedRange({ scene: locked, inTime: T(1), outTime: T(3), fps: { numerator: 30, denominator: 1 }, newId })).toMatchObject({ error: "locked" });
	});

	test("a crossfade that started from nothing (the clip before ended at opacity 0) shows when that clip does", () => {
		const scenes = draft({
			scenes: root([{ ...video({ id: "A", start: 0, duration: 2 }), params: { opacity: 0 } }, video({ id: "B", start: 2, duration: 2 })]),
			ops: [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }],
		});
		const editor = load(scenes);
		const opacityKeys = () => ((partIn(tracksNow())?.animations?.opacity as { keys: { value: number }[] } | undefined)?.keys ?? []).map(({ value }) => value);
		expect(opacityKeys()).toEqual([0, 0]);
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { params: { opacity: 1 } } }] }) });
		expect(opacityKeys()).toEqual([1, 0]);
		expect(partIn(tracksNow())?.params.opacity).toBe(1);
	});

	test("moving the clip after the cut while changing how the clip before ends leaves the crossfade's footage", () => {
		const editor = load(withTransition("crossfade"));
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [
			{ ...B, patch: { startTime: T(3) } },
			{ ...A, patch: { params: { opacity: 0.5 } } },
		] }) });
		expect(footage(partIn(tracksNow()))).toEqual([3, 0.5, 2, 7.5, 1]);
	});

	test("a crossfade made before this link goes on from the new end of the clip it shows", () => {
		const tracks = structuredClone(withTransition("crossfade")[0].tracks);
		for (const element of elementsOf(tracks)) {
			delete element.transitionOf;
			delete element.transitionFrom;
		}
		// A trimmed by half a second, B moved up to its new end (a ripple trim).
		const after = { ...tracks, main: { ...tracks.main, elements: tracks.main.elements.map((element) =>
			element.id === "A" ? { ...element, duration: T(1.5), trimEnd: T(8.5) }
				: element.id === "B" ? { ...element, startTime: T(1.5) } : element) } };
		const part = partIn(followTransitionSources({ before: tracks, after }));
		expect(footage(part)).toEqual([1.5, 0.5, 1.5, 8, 1]);
		expect(part?.transitionFrom).toBe("A");
	});
});
