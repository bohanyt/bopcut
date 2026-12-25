import { afterEach, describe, expect, mock, test } from "bun:test";
import type { DraftOp } from "@/agent/draft";
import type { Effect } from "@/effects/types";
import type { Mask } from "@/masks/types";
import type { TProject } from "@/project/types";
import type { SceneTracks, TScene, TimelineElement, TimelineTrack, VideoElement } from "@/timeline";
import type { TransitionType } from "@/timeline/transition-types";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("@/agent/draft");
const { AddClipEffectCommand, RemoveClipEffectCommand, SplitElementsCommand, ToggleClipEffectCommand, UpdateClipEffectParamsCommand, UpdateElementsCommand } = await import("@/commands/timeline");
const { registerDefaultEffects } = await import("@/effects");
registerDefaultEffects();

const T = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const video = (id: string, start: number, own: Partial<VideoElement> = {}): VideoElement => ({
	id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(2),
	trimStart: T(0), trimEnd: T(8), sourceDuration: T(10), params: {}, ...own,
});
const draft = (scenes: TScene[], ops: DraftOp[]) => {
	const out = computeAgentDraft({ scenes, rootSceneId: "main", ops, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	for (const result of out.results) expect(result).toMatchObject({ ok: true });
	return out.scenes;
};
/** A and B cut together at 2 s, with a transition into B. */
const cut = (type: TransitionType, own: Partial<VideoElement> = {}) => draft([{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0, own), video("B", 2)] }, overlay: [], audio: [] },
}], [{ op: "transition", match: { agentId: "B" }, type }]);

const load = (scenes: TScene[]) => {
	const editor = EditorCore.getInstance();
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } } } as unknown as TProject });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
};
afterEach(() => EditorCore.reset());

const now = () => EditorCore.getInstance().scenes.getActiveScene().tracks;
const partOf = (tracks: SceneTracks) => {
	for (const track of tracks.overlay as TimelineTrack[]) for (const element of track.elements as TimelineElement[]) if (element.agentId?.startsWith("B~")) return { trackId: track.id, element: element as VideoElement };
	throw new Error("no transition part");
};
const effects = (tracks = now()) => (partOf(tracks).element.effects ?? []).map(({ type, enabled, params }) => ({ type, enabled, params }));
const types = (tracks = now()) => effects(tracks).map(({ type }) => type);
const A = { trackId: "t-main", elementId: "A" } as const;
const effect = (id: string, type: string, params: Effect["params"] = {}): Effect => ({ id, type, params, enabled: true });

