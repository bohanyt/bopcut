import { describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { ElementAnimations } from "@/animation/types";
import { resolveNumberAtTime } from "@/animation/values";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { buildScene } = await import("@/services/renderer/scene-builder");
const { GraphicNode } = await import("@/services/renderer/nodes/graphic-node");
const { nodeElementId } = await import("@/services/renderer/transition-mix");
const { LOCKED_TRANSITION_ERROR, lockedTransitionParts, readClipTransition, setClipTransition, withoutClipTransition } = await import("./clip-transition");
const { upsertAgentKeyframe } = await import("./compound-content");
const { clipTransitionOf, nextTransition, transitionSpansByTrack } = await import("@/timeline/transition-link");
const { applyClipTransition, transitionErrorMessage } = await import("@/timeline/components/transition-menu");
const { applyTransitionAtEveryCut } = await import("@/timeline/components/transition-picker");
const { createTranslator } = await import("@/i18n/translate");
const { isMixType, readMixSettings, TRANSITION_TYPES } = await import("@/timeline/transition-types");
type TransitionType = (typeof TRANSITION_TYPES)[number];

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number) =>
	({ id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: {} }) as unknown as TimelineElement;
const scenesWith = (main: TimelineElement[]): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const canvas = { width: 1080, height: 1920 };
const fps = { numerator: 30, denominator: 1 };
const set = (scenes: TScene[], type: TransitionType, duration = 0.5, easing: "linear" | "ease-in-out" | [number, number, number, number] = "linear") =>
	setClipTransition({ scenes, sceneId: "main", elementId: "B", type, duration, easing, canvas, fps });
const tracksOf = (result: ReturnType<typeof set>) => {
	if ("error" in result) throw new Error(result.error);
	return result.tracks;
};
const withTracks = (tracks: SceneTracks): TScene[] => [{ ...scenesWith([])[0], tracks }];
const positionKeys = (element: TimelineElement | undefined) =>
	((element?.animations?.["transform.positionX"] as { keys?: { time: number; value: number }[] } | undefined)?.keys ?? []).map((k) => [k.time / TICKS_PER_SECOND, k.value]);

