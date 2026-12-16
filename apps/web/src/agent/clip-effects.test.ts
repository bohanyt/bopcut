import { afterEach, describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement, VideoElement, VisualElement } from "@/timeline";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { applyDraft } = await import("./bridge");
const { computeAgentDraft } = await import("./draft");
const { fieldsMapOf } = await import("./stale");
const { buildSceneSnapshot } = await import("./snapshot");
const { changedClips } = await import("./applied-draft");
const { effectChangeText, effectSettingName } = await import("./components/effect-change-text");
const { createTranslator } = await import("@/i18n/translate");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const blur = (id: string, intensity = 15) => ({ id, type: "blur", params: { intensity }, enabled: true });
const glow = (id: string) => ({ id, type: "glow", params: { intensity: 50, radius: 15, threshold: 60 }, enabled: true });
const clip = (id: string, start: number, extra: Record<string, unknown> = {}) =>
	({ id, agentId: id, type: "video", name: id, mediaId: "m-1", startTime: T(start), duration: T(4), trimStart: T(0), trimEnd: T(6), sourceDuration: T(10), params: { volume: 0 }, ...extra }) as unknown as TimelineElement;
/** "under" on the main track, "over" above it, "voice" on an audio track. */
const scenesWith = (over: Record<string, unknown> = {}): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [clip("under", 0)] },
		overlay: [{ id: "t-over", name: "Over", type: "video", muted: true, hidden: false, elements: [clip("over", 0, over)] }],
		audio: [{ id: "t-a", name: "Voice", type: "audio", muted: false, elements: [clip("voice", 0, { type: "audio" })] }],
	} as unknown as SceneTracks,
} as TScene];
const compute = (scenes: TScene[], ops: unknown[], extra: Record<string, unknown> = {}) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, ...extra });
const over = (scenes: TScene[]) => scenes[0].tracks.overlay[0].elements[0] as VideoElement;
const set = (fields: Record<string, unknown>, agentId = "over") => ({ op: "set", match: { agentId }, ...fields });
const channels = (element: TimelineElement) => Object.keys(element.animations ?? {});