describe("a crossfade wears the effects its clip gets later", () => {
	test("a LUT added to the clip shows on it, changes and goes with it; Undo takes each step back", () => {
		const editor = load(cut("crossfade"));
		expect(types()).toEqual([]);
		const run = (command: Parameters<typeof editor.command.execute>[0]["command"]) => editor.command.execute({ command });
		run(new AddClipEffectCommand({ ...A, effectType: "lut", params: { mediaId: "look", intensity: 80 } }));
		expect(effects()).toMatchObject([{ type: "lut", enabled: true, params: { mediaId: "look", intensity: 80 } }]);
		const effectId = partOf(now()).element.effects![0].id;
		run(new UpdateClipEffectParamsCommand({ ...A, effectId, params: { intensity: 30 } }));
		expect(effects()[0].params).toMatchObject({ mediaId: "look", intensity: 30 });
		run(new ToggleClipEffectCommand({ ...A, effectId }));
		expect(effects()[0].enabled).toBe(false);
		run(new RemoveClipEffectCommand({ ...A, effectId }));
		expect(types()).toEqual([]);
		for (const list of [["lut"], ["lut"], ["lut"], []]) {
			editor.command.undo();
			expect(types()).toEqual(list);
		}
	});

	test("the effects of the clip after the cut are not the crossfade's", () => {
		const editor = load(cut("crossfade"));
		editor.command.execute({ command: new AddClipEffectCommand({ trackId: "t-main", elementId: "B", effectType: "lut" }) });
		expect(types()).toEqual([]);
	});

	test("the blur of a blur transition stays, with its keyframes, after the clip's effects", () => {
		const editor = load(cut("blur", { effects: [effect("old", "grain", { intensity: 20 })] }));
		const keys = () => Object.keys(partOf(now()).element.animations ?? {}).filter((path) => path.startsWith("effects."));
		expect([types(), keys().length]).toEqual([["grain", "blur"], 1]);
		editor.command.execute({ command: new AddClipEffectCommand({ ...A, effectType: "lut" }) });
		editor.command.execute({ command: new RemoveClipEffectCommand({ ...A, effectId: "old" }) });
		expect([types(), keys().length]).toEqual([["lut", "blur"], 1]);
	});

	test("what the person set or took off on the crossfade itself stays theirs", () => {
		const editor = load(cut("crossfade", { effects: [effect("one", "grain", { intensity: 20, size: 1 }), effect("two", "sharpen", { intensity: 10 })] }));
		const part = partOf(now());
		const ref = { trackId: part.trackId, elementId: part.element.id };
		editor.command.execute({ command: new UpdateClipEffectParamsCommand({ ...ref, effectId: "one", params: { intensity: 70 } }) });
		editor.command.execute({ command: new RemoveClipEffectCommand({ ...ref, effectId: "two" }) });
		editor.command.execute({ command: new UpdateClipEffectParamsCommand({ ...A, effectId: "one", params: { intensity: 5, size: 3 } }) });
		editor.command.execute({ command: new UpdateClipEffectParamsCommand({ ...A, effectId: "two", params: { intensity: 50 } }) });
		expect(effects()).toMatchObject([{ type: "grain", params: { intensity: 70, size: 3 } }]);
		// An edit that gives both of them an effect at once does not give the crossfade two.
		const list = (id: string) => [effect(id, "lut")];
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { effects: list("a") } as never }, { ...ref, patch: { effects: list("p") } as never }] }) });
		expect(partOf(now()).element.effects?.map(({ id }) => id)).toEqual(["p"]);
	});

	test("a setting with keyframes is taken as it is at the clip's end", () => {
		const keyed = (end: number) => ({
			effects: [effect("one", "blur", { intensity: 0 })],
			animations: { "effects.one.params.intensity": { keys: [{ id: "a", time: T(0), value: 0, segmentToNext: "linear", tangentMode: "flat" }, { id: "b", time: T(1), value: end, segmentToNext: "linear", tangentMode: "flat" }] } },
		}) as unknown as Partial<VideoElement>;
		const editor = load(cut("crossfade", keyed(40)));
		expect(effects()[0].params.intensity).toBe(40);
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { animations: keyed(12).animations } as never }] }) });
		expect(effects()[0].params.intensity).toBe(12);
	});

	test("a mask goes along too", () => {
		const editor = load(cut("crossfade"));
		const mask = { id: "m", type: "ellipse", params: { centerX: 0, centerY: 0, width: 0.5, height: 0.5, feather: 0 } } as unknown as Mask;
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { masks: [mask] } as never }] }) });
		expect(partOf(now()).element.masks).toEqual([mask]);
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { masks: [] } as never }] }) });
		expect(partOf(now()).element.masks).toEqual([]);
	});

	test("splitting the clip, or another change to it, leaves a crossfade made before this as it looked", () => {
		const scenes = cut("crossfade");
		// The clip got its effect back when a crossfade did not take it.
		scenes[0].tracks.main.elements[0] = { ...scenes[0].tracks.main.elements[0], effects: [effect("one", "grain")] } as VideoElement;
		const editor = load(scenes);
		editor.command.execute({ command: new UpdateElementsCommand({ updates: [{ ...A, patch: { params: { opacity: 0.5 } } }] }) });
		editor.command.execute({ command: new SplitElementsCommand({ elements: [A], splitTime: T(1) }) });
		expect(types()).toEqual([]);
	});

	test("in an agent's draft as well", () => {
		const scenes = draft(cut("crossfade"), [{ op: "set", match: { agentId: "A" }, effects: [{ type: "grain" }] } as DraftOp]);
		expect(types(scenes[0].tracks)).toEqual(["grain"]);
	});
});