describe("transitions from the editor", () => {
	test("the clip before goes on with its mask and effects as their keyframes left them", () => {
		const ramp = (from: number, to: number) => ({ keys: [
			{ id: "a", time: T(0), value: from, segmentToNext: "linear", tangentMode: "flat" },
			{ id: "b", time: T(1), value: to, segmentToNext: "linear", tangentMode: "flat" },
		] });
		const before = {
			...video("A", 0, 2),
			masks: [{ id: "m", type: "rectangle", params: { centerX: 0.3, width: 1 } }],
			effects: [{ id: "e", type: "blur", enabled: true, params: { intensity: 5 } }],
			animations: { "masks.m.params.width": ramp(1, 0.2), "effects.e.params.intensity": ramp(0, 40) },
		} as unknown as TimelineElement;
		const tracks = tracksOf(set(scenesWith([before, video("B", 2, 2)]), "crossfade"));
		const part = tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((element) => element.transitionOf === "B") as unknown as { masks: { params: object }[]; effects: { params: object }[]; animations: object };
		expect(part.masks[0].params).toEqual({ centerX: 0.3, width: 0.2 });
		expect(part.effects[0].params).toEqual({ intensity: 40 });
		expect(Object.keys(part.animations)).toEqual(["opacity"]);
		expect((before as unknown as { masks: { params: object }[] }).masks[0].params).toEqual({ centerX: 0.3, width: 1 });
	});

	test("a transition with a locked part, or on a locked track, is neither changed nor removed", async () => {
		const flashed = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash"));
		expect(lockedTransitionParts({ tracks: flashed, elementId: "B" })).toBe(0);
		const onLockedTrack = { ...flashed, overlay: [{ ...flashed.overlay[0], locked: true }] } as SceneTracks;
		const lockedPart = { ...flashed, overlay: [{ ...flashed.overlay[0], elements: flashed.overlay[0].elements.map((part) => ({ ...part, locked: true })) }] } as SceneTracks;
		for (const tracks of [onLockedTrack, lockedPart]) {
			expect(lockedTransitionParts({ tracks, elementId: "B" })).toBe(1);
			expect(set(withTracks(tracks), "crossfade", 1)).toEqual({ error: LOCKED_TRANSITION_ERROR });
		}
		// From the menu (None too, and a span's new length): the locked message, and nothing changes.
		const executed: unknown[] = [];
		const editor = {
			project: { getActiveOrNull: () => ({ settings: { fps } }), getCanvasSize: () => canvas },
			scenes: { getActiveSceneOrNull: () => withTracks(onLockedTrack)[0], getScenes: () => withTracks(onLockedTrack) },
			command: { execute: (command: unknown) => executed.push(command) },
		} as unknown as Parameters<typeof applyClipTransition>[0]["editor"];
		const infos = spyOn(toast, "info");
		try {
			for (const type of ["none", "crossfade"] as const) {
				await applyClipTransition({ editor, t: createTranslator("en"), elementId: "B", trackId: "t-main", type, duration: 1, easing: "linear" });
			}
			expect(infos.mock.calls.map(([, options]) => (options as { id?: string } | undefined)?.id)).toEqual(["locked-clips", "locked-clips"]);
		} finally {
			infos.mockRestore();
		}
		expect(executed).toEqual([]);
	});

	test("applied at every cut, a cut whose transition has a locked part keeps it, with the locked message", async () => {
		const flashed = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2), video("C", 4, 2)]), "flash"));
		const tracks = { ...flashed, overlay: [{ ...flashed.overlay[0], locked: true }] } as SceneTracks;
		const executed: { after: SceneTracks }[] = [];
		const editor = {
			project: { getActiveOrNull: () => ({ settings: { fps } }), getCanvasSize: () => canvas },
			scenes: { getActiveSceneOrNull: () => withTracks(tracks)[0], getScenes: () => withTracks(tracks) },
			command: { execute: ({ command }: { command: { after: SceneTracks } }) => executed.push(command) },
		} as unknown as Parameters<typeof applyTransitionAtEveryCut>[0]["editor"];
		const calls = { info: spyOn(toast, "info"), success: spyOn(toast, "success"), warning: spyOn(toast, "warning") };
		try {
			await applyTransitionAtEveryCut({ editor, t: createTranslator("en"), trackId: "t-main", clipId: "B", type: "flash", label: "Flash", duration: 0.3, easing: "linear" });
			expect(calls.info.mock.calls.map(([, options]) => (options as { id?: string } | undefined)?.id)).toEqual(["locked-clips"]);
			expect(calls.success.mock.calls.map(([message]) => String(message))).toEqual(["Cuts with Flash: 1"]);
			expect(calls.warning).not.toHaveBeenCalled();
		} finally {
			for (const spy of Object.values(calls)) spy.mockRestore();
		}
		// C got the flash; B kept its locked one.
		expect(executed).toHaveLength(1);
		const after = executed[0].after;
		expect(readClipTransition({ tracks: after, elementId: "C" })?.type).toBe("flash");
		expect(readClipTransition({ tracks: after, elementId: "B" })?.parts.map(({ element }) => element.id))
			.toEqual(readClipTransition({ tracks, elementId: "B" })?.parts.map(({ element }) => element.id));
	});

	test("adds a transition into a clip, and reads its kind and length back", () => {
		const tracks = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash", 0.3));
		expect(tracks.overlay).toHaveLength(1);
		expect(tracks.overlay[0].elements[0]).toMatchObject({ transitionOf: "B" });
		const transition = readClipTransition({ tracks, elementId: "B" });
		expect(transition?.type).toBe("flash");
		expect(transition?.duration).toBeCloseTo(0.3, 5);
		expect(readClipTransition({ tracks, elementId: "A" })).toBeNull();
	});

	test("choosing another kind or length replaces the transition, and its emptied track goes", () => {
		const flashed = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash"));
		const tracks = tracksOf(set(withTracks(flashed), "crossfade", 1));
		expect(tracks.overlay).toHaveLength(1);
		expect(tracks.overlay[0].name).toBe("Transitions");
		expect(tracks.overlay[0].elements).toHaveLength(1);
		expect(readClipTransition({ tracks, elementId: "B" })).toMatchObject({ type: "crossfade", duration: 1 });
	});

	test("replacing a slide-left takes the slide-in off the clip, and removing it leaves the clip as it was", () => {
		const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "slide-left"));
		expect(positionKeys(slid.main.elements[1])).toEqual([[0, 1080], [0.5, 0]]);
		const flashed = tracksOf(set(withTracks(slid), "flash"));
		expect(positionKeys(flashed.main.elements[1])).toEqual([]);
		const removed = withoutClipTransition({ tracks: slid, elementId: "B" });
		expect(removed.overlay).toEqual([]);
		expect(positionKeys(removed.main.elements[1])).toEqual([]);
		expect(withoutClipTransition({ tracks: removed, elementId: "B" })).toBe(removed);
	});

	test("every slide (and the whip) takes its slide-in off the clip again when replaced or removed", () => {
		for (const [type, path] of [["slide-right", "transform.positionX"], ["slide-up", "transform.positionY"], ["slide-down", "transform.positionY"], ["whip", "transform.positionX"]] as const) {
			const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), type));
			expect(slid.main.elements[1].animations?.[path]).toBeDefined();
			expect(tracksOf(set(withTracks(slid), "zoom-in")).main.elements[1].animations?.[path]).toBeUndefined();
			const removed = withoutClipTransition({ tracks: slid, elementId: "B" });
			expect(removed.overlay).toEqual([]);
			expect(removed.main.elements[1].animations?.[path]).toBeUndefined();
		}
	});

	test("after the project got another size, a slide can still be removed or replaced", () => {
		const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "slide-left"));
		const wide = { width: 1920, height: 1080 };
		expect(positionKeys(withoutClipTransition({ tracks: slid, elementId: "B" }).main.elements[1])).toEqual([]);
		const again = setClipTransition({ scenes: withTracks(slid), sceneId: "main", elementId: "B", type: "slide-right", duration: 0.5, easing: "linear", canvas: wide, fps });
		expect(positionKeys(tracksOf(again).main.elements[1])).toEqual([[0, -1920], [0.5, 0]]);
	});

	test("a flash covers the picture whatever size the project has now; one a person made smaller stays so", () => {
		const tracks = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash"));
		const scaleOn = (canvasSize: { width: number; height: number }, shown = tracks) => {
			const root = buildScene({ tracks: shown, mediaAssets: [], duration: T(4), canvasSize, background: { type: "color", color: "#000000" }, scenes: withTracks(shown) });
			const node = root.children.find((child) => child instanceof GraphicNode) as InstanceType<typeof GraphicNode>;
			return [node.params.transform.scaleX, node.params.transform.scaleY];
		};
		expect(scaleOn(canvas)).toEqual([1, 1920 / 1080]);
		expect(scaleOn({ width: 1920, height: 1080 })).toEqual([1920 / 1080, 1]);
		const small = { ...tracks, overlay: tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((element) => ({ ...element, params: { ...element.params, "transform.scaleX": 0.5, "transform.scaleY": 0.5 } })) })) } as SceneTracks;
		expect(scaleOn({ width: 1920, height: 1080 }, small)).toEqual([0.5, 0.5]);
	});

	test("a slide goes as far as the picture is wide now, with its easing; one a person made shorter stays so", () => {
		const drawnOn = (tracks: SceneTracks, canvasSize: { width: number; height: number }) => {
			const root = buildScene({ tracks, mediaAssets: ["m-A", "m-B"].map((id) => ({ id, type: "video", name: id, file: new File([], "m.mp4"), url: "blob:m", duration: 60, width: 1080, height: 1920 }) as never), duration: T(4), canvasSize, background: { type: "color", color: "#000000" }, scenes: withTracks(tracks) });
			const at = (id: string, time: number) => {
				const node = root.children.find((child) => nodeElementId(child as never) === id) as unknown as { params: { animations: ElementAnimations; timeOffset: number } };
				return Math.round(resolveNumberAtTime({ baseValue: 0, animations: node.params.animations, propertyPath: "transform.positionX", localTime: T(time) - node.params.timeOffset }));
			};
			const part = tracks.overlay[0].elements[0].id;
			return [2, 2.1, 2.5].map((time) => [at(part, time), at("B", time)]);
		};
		const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "slide-left", 0.5, "ease-in-out"));
		const own = drawnOn(slid, canvas), wide = drawnOn(slid, { width: 1920, height: 1080 });
		expect([own[0], own[2]]).toEqual([[0, canvas.width], [-canvas.width, 0]]);
		expect([wide[0], wide[2]]).toEqual([[0, 1920], [-1920, 0]]);
		expect(wide[1][0] / own[1][0]).toBeCloseTo(1920 / canvas.width, 1);
		// The two pictures stay side by side all the way.
		expect(wide.map(([left, right]) => right - left)).toEqual([1920, 1920, 1920]);
		const nearer = upsertAgentKeyframe(slid.main.elements[1], { propertyPath: "transform.positionX", time: 0, value: 300 });
		const own2 = { ...slid, main: { ...slid.main, elements: [slid.main.elements[0], nearer] } } as SceneTracks;
		expect(drawnOn(own2, { width: 1920, height: 1080 })[0]).toEqual([0, 300]);
		// Nor is one with a key of the person's own on the way.
		const between = upsertAgentKeyframe(slid.main.elements[1], { propertyPath: "transform.positionX", time: 0.25, value: 700 });
		const own3 = { ...slid, main: { ...slid.main, elements: [slid.main.elements[0], between] } } as SceneTracks;
		expect(drawnOn(own3, { width: 1920, height: 1080 })).toEqual(drawnOn(own3, canvas));
	});

	test("a position key the person added after the slide stays", () => {
		const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "slide-left"));
		const moved = upsertAgentKeyframe(slid.main.elements[1], { propertyPath: "transform.positionX", time: 1.5, value: 200 });
		const tracks = { ...slid, main: { ...slid.main, elements: [slid.main.elements[0], moved] } } as SceneTracks;
		const removed = withoutClipTransition({ tracks, elementId: "B" });
		expect(positionKeys(removed.main.elements[1])).toEqual([[1.5, 200]]);
	});

	test("a key the person put inside the slide stays, also after the part got shorter", () => {
		const slid = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "slide-left"));
		const moved = upsertAgentKeyframe(slid.main.elements[1], { propertyPath: "transform.positionX", time: 0.25, value: 300 });
		const tracks = { ...slid, main: { ...slid.main, elements: [slid.main.elements[0], moved] } } as SceneTracks;
		expect(positionKeys(withoutClipTransition({ tracks, elementId: "B" }).main.elements[1])).toEqual([[0.25, 300]]);
		const part = slid.overlay[0].elements[0];
		const shortened = { ...slid, overlay: [{ ...slid.overlay[0], elements: [{ ...part, duration: T(0.3) }] }] } as SceneTracks;
		expect(positionKeys(withoutClipTransition({ tracks: shortened, elementId: "B" }).main.elements[1])).toEqual([]);
	});

	test("a blur part whose fade was taken off still reads its easing from the blur", () => {
		const blurred = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "blur", 0.5, "ease-in-out"));
		const part = blurred.overlay[0].elements[0];
		const { opacity: _fade, ...rest } = part.animations as Record<string, unknown>;
		const tracks = { ...blurred, overlay: [{ ...blurred.overlay[0], elements: [{ ...part, animations: rest }] }] } as unknown as SceneTracks;
		expect(clipTransitionOf({ tracks, elementId: "B" })?.easing).toBe("ease-in-out");
	});

	test("an easing shapes the fade", () => {
		const tracks = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade", 0.5, "ease-in-out"));
		const keys = (tracks.overlay[0].elements[0].animations?.opacity as { keys: { segmentToNext: string }[] }).keys;
		expect(keys[0].segmentToNext).toBe("bezier");
		const even = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade"));
		expect((even.overlay[0].elements[0].animations?.opacity as { keys: { segmentToNext: string }[] }).keys[0].segmentToNext).toBe("linear");
	});

	test("each kind reads back the length and easing it was made with", () => {
		for (const type of TRANSITION_TYPES) {
			for (const easing of ["linear", "ease-in-out"] as const) {
				const tracks = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), type, 0.5, easing));
				// A mixed kind also reads back its settings (here the defaults).
				expect(clipTransitionOf({ tracks, elementId: "B" })).toEqual({ type, duration: 0.5, easing, ...(isMixType(type) && { params: readMixSettings(type, {}) }) });
			}
		}
		expect(clipTransitionOf({ tracks: scenesWith([video("A", 0, 2), video("B", 2, 2)])[0].tracks, elementId: "B" })).toBeNull();
	});

	test("a new length keeps a wipe's settings and a dip's own colour", () => {
		const wiped = tracksOf(setClipTransition({
			scenes: scenesWith([video("A", 0, 2), video("B", 2, 2)]), sceneId: "main", elementId: "B", type: "wipe", duration: 0.5, easing: "ease-in-out",
			params: { direction: "up", feather: 55 }, canvas, fps,
		}));
		const own = clipTransitionOf({ tracks: wiped, elementId: "B" })!;
		expect(own).toEqual({ type: "wipe", duration: 0.5, easing: "ease-in-out", params: { direction: "up", feather: 55 } });
		const longer = tracksOf(setClipTransition({ scenes: withTracks(wiped), sceneId: "main", elementId: "B", type: "wipe", duration: 1, easing: own.easing, params: own.params, canvas, fps }));
		expect(clipTransitionOf({ tracks: longer, elementId: "B" })).toEqual({ ...own, duration: 1 });

		const dipped = tracksOf(setClipTransition({
			scenes: scenesWith([video("A", 0, 2), video("B", 2, 2)]), sceneId: "main", elementId: "B", type: "dip", duration: 0.5, easing: "linear", color: "#ff0000", canvas, fps,
		}));
		const dip = clipTransitionOf({ tracks: dipped, elementId: "B" })!;
		expect(dip.color).toBe("#ff0000");
		const again = tracksOf(setClipTransition({ scenes: withTracks(dipped), sceneId: "main", elementId: "B", type: "dip", duration: 1, easing: "linear", color: dip.color, canvas, fps }));
		expect(readClipTransition({ tracks: again, elementId: "B" })!.parts[0].element.params.fill).toBe("#ff0000");
	});

	test("an agent's other curve reads back as that curve, and another kind keeps it", () => {
		const outFaded = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade", 0.5, [0, 0, 0.58, 1]));
		const own = clipTransitionOf({ tracks: outFaded, elementId: "B" })!;
		expect(own.easing).toEqual([0, 0, 0.58, 1]);
		const next = nextTransition({ own, last: { duration: 0.2, easing: "linear" } });
		const flashed = tracksOf(set(withTracks(outFaded), "flash", next.duration, next.easing));
		expect(clipTransitionOf({ tracks: flashed, elementId: "B" })).toEqual({ type: "flash", duration: 0.5, easing: [0, 0, 0.58, 1] });
	});

	test("a flash at the timeline's start keeps its length through repeated picks", () => {
		// Only the half after the cut is left there, so the part is shorter than the flash.
		for (const cut of [0, 0.2]) {
			let tracks = tracksOf(set(scenesWith([video("B", cut, 2)]), "flash", 1));
			for (let pick = 0; pick < 3; pick++) {
				const own = clipTransitionOf({ tracks, elementId: "B" })!;
				expect(`${cut}: ${own.duration}`).toBe(`${cut}: 1`);
				const next = nextTransition({ own, last: { duration: 0.2, easing: "linear" }, pick: { easing: pick % 2 ? "linear" : "ease-in-out" } });
				tracks = tracksOf(set(withTracks(tracks), "flash", next.duration, next.easing));
			}
		}
	});

	test("a flash at the start with an odd length or a cut between frames reads at most a frame and a half short, once", () => {
		const frame = 1 / 30;
		for (const [cut, wanted] of [[0, 0.5], [0.225, 1]]) {
			let tracks = tracksOf(set(scenesWith([video("B", cut, 2)]), "flash", wanted));
			const part = () => tracks.overlay[0].elements[0];
			const shape = { start: part().startTime, duration: part().duration };
			const first = clipTransitionOf({ tracks, elementId: "B" })!.duration;
			expect(wanted - first).toBeLessThanOrEqual(1.5 * frame + 1e-9);
			for (let pick = 0; pick < 3; pick++) {
				tracks = tracksOf(set(withTracks(tracks), "flash", clipTransitionOf({ tracks, elementId: "B" })!.duration));
				expect(clipTransitionOf({ tracks, elementId: "B" })!.duration).toBeCloseTo(first, 9);
				expect({ start: part().startTime, duration: part().duration }).toEqual(shape);
			}
		}
	});

	test("a pick in the menu keeps the transition's own length and easing apart from the one picked; a new one takes the last chosen", () => {
		// A 1 s smooth crossfade; meanwhile 0.2 s and Even were picked on another clip.
		const last = { duration: 0.2, easing: "linear" as const };
		const crossfaded = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade", 1, "ease-in-out"));
		const own = clipTransitionOf({ tracks: crossfaded, elementId: "B" });
		expect(own).toEqual({ type: "crossfade", duration: 1, easing: "ease-in-out" });
		const next = nextTransition({ own, last });
		const flashed = tracksOf(set(withTracks(crossfaded), "flash", next.duration, next.easing));
		expect(clipTransitionOf({ tracks: flashed, elementId: "B" })).toEqual({ type: "flash", duration: 1, easing: "ease-in-out" });
		expect(nextTransition({ own, last, pick: { easing: "linear" } })).toEqual({ duration: 1, easing: "linear" });
		expect(nextTransition({ own, last, pick: { duration: 0.3 } })).toEqual({ duration: 0.3, easing: "ease-in-out" });
		expect(nextTransition({ own: null, last })).toEqual(last);
		// A part made longer by hand than the op allows is applied at the op's longest.
		expect(nextTransition({ own: { duration: 7, easing: "linear" }, last }).duration).toBe(5);
	});

	test("a crossfade into the first clip fails with the op's reason", () => {
		const result = setClipTransition({ scenes: scenesWith([video("B", 0, 2)]), sceneId: "main", elementId: "B", type: "crossfade", duration: 0.5, easing: "linear", canvas, fps });
		expect(result).toMatchObject({ error: expect.stringContaining("no clip ends where this one starts") });
	});
});

