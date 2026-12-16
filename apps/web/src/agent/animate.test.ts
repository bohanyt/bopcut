import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { fieldsMapOf } = await import("./stale");
const { buildBundleScenes } = await import("./importer");
const { readAnimationPresets } = await import("@/animation/presets");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number) =>
	({ id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: {} }) as unknown as TimelineElement;
const scenesWith = (main: TimelineElement[], audio: unknown[] = []): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main }, overlay: [], audio } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], ops: unknown[], base?: ReturnType<typeof fieldsMapOf>) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false, base });

describe("animate for agents", () => {
	test("the animate op sets presets on the matched clip and reports them", () => {
		const out = run(scenesWith([video("A", 0, 2)]), [{ op: "animate", match: { agentId: "A" }, in: "pop", out: { type: "fade", duration: 0.5 } }]);
		expect(out.results[0]).toMatchObject({ ok: true, animate: { in: { type: "pop", duration: 0.35 }, out: { type: "fade", duration: 0.5 } } });
		// Again with none: that side's preset goes, the other stays.
		const again = run(out.scenes, [{ op: "animate", match: { agentId: "A" }, in: "none" }]);
		expect(readAnimationPresets(again.scenes[0].tracks.main.elements[0])).toEqual({ in: null, out: { type: "fade", duration: 0.5 } });
	});

	test("bad requests and clips without a picture are refused", () => {
		const audio = [{ id: "t-a", name: "Audio", type: "audio", muted: false, elements: [{ ...video("S", 0, 2), type: "audio" }] }];
		const scenes = scenesWith([video("A", 0, 2)], audio);
		expect(run(scenes, [{ op: "animate", match: { agentId: "A" }, in: "spin" }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("animate.in must be one of") });
		expect(run(scenes, [{ op: "animate", match: { agentId: "A" } }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("needs in or out") });
		expect(run(scenes, [{ op: "animate", match: { agentId: "A" }, in: "typewriter" }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("typewriter is for text") });
		expect(run(scenes, [{ op: "animate", match: { agentId: "A" }, in: { type: "fade", duration: 0.000001 } }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("0.05 to 10 seconds") });
		expect(run(scenes, [{ op: "animate", match: { agentId: "S" }, in: "fade" }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("visual clips") });
	});

	test("animate on an added element and in bundles", () => {
		const bad = run(scenesWith([]), [{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "T", name: "Title", text: "Hi", start: 0, duration: 2, animate: { out: "pop" } } }]);
		expect(bad.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("animate.out must be one of") });
		const ok = run(scenesWith([]), [{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "T", name: "Title", text: "Hi", start: 0, duration: 2, keyframes: [{ path: "opacity", time: 1, value: 0.5 }], animate: { in: { type: "typewriter", duration: 1 }, out: "fade" } } }]);
		expect(ok.results[0]).toMatchObject({ ok: true });
		const title = ok.scenes[0].tracks.overlay.flatMap((t): TimelineElement[] => t.elements).find((e) => e.agentId === "T")!;
		expect(readAnimationPresets(title)).toEqual({ in: { type: "typewriter", duration: 1 }, out: { type: "fade", duration: 0.3 } });
		expect(title.animations?.opacity).toBeDefined(); // its own keyframes are kept as they are
		const { tracks } = buildBundleScenes({
			bundle: { name: "b", width: 1080, height: 1920, overlay: [{ name: "Titles", type: "text", elements: [{ agent_id: "T", name: "Title", text: "Hi", start: 0, duration: 2, animate: { in: "impact" } }] }] } as never,
			media: new Map(), sceneId: "main",
		});
		expect(readAnimationPresets(tracks.overlay[0].elements[0]).in?.type).toBe("impact");
	});

	test("a draft based on an old snapshot does not redo a side the user changed since", () => {
		const animated = run(scenesWith([video("A", 0, 2)]), [{ op: "animate", match: { agentId: "A" }, in: "pop", out: "fade" }]).scenes;
		const base = fieldsMapOf(animated);
		// The user changes the in preset afterwards.
		const clip = animated[0].tracks.main.elements[0];
		const changed = scenesWith([{ ...clip, params: { ...clip.params, "animation.in": "impact" } } as TimelineElement]);
		expect(run(changed, [{ op: "animate", match: { agentId: "A" }, in: "blur" }], base).results[0]).toMatchObject({ ok: false, stale: true });
		// The out side the user left alone can still be changed.
		expect(run(changed, [{ op: "animate", match: { agentId: "A" }, out: "fall" }], base).results[0]).toMatchObject({ ok: true });
	});

	test("presets written as raw params are checked like animate", () => {
		const scenes = scenesWith([video("A", 0, 2)]);
		expect(run(scenes, [{ op: "set", match: { agentId: "A" }, params: { "animation.in": "spin" } }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("in animation must be one of") });
		expect(run(scenes, [{ op: "set", match: { agentId: "A" }, params: { "animation.in": "typewriter" } }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("typewriter is for text") });
		expect(run(scenes, [{ op: "set", match: { agentId: "A" }, params: { "animation.out": "fade", "animation.outDuration": 0 } }]).results[0]).toMatchObject({ ok: false });
		const ok = run(scenes, [{ op: "set", match: { agentId: "A" }, params: { "animation.out": "fall", "animation.outDuration": 0.8 } }]);
		expect(readAnimationPresets(ok.scenes[0].tracks.main.elements[0]).out).toEqual({ type: "fall", duration: 0.8 });
		const added = run(scenesWith([]), [{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "T", name: "T", text: "Hi", start: 0, duration: 2, params: { "animation.inDuration": 99, "animation.in": "fade" } } }]);
		expect(added.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("0.05 to 10 seconds") });
	});

	test("a transition's continuation starts as the clip looked at the cut and has no presets of its own", () => {
		const scenes = scenesWith([video("A", 0, 2), video("B", 2, 2)]);
		const faded = run(scenes, [{ op: "animate", match: { agentId: "A" }, in: "pop", out: "fade" }]).scenes;
		const out = run(faded, [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
		expect(out.results[0]).toMatchObject({ ok: true });
		const tail = out.scenes[0].tracks.overlay.at(-1)!.elements[0];
		expect(readAnimationPresets(tail)).toEqual({ in: null, out: null });
		const keys = ((tail.animations?.opacity as { keys?: { value: number }[] } | undefined)?.keys ?? []).map((k) => k.value);
		// On its last drawn frame (2 s - 1/30 s) the 0.3 s fade out is 89% through: 1 - 0.889^3 of the clip shows.
		expect(keys[0]).toBeCloseTo(1 - ((2 - 1 / 30 - 1.7) / 0.3) ** 3, 2); // opacity keys keep two decimals
	});

	test("text that went out a letter at a time stays gone in the continuation; a typewriter's share carries over", () => {
		for (const out of ["letters", "write-on", "typewriter"] as const) {
			const titles = run(scenesWith([]), [
				{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "A", name: "A", text: "Hello world", start: 0, duration: 2, animate: { out } } },
				{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "B", name: "B", text: "Next", start: 2, duration: 2 } },
				{ op: "set", match: { agentId: "A" }, params: { typewriterCaret: true } },
			]);
			expect(titles.results.every((result) => result.ok)).toBe(true);
			const done = run(titles.scenes, [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
			expect(done.results[0]).toMatchObject({ ok: true });
			const tail = done.scenes[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements).find((element) => element.transitionFrom)!;
			const opacity = ((tail.animations?.opacity as { keys?: { value: number }[] } | undefined)?.keys ?? [])[0]?.value ?? tail.params?.opacity;
			if (out === "typewriter") {
				expect(opacity).toBe(1);
				// 0.6 s out, its last frame (1/30 s before the end) shows a eighteenth of the letters.
				expect(tail.params?.typewriter).toBeCloseTo(1 / 18, 2);
			} else {
				expect(opacity).toBe(0);
				expect(tail.params?.typewriter ?? 1).toBe(1);
			}
			// Nothing is typed in the continuation: no typing cursor.
			expect(tail.params?.typewriterCaret).toBe(false);
		}
	});

	test("a transition's continuation samples the clip's last drawn frame", () => {
		const scenes = scenesWith([video("A", 0, 2), video("B", 2, 2)]);
		const quick = run(scenes, [{ op: "animate", match: { agentId: "A" }, out: { type: "fade", duration: 0.05 } }]).scenes;
		const out = run(quick, [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
		const tail = out.scenes[0].tracks.overlay.at(-1)!.elements[0];
		const first = ((tail.animations?.opacity as { keys?: { value: number }[] } | undefined)?.keys ?? [])[0]?.value ?? 0;
		// At 30 fps the last frame is a third into the 50 ms fade: still mostly visible.
		expect(first).toBeGreaterThan(0.9);
	});
});

