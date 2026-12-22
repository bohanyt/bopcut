import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { fieldsMapOf } = await import("./stale");
const { clipTransitionOf, transitionPartsOf } = await import("@/timeline/transition-link");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number, footage = 10) =>
	({ id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(footage - duration), sourceDuration: T(footage), params: {} }) as unknown as TimelineElement;
const pair = (a = video("A", 0, 2)): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [a, video("B", 2, 2)] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], op: Record<string, unknown>, base?: ReturnType<typeof fieldsMapOf>) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: [{ op: "transition", match: { agentId: "B" }, ...op }] as never, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false, ...(base && { base }) });
const made = (op: Record<string, unknown>, scenes = pair()) => {
	const out = run(scenes, op);
	expect(out.results[0]).toMatchObject({ ok: true });
	return out.scenes;
};
const own = (scenes: TScene[]) => clipTransitionOf({ tracks: scenes[0].tracks, elementId: "B" });
const parts = (scenes: TScene[]) => transitionPartsOf({ tracks: scenes[0].tracks, elementId: "B" }).map(({ element }) => element.agentId);
const clipB = (scenes: TScene[]) => scenes[0].tracks.main.elements.find(({ id }) => id === "B")!;

describe("changing a transition in one op", () => {
	test("another kind keeps the length and the curve; one part is left", () => {
		const out = run(made({ type: "crossfade", duration: 0.8, easing: "ease-in-out" }), { type: "wipe", replace: true });
		expect(out.results[0]).toMatchObject({ ok: true, type: "wipe", duration: 0.8, params: { direction: "left", feather: 20 } });
		expect(parts(out.scenes)).toEqual(["B~wipe"]);
		expect(own(out.scenes)).toMatchObject({ type: "wipe", duration: 0.8, easing: "ease-in-out" });
		expect(out.scenes[0].tracks.overlay).toHaveLength(1);
	});

	test("with no kind it stays the same kind, and only what is given changes", () => {
		const wipe = made({ type: "wipe", duration: 0.8, params: { direction: "up", feather: 60 } });
		expect(own(run(wipe, { replace: true, duration: 0.4 }).scenes)).toMatchObject({ type: "wipe", duration: 0.4, params: { direction: "up", feather: 60 } });
		expect(own(run(wipe, { replace: true, params: { feather: 5 } }).scenes)).toMatchObject({ duration: 0.8, params: { direction: "up", feather: 5 } });
		const flash = made({ type: "flash", color: "#ff0000" });
		expect(own(run(flash, { replace: true, duration: 0.2 }).scenes)).toMatchObject({ type: "flash", duration: 0.2, color: "#ff0000" });
		// A flash's colour is not the dip's.
		expect(own(run(flash, { replace: true, type: "dip" }).scenes)?.color).toBeUndefined();
	});

	test("a slide's move of the clip goes with it", () => {
		const slid = made({ type: "slide-left" });
		expect(clipB(slid).animations?.["transform.positionX"]).toBeDefined();
		const up = run(slid, { type: "slide-up", replace: true });
		expect(up.results[0]).toMatchObject({ ok: true });
		expect(Object.keys(clipB(up.scenes).animations ?? {})).toEqual(["transform.positionY"]);
		expect(run(slid, { type: "slide-left", duration: 1, replace: true }).results[0]).toMatchObject({ ok: true, duration: 1 });
		const none = run(slid, { type: "none" });
		expect(none.results[0]).toMatchObject({ ok: true, type: "none", removed: 1 });
		expect(Object.keys(clipB(none.scenes).animations ?? {})).toEqual([]);
		expect(none.scenes[0].tracks.overlay).toEqual([]);
	});

	test("with no transition, replace adds one when it has a kind, and none removes nothing", () => {
		expect(parts(made({ type: "circle", replace: true }))).toEqual(["B~circle"]);
		expect(run(pair(), { replace: true }).results[0]).toMatchObject({ ok: false, error: "transition: B has no transition to change (give a type to add one)" });
		expect(run(pair(), { type: "none" }).results[0]).toMatchObject({ ok: true, removed: 0 });
		expect(run(pair(), { type: "wipe", replace: "yes" }).results[0]).toMatchObject({ ok: false, error: "transition replace must be true or false" });
	});

	test("a new kind that cannot be made leaves the old one", () => {
		const flash = made({ type: "flash" }, pair({ ...video("A", 0, 2, 2), type: "compound", sceneId: "inner" } as unknown as TimelineElement));
		const out = run(flash, { type: "crossfade", replace: true });
		expect(out.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("no footage after its end") });
		expect(out.scenes).toEqual(flash);
		const wipe = made({ type: "wipe" });
		expect(run(wipe, { replace: true, params: [1] }).results[0]).toMatchObject({ ok: false, error: "transition params must be an object" });
		expect(run(wipe, { replace: true, params: { angle: 1 } }).results[0]).toMatchObject({ ok: false });
	});

	test("not a locked one, nor one the person changed since the snapshot", () => {
		const wipe = made({ type: "wipe" });
		const withPart = (change: object): TScene[] => [{ ...wipe[0], tracks: { ...wipe[0].tracks, overlay: wipe[0].tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((part) => ({ ...part, ...change })) })) as never } }];
		for (const op of [{ type: "glitch", replace: true }, { type: "none" }]) {
			expect(run(withPart({ locked: true }), op).results[0]).toMatchObject({ ok: false, error: "transition: a part of the transition is locked" });
			const shorter = withPart({ duration: T(0.2) });
			expect(run(shorter, op, fieldsMapOf(wipe)).results[0]).toMatchObject({ ok: false, stale: true });
			expect(run(shorter, op, fieldsMapOf(shorter)).results[0]).toMatchObject({ ok: true });
		}
	});
});