describe("a transition the menu cannot add", () => {
	test("says why in the person's language, from the op's own errors", () => {
		const errorOf = (scenes: TScene[], type: TransitionType) => {
			const result = set(scenes, type);
			if (!("error" in result)) throw new Error("expected the op to refuse");
			return result.error;
		};
		const hidden = { ...video("B", 2, 2), hidden: true } as unknown as TimelineElement;
		// A compound clip cannot hold its last picture, as a video does.
		const noFootage = { ...video("A", 0, 2), type: "compound", sceneId: "inner", trimEnd: T(0), sourceDuration: T(2) } as unknown as TimelineElement;
		// A clip's name is part of some errors: it must not pick another sentence.
		const misleading = { ...video("B", 2, 1 / 30), name: "Intro is a hidden clip (use flash or dip)" } as unknown as TimelineElement;
		const onHiddenTrack = scenesWith([video("A", 0, 2), video("B", 2, 2)]);
		(onHiddenTrack[0].tracks.main as { hidden: boolean }).hidden = true;
		const sliding = scenesWith([video("A", 0, 2), upsertAgentKeyframe(video("B", 2, 2), { propertyPath: "transform.positionX", time: 0.5, value: 200 })]);
		const compound = { ...video("A", 0, 2), type: "compound", sceneId: "inner" } as unknown as TimelineElement;
		const nested = [...scenesWith([compound, video("B", 2, 2)]), { ...scenesWith([])[0], id: "inner", isMain: false } as TScene];
		const cases = [
			[errorOf(scenesWith([video("A", 0, 2), video("B", 2, 1 / 30)]), "flash"), "transitionMenu.tooShort"],
			[errorOf(scenesWith([video("A", 0, 2), misleading]), "flash"), "transitionMenu.tooShort"],
			[errorOf(scenesWith([video("A", 0, 2), hidden]), "flash"), "transitionMenu.hidden"],
			[errorOf(onHiddenTrack, "flash"), "transitionMenu.hidden"],
			[errorOf(sliding, "slide-left"), "transitionMenu.slideMoves"],
			[errorOf(sliding, "whip"), "transitionMenu.slideMoves"],
			[errorOf(scenesWith([video("A", 0, 2), upsertAgentKeyframe(video("B", 2, 2), { propertyPath: "transform.positionY", time: 0.5, value: 200 })]), "slide-down"), "transitionMenu.slideMoves"],
			[errorOf(scenesWith([noFootage, video("B", 2, 2)]), "spin"), "transitionMenu.noFootage"],
			[errorOf(nested, "blur"), "transitionMenu.noBlur"],
			[errorOf(scenesWith([video("A", 0, 1), video("B", 2, 2)]), "blur"), "transitionMenu.needsClipBefore"],
			[errorOf(scenesWith([video("A", 0, 1), video("B", 2, 2)]), "crossfade"), "transitionMenu.needsClipBefore"],
			[errorOf(scenesWith([noFootage, video("B", 2, 2)]), "crossfade"), "transitionMenu.noFootage"],
			["an error the menu does not know", "transitionMenu.notAdded"],
		] as const;
		for (const locale of ["en", "id"] as const) {
			const t = createTranslator(locale);
			for (const [error, key] of cases) {
				const message = transitionErrorMessage({ t, error });
				expect(message).toBe(t(key));
				expect(message).not.toContain(error);
			}
		}
		expect(transitionErrorMessage({ t: createTranslator("id"), error: cases[0][0] })).toBe("Klip ini lebih pendek dari dua frame, terlalu pendek untuk transisi.");
	});
});

