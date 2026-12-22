import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MIX_SETTINGS, MIX_TYPES } from "@/timeline/transition-types";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { transitionRoom } = await import("@/timeline/transition-link");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: {}, ...extra }) as unknown as TimelineElement;
const pair = (a: Record<string, unknown> = {}): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0, 2, a), video("B", 2, 2)] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], op: Record<string, unknown>) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: [{ op: "transition", match: { agentId: "B" }, ...op }] as never, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const partOf = (out: ReturnType<typeof run>) =>
	out.scenes[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((element) => element.transitionOf === "B")!;

describe("mixed transitions", () => {
	test("a wipe continues the clip before with its settings and curve, and moves nothing", () => {
		const out = run(pair(), { type: "wipe", duration: 0.5, easing: "ease-in-out", params: { direction: "up" } });
		expect(out.results[0]).toMatchObject({ ok: true, type: "wipe", duration: 0.5, params: { direction: "up", feather: 20 } });
		const part = partOf(out);
		expect(part).toMatchObject({ agentId: "B~wipe", transitionFrom: "A", startTime: T(2), duration: T(0.5) });
		expect(part.params).toMatchObject({ "transition.direction": "up", "transition.feather": 20, "transition.curve": "0.42,0,0.58,1" });
		expect(part.animations).toBeUndefined();
		// The clip after the cut does not slide.
		expect(out.scenes[0].tracks.main.elements.find((element) => element.id === "B")!.animations).toBeUndefined();
	});

	test("each kind takes its defaults, and an even curve is linear", () => {
		const settings = { wipe: { direction: "left", feather: 20 }, circle: { direction: "open", feather: 30 }, "cross-zoom": { intensity: 40 }, glitch: {}, "film-burn": {}, warp: { direction: "left", feather: 10 }, pixelize: { size: 50 }, ripple: { intensity: 50 }, burn: { color: "#ff8000" }, cube: {} };
		expect(Object.keys(settings)).toEqual([...MIX_TYPES]);
		for (const [type, params] of Object.entries(settings)) {
			const out = run(pair(), { type });
			expect(out.results[0]).toMatchObject({ ok: true, params });
			expect(partOf(out).params["transition.curve"]).toBe("linear");
		}
	});

	test("a wrong setting fails the op and names the valid ones", () => {
		const error = (op: Record<string, unknown>) => (run(pair(), op).results[0] as { error?: string }).error;
		expect(error({ type: "wipe", params: { angle: 3 } })).toBe("wipe has no setting angle (its settings: direction, feather)");
		expect(error({ type: "wipe", params: { direction: "sideways" } })).toBe("transition: wipe direction must be one of left, right, up, down");
		expect(error({ type: "circle", params: { feather: 101 } })).toBe("transition: circle feather must be a number from 0 to 100");
		expect(error({ type: "cross-zoom", params: { intensity: "40" } })).toBe("transition: cross-zoom intensity must be a number from 0 to 100");
		expect(error({ type: "glitch", params: { amount: 1 } })).toBe("glitch has no settings");
		for (const color of ["orange", "#f80", 3]) expect(error({ type: "burn", params: { color } })).toBe("transition: burn color must be a color like #ff8000");
		expect(error({ type: "pixelize", params: { size: 0 } })).toBe("transition: pixelize size must be a number from 1 to 100");
		expect(error({ type: "wipe", params: [1] })).toBe("transition params must be an object");
		expect(error({ type: "crossfade", params: { direction: "up" } })).toBe("transition params are for wipe, circle, cross-zoom, glitch, film-burn, warp, pixelize, ripple, burn, cube (use color for flash and dip)");
	});

	test("a kind that is not mixed leaves out settings a copied clip before carried", () => {
		const out = run(pair({ params: { "transition.direction": "up", "transition.curve": "linear", opacity: 1 } }), { type: "crossfade" });
		expect(out.results[0]).toMatchObject({ ok: true });
		expect(Object.keys(partOf(out).params).filter((key) => key.startsWith("transition."))).toEqual([]);
	});

	test("the agent guide's table lists each kind with its settings, values and defaults", () => {
		const guide = readFileSync(path.resolve(import.meta.dir, "../../../../docs/agent/visuals.md"), "utf8");
		const rows = new Map([...guide.matchAll(/^\| `([a-z-]+)` \| (.+) \|\r?$/gm)].map((match) => [match[1], match[2]]));
		expect([...rows.keys()]).toEqual([...MIX_TYPES]);
		for (const type of MIX_TYPES) {
			const row = rows.get(type)!;
			if (MIX_SETTINGS[type].length === 0) expect(row).toBe("none");
			for (const setting of MIX_SETTINGS[type]) {
				expect(row).toContain(`\`${setting.key}\`:`);
				if (setting.kind === "choice") {
					for (const value of setting.values) expect(row).toContain(`\`${value}\``);
					expect(row).toContain(`(\`${setting.default}\`)`);
				} else if (setting.kind === "color") {
					expect(row).toContain(`\`#rrggbb\` (\`${setting.default}\`)`);
				} else {
					expect(row).toContain(`${setting.min} to ${setting.max} (${setting.default})`);
				}
			}
		}
	});
	test("a transition shorter than asked says so, and transitionRoom tells the room before it is set", () => {
		const fps = { numerator: 30, denominator: 1 };
		// A compound clip with 0.3 s left past its end; B is 2 s long.
		const compound = { type: "compound", sceneId: "inner" };
		const scenes = pair({ ...compound, trimEnd: T(0.3), sourceDuration: T(2.3) });
		expect(transitionRoom({ tracks: scenes[0].tracks, elementId: "B", fps })).toEqual({ any: 2, continuation: 0.3 });
		expect(run(scenes, { type: "wipe", duration: 1 }).results[0]).toMatchObject({ ok: true, duration: 0.3, shortened: true });
		expect(run(scenes, { type: "crossfade", duration: 0.3 }).results[0]).not.toHaveProperty("shortened");
		// A flash needs no footage: only the clip's own length holds it back.
		expect(run(scenes, { type: "flash", duration: 1 }).results[0]).not.toHaveProperty("shortened");
		expect(run(scenes, { type: "flash", duration: 3 }).results[0]).toMatchObject({ ok: true, duration: 2, shortened: true });
		// Nothing left; no clip before; a picture before, which never runs out; a video before, which holds its last picture.
		expect(transitionRoom({ tracks: pair({ ...compound, trimEnd: T(0), sourceDuration: T(2) })[0].tracks, elementId: "B", fps })?.continuation).toBe(0);
		expect(transitionRoom({ tracks: scenes[0].tracks, elementId: "A", fps })).toEqual({ any: 2, continuation: null });
		expect(transitionRoom({ tracks: pair({ type: "image", sourceDuration: undefined })[0].tracks, elementId: "B", fps })?.continuation).toBe(2);
		expect(transitionRoom({ tracks: pair({ trimEnd: T(0), sourceDuration: T(2) })[0].tracks, elementId: "B", fps })?.continuation).toBe(2);
	});
});