describe("effects in a set", () => {
	test("merge adds the effect with its defaults, then changes it and keeps its id and the other effects", () => {
		const added = compute(scenesWith({ effects: [glow("g")] }), [set({ effects: [{ type: "blur", params: { intensity: 40 } }] })]);
		expect(added.results[0]).toMatchObject({ ok: true });
		const [first, second] = over(added.scenes).effects ?? [];
		expect(first).toEqual(glow("g"));
		expect(second).toMatchObject({ type: "blur", params: { intensity: 40 }, enabled: true });
		const changed = compute(added.scenes, [set({ effects: [{ type: "blur", enabled: false }, { id: "g", params: { radius: 30 } }] })]);
		expect(over(changed.scenes).effects).toEqual([{ ...glow("g"), params: { intensity: 50, radius: 30, threshold: 60 } }, { ...second, enabled: false }]);
		// The clip under it is the very same object.
		expect(changed.scenes[0].tracks.main.elements[0]).toBe(added.scenes[0].tracks.main.elements[0]);
	});

	test("replace makes the list the whole list, in its order; an id keeps that effect with its keyframes", () => {
		const keys = (path: string) => ({ path, time: 0, value: 10 });
		const keyed = compute(scenesWith({ effects: [blur("b"), glow("g")] }), [set({ keyframes: [keys("effects.b.params.intensity"), keys("effects.glow.params.radius"), { path: "opacity", time: 0, value: 1 }] })]);
		expect(channels(over(keyed.scenes)).sort()).toEqual(["effects.b.params.intensity", "effects.g.params.radius", "opacity"]);
		const out = compute(keyed.scenes, [set({ effects: [{ id: "g" }, { type: "blur" }], effectsMode: "replace" })]);
		const effects = over(out.scenes).effects ?? [];
		expect(effects.map(({ type }) => type)).toEqual(["glow", "blur"]);
		expect(effects[0]).toEqual(glow("g"));
		expect(effects[1].id).not.toBe("b");
		// The old blur took its keyframes with it.
		expect(channels(over(out.scenes)).sort()).toEqual(["effects.g.params.radius", "opacity"]);
		const none = compute(out.scenes, [set({ effects: [], effectsMode: "replace" })]);
		expect(over(none.scenes).effects).toBeUndefined();
		expect(channels(over(none.scenes))).toEqual(["opacity"]);
	});

	test("an effect can be added and animated in one op, named by its type", () => {
		const out = compute(scenesWith(), [set({
			effects: [{ type: "blur", params: { intensity: 0 } }],
			keyframes: [{ path: "effects.blur.params.intensity", time: 0, value: 60, easing: "ease-out" }, { path: "effects.blur.params.intensity", time: 1, value: 0 }],
		})]);
		expect(out.results[0]).toMatchObject({ ok: true });
		const [effect] = over(out.scenes).effects ?? [];
		expect(channels(over(out.scenes))).toEqual([`effects.${effect.id}.params.intensity`]);
	});

	test.each([
		["an unknown effect", { effects: [{ type: "blurr" }] }, 'unknown effect "blurr"; use blur, color-adjust, curves, lut, sharpen, grain, glow'],
		["an unknown setting", { effects: [{ type: "blur", params: { amount: 5 } }] }, "blur has no param amount; it takes intensity"],
		["a setting beside params", { effects: [{ type: "blur", intensity: 5 }] }, "unknown field intensity"],
		["a value out of range", { effects: [{ type: "blur", params: { intensity: 400 } }] }, "intensity must be within 0..100"],
		["a value of another kind", { effects: [{ type: "grain", params: { colored: 1 } }] }, "colored must be a boolean"],
		["an id the clip does not have", { effects: [{ id: "nope" }] }, "the clip has no effect nope; its effects: blur b"],
		["an id of another effect", { effects: [{ id: "b", type: "glow" }] }, "b is a blur, not a glow"],
		["the same effect twice", { effects: [{ type: "blur" }, { id: "b" }] }, "is listed twice"],
		["a new effect twice", { effects: [{ type: "glow" }, { type: "glow" }] }, "glow is listed twice"],
		["nothing to merge", { effects: [] }, "effectsMode replace removes the clip's effects"],
		["a mode without a list", { effectsMode: "replace" }, "effects must be a list"],
		["a setting in the clip's params", { params: { "effects.blur.params.intensity": 60 } }, "a clip's effects go in effects: [{type, params}]"],
		["an unknown mode", { effects: [{ type: "blur" }], effectsMode: "append" }, "unknown effectsMode append"],
		["keys on an effect the clip does not have", { keyframes: [{ path: "effects.glow.params.radius", time: 0, value: 5 }] }, "the clip has no effect glow; its effects: blur b"],
		["keys on a setting the effect does not have", { keyframes: [{ path: "effects.blur.params.radius", time: 0, value: 5 }] }, "blur has no param radius; keyframes work on intensity"],
	])("%s fails the op and changes nothing", (_name, fields, error) => {
		const scenes = scenesWith({ effects: [blur("b")] });
		const out = compute(scenes, [set(fields)]);
		expect(out.results[0].ok).toBe(false);
		expect(out.results[0].error).toContain(error);
		expect(out.scenes[0].tracks).toEqual(scenes[0].tracks);
	});

	test("two effects of one type are named by id", () => {
		const scenes = scenesWith({ effects: [blur("b1"), blur("b2")] });
		const vague = compute(scenes, [set({ effects: [{ type: "blur", params: { intensity: 1 } }] }), set({ keyframes: [{ path: "effects.blur.params.intensity", time: 0, value: 5 }] })]);
		for (const result of vague.results) expect(result.error).toContain("the clip has 2 blur effects; name one by its id: blur b1, blur b2");
		const exact = compute(scenes, [set({ effects: [{ id: "b2", params: { intensity: 1 } }], keyframes: [{ path: "effects.b1.params.intensity", time: 0, value: 5 }] })]);
		expect(over(exact.scenes).effects).toEqual([blur("b1"), blur("b2", 1)]);
		expect(channels(over(exact.scenes))).toEqual(["effects.b1.params.intensity"]);
	});

	test("a sound has no effects of this kind", () => {
		const out = compute(scenesWith(), [set({ effects: [{ type: "blur" }] }, "voice")]);
		expect(out.results[0].error).toContain("effects are for video, image, text and graphic clips, not audio (voice)");
	});
});