describe("transitions as the timeline shows them", () => {
	test("a flash is centred on the cut, a crossfade runs from it into the clip, each with its easing", () => {
		const flashed = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash", 0.3));
		const [flash] = transitionSpansByTrack(flashed).get("t-main") ?? [];
		expect(flash).toMatchObject({ clipId: "B", trackId: "t-main", type: "flash", cut: T(2), duration: T(0.3), easing: "linear" });
		expect(flash.start).toBeLessThan(T(2));
		expect(flash.end).toBeGreaterThan(T(2));
		expect(flash.end - flash.start).toBe(T(0.3));
		// The same tracks give the same spans, without looking again.
		expect(transitionSpansByTrack(flashed)).toBe(transitionSpansByTrack(flashed));

		const faded = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade", 1, "ease-in-out"));
		const outFaded = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "crossfade", 1, [0, 0, 0.58, 1]));
		expect(transitionSpansByTrack(outFaded).get("t-main")?.[0].easing).toEqual([0, 0, 0.58, 1]);
		expect(transitionSpansByTrack(faded).get("t-main")).toEqual([
			{ clipId: "B", trackId: "t-main", type: "crossfade", cut: T(2), start: T(2), end: T(3), duration: T(1), easing: "ease-in-out" },
		]);
	});

	test("a hidden clip's transition is not shown, and a timeline without transitions has none", () => {
		const flashed = tracksOf(set(scenesWith([video("A", 0, 2), video("B", 2, 2)]), "flash"));
		const hidden = { ...flashed, main: { ...flashed.main, elements: flashed.main.elements.map((e) => (e.id === "B" ? { ...e, hidden: true } : e)) } } as SceneTracks;
		expect(transitionSpansByTrack(hidden).size).toBe(0);
		expect(transitionSpansByTrack(scenesWith([video("A", 0, 2), video("B", 2, 2)])[0].tracks).size).toBe(0);
	});
});