describe("effects the person changed", () => {
	const read = scenesWith({ effects: [blur("b")] });
	const base = fieldsMapOf(read);

	test("a set of effects based on an older snapshot is refused as stale, also under keep; other fields apply", () => {
		const now = scenesWith({ effects: [blur("b", 70)] });
		for (const onConflict of ["refuse", "keep"]) {
			const out = compute(now, [set({ effects: [{ type: "blur", params: { intensity: 5 } }], onConflict }), set({ params: { opacity: 0.5 }, onConflict })], { base });
			expect(out.results[0]).toMatchObject({ ok: false, stale: true, fields: ["effects"], current: { effects: [blur("b", 70)] } });
			expect(out.results[1]).toMatchObject({ ok: true });
			expect(over(out.scenes).effects).toEqual([blur("b", 70)]);
		}
	});

	test("so are keyframes the person put on an effect, which would go with it", () => {
		const now = compute(read, [set({ keyframes: [{ path: "effects.blur.params.intensity", time: 0, value: 5 }] })]).scenes;
		const out = compute(now, [set({ effects: [], effectsMode: "replace" })], { base });
		expect(out.results[0]).toMatchObject({ ok: false, stale: true, fields: ["effects"] });
	});

	test("an unchanged clip takes the set", () => {
		const out = compute(read, [set({ effects: [{ type: "blur", params: { intensity: 5 } }] })], { base });
		expect(out.results[0]).toMatchObject({ ok: true });
	});
});

describe("what agents and the person read", () => {
	test("the snapshot lists each effect with its id, settings and order, and one turned off", () => {
		const view = buildSceneSnapshot({ scenes: scenesWith({ effects: [glow("g"), { ...blur("b"), enabled: false }] }), rootSceneId: "main", mediaName: new Map() });
		const shown = view.tracks.flatMap((track) => track.elements);
		expect(shown.find((element) => element.id === "over")?.effects).toEqual([
			{ id: "g", type: "glow", params: { intensity: 50, radius: 15, threshold: 60 } },
			{ id: "b", type: "blur", params: { intensity: 15 }, enabled: false },
		]);
		expect(shown.find((element) => element.id === "under")).not.toHaveProperty("effects");
	});

	const t = createTranslator("en");
	const lines = (before: TScene[], after: TScene[]) =>
		changedClips({ before, after, mediaName: new Map() }).flatMap((clip) => clip.rows.map((row) => effectChangeText(row, t) ?? `${row.field}`));

	test("a change list names the effect and the setting, with from and to", () => {
		const before = scenesWith({ effects: [blur("b"), glow("g")] });
		const after = scenesWith({ effects: [{ ...glow("g"), enabled: false }, blur("b", 40), { id: "s", type: "sharpen", params: { intensity: 80, radius: 1 }, enabled: true }] });
		expect(lines(before, after)).toEqual(["Glow: On → Off", "Blur · Intensity: 15 → 40", "Sharpen: Added · Intensity 80", "Effect order: Blur, Glow → Glow, Blur, Sharpen"]);
		expect(lines(after, scenesWith())).toContain("Sharpen: Deleted");
		expect(lines(before, before)).toEqual([]);
	});

	test("an effect that stayed is not listed when another of its type comes or goes", () => {
		const keys = { keyframes: [{ path: "effects.b.params.intensity", time: 1, value: 5 }] };
		const one = compute(scenesWith({ effects: [blur("b")] }), [set(keys)]).scenes;
		const two = compute(one, [set({ effects: [{ id: "b" }, { type: "blur", params: { intensity: 50 }, enabled: false }], effectsMode: "replace" })]).scenes;
		expect(lines(one, two)).toEqual(["Effect: Added · Off · intensity 50"]);
		expect(lines(two, one)).toEqual(["Effect: Deleted"]);
		// Taken out and put in again with other settings, it is the same effect to a reader.
		const again = compute(one, [set({ effects: [{ type: "blur", params: { intensity: 50 } }], effectsMode: "replace", keyframes: [{ path: "effects.blur.params.intensity", time: 1, value: 5 }] })]).scenes;
		expect(lines(one, again)).toEqual(["Blur · Intensity: 15 → 50", "keyframes.effects.blur.params.intensity"]);
	});

	test("keyframes on an effect are listed under its type, and the path can be sent back", () => {
		const before = scenesWith({ effects: [blur("b")] });
		const after = compute(before, [set({ keyframes: [{ path: "effects.b.params.intensity", time: 1, value: 5 }] })]).scenes;
		const [row] = changedClips({ before, after, mediaName: new Map() })[0].rows;
		expect(row.field).toBe("keyframes.effects.blur.params.intensity");
		expect(effectSettingName("effects.blur.params.intensity", t)).toBe("Blur · Intensity");
		expect(effectSettingName("opacity", t)).toBeNull();
	});
});

describe("a whole draft in the editor", () => {
	const media = { id: "m-1", name: "m-1", type: "video", file: new File(["x"], "m-1.mp4", { type: "video/mp4" }), width: 1920, height: 1080, duration: 10 } as MediaAsset;
	const setup = () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const scenes = scenesWith();
		editor.project.setActiveProject({ project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject });
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		editor.media.setAssets({ assets: [media] });
		return editor;
	};
	const apply = async (ops: unknown[]) => {
		const posted: { results: { ok: boolean; error?: string }[] }[] = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url) === "/api/agent/applied") posted.push(JSON.parse(init?.body ?? "{}"));
			return { ok: true, json: async () => ({}) };
		}) as unknown as typeof fetch;
		try {
			await applyDraft({ schema: "opencut-agent-draft-1", rev: "r", ops } as Parameters<typeof applyDraft>[0]);
		} finally {
			globalThis.fetch = realFetch;
		}
		return posted.at(-1);
	};
	afterEach(() => EditorCore.reset());

	test("clips are added with effects and keys on them, and one Undo takes the draft back", async () => {
		const editor = setup();
		const state = () => JSON.stringify(editor.scenes.getScenes().map(({ tracks }) => tracks));
		const before = state();
		const result = await apply([
			{ op: "add", track: { name: "Over 2" }, element: {
				agent_id: "soft", name: "Soft", mediaId: "m-1", start: 5, duration: 2,
				effects: [{ type: "blur", params: { intensity: 30 } }, { type: "color-adjust", params: { saturation: -100 } }],
				keyframes: [{ path: "effects.blur.params.intensity", time: 0, value: 30 }, { path: "effects.blur.params.intensity", time: 1, value: 0 }],
			} },
			{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "title", name: "Title", text: "Hi", start: 0, duration: 1, effects: [{ type: "glow" }] } },
			{ op: "set", match: { agentId: "over" }, effects: [{ type: "sharpen" }] },
		]);
		expect(result?.results.map(({ ok, error }) => error ?? ok)).toEqual([true, true, true]);
		const elements = editor.scenes.getScenes()[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements);
		const of = (agentId: string) => elements.find((element) => element.agentId === agentId) as VisualElement;
		expect(of("soft").effects?.map(({ type }) => type)).toEqual(["blur", "color-adjust"]);
		expect(channels(of("soft"))).toEqual([`effects.${of("soft").effects?.[0].id}.params.intensity`]);
		expect(of("title").effects?.[0]).toMatchObject({ type: "glow", params: { intensity: 50 } });
		expect(of("over").effects?.[0].type).toBe("sharpen");
		editor.command.undo();
		expect(state()).toBe(before);
	});

	test("an added clip with an effect it cannot have is not added", async () => {
		const editor = setup();
		const result = await apply([
			{ op: "add", track: { name: "Layer", type: "effect" }, element: { agent_id: "layer", name: "Layer", effect: "blur", start: 0, duration: 1, effects: [{ type: "glow" }] } },
			{ op: "add", track: { name: "Over 2" }, element: { agent_id: "copied", name: "Copied", mediaId: "m-1", start: 5, duration: 2, effects: [{ id: "b", type: "blur" }] } },
			{ op: "compound", agent_id: "box", name: "Box", start: 0, elements: [{ agent_id: "in", name: "In", text: "In", start: 0, duration: 1, effects: [{ type: "nope" }], track: { name: "Text", type: "text" } }] },
			{ op: "add", track: { name: "Boxes" }, element: { agent_id: "box-2", name: "Box 2", start: 0, effects: [{ type: "blur" }], compound: { elements: [{ agent_id: "in-2", name: "In", text: "In", start: 0, duration: 1, track: { name: "Text", type: "text" } }] } } },
		]);
		const errors = result?.results.map(({ error }) => error);
		const compound = await apply([{ op: "compound", agent_id: "box-3", name: "Box 3", start: 0, effects: [{ type: "blur" }], elements: [{ agent_id: "in-3", name: "In", text: "In", start: 0, duration: 1, track: { name: "Text", type: "text" } }] }]);
		expect(compound?.results[0].error).toContain("not compound: give them to the clips inside (box-3)");
		expect(errors?.[0]).toContain("an adjustment layer is one effect: its settings go in params (layer)");
		expect(errors?.[1]).toContain("a new clip's effects take only a type");
		expect(errors?.[2]).toContain('unknown effect "nope"');
		expect(errors?.[3]).toContain("not compound: give them to the clips inside (box-2)");
		expect(editor.scenes.getScenes()[0].tracks.overlay).toHaveLength(1);
	});
});
