import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import type { ImageElement, VideoElement } from "@/timeline";
import { fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { buildDefaultEffectInstance, inRunOrder, resolveEffectPasses } = await import("@/effects");
const { reorderEffectsOnElement } = await import("@/commands/timeline/element/effects/reorder-effect");
const { GREEN_SCREEN_EFFECT, SCREEN_GREEN, buildGreenScreenPasses, greenScreenEffectDefinition } = await import("@/effects/definitions/green-screen");
const { addEffectToClips } = await import("@/effects/add-to-clips");
const { startKeyColorPick, stopKeyColorPick, useKeyColorPick } = await import("./pick-color");

let editor: ReturnType<typeof EditorCore.getInstance>;
const clips = () => editor.scenes.getActiveScene().tracks.main.elements as (VideoElement | ImageElement)[];
const effectsOf = (id: string) => (clips().find((clip) => clip.id === id)?.effects ?? []).map(({ type, params }) => ({ type, color: params.color as string | undefined }));
const ref = (elementId: string) => ({ trackId: "t-main", elementId });

beforeEach(() => {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	getHost(scenes).tracks.main.elements = [video("a", 0, 4), { ...video("b", 4, 4), mediaId: "other" } as VideoElement];
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
});
afterEach(() => {
	stopKeyColorPick();
	EditorCore.reset();
});

test("its one pass holds the key color as it is on screen, and every setting from 0 to 1", () => {
	expect(resolveEffectPasses({ definition: greenScreenEffectDefinition, effectParams: buildDefaultEffectInstance({ effectType: GREEN_SCREEN_EFFECT }).params, width: 100, height: 100 })).toEqual([{
		shader: "green-screen",
		uniforms: { u_key_red: 0, u_key_green: 177 / 255, u_key_blue: 64 / 255, u_similarity: 0.45, u_softness: 0.6, u_spill: 1, u_show_mask: 0 },
	}]);
	const [{ uniforms }] = buildGreenScreenPasses({ effectParams: { color: "#0000FF80", similarity: 250, softness: -5, spill: 20, showMask: true } });
	expect(uniforms).toEqual({ u_key_red: 0, u_key_green: 0, u_key_blue: 1, u_similarity: 1, u_softness: 0, u_spill: 0.2, u_show_mask: 1 });
	// A color that cannot be read is the usual green, not black.
	expect(buildGreenScreenPasses({ effectParams: { color: "nope" } })[0].uniforms.u_key_green).toBe(177 / 255);
});

test("it runs before the clip's other effects, wherever it is in the list", () => {
	const effect = (effectType: string) => buildDefaultEffectInstance({ effectType, id: effectType });
	const listed = [effect("blur"), effect(GREEN_SCREEN_EFFECT), effect("grain")];
	expect(inRunOrder(listed).map(({ id }) => id)).toEqual([GREEN_SCREEN_EFFECT, "blur", "grain"]);
	const ordered = [effect(GREEN_SCREEN_EFFECT), effect("blur"), effect("grain")];
	expect(inRunOrder(ordered)).toBe(ordered);
	const element = { ...video("a", 0, 4), effects: ordered } as VideoElement;
	// Dragged below another effect, or one dragged above it: nothing changes. The others still move.
	expect(reorderEffectsOnElement({ element, fromIndex: 0, toIndex: 2 })).toBe(element);
	expect(reorderEffectsOnElement({ element, fromIndex: 1, toIndex: 0 })).toBe(element);
	expect(reorderEffectsOnElement({ element, fromIndex: 2, toIndex: 1 }).effects?.map(({ id }) => id)).toEqual([GREEN_SCREEN_EFFECT, "grain", "blur"]);
});

test("added by hand, each clip gets the color of its own screen, first in its list, as one Undo step", async () => {
	editor.timeline.addClipEffects({ elements: [ref("a")], effectType: "blur" });
	const asked: string[] = [];
	const result = await addEffectToClips({
		editor, elements: [ref("a"), ref("b")], effectType: GREEN_SCREEN_EFFECT,
		guess: async ({ elementId }) => { asked.push(elementId); return elementId === "a" ? "#10c040" : null; },
	});
	expect(result).toEqual({ added: 2, unsure: 1 });
	expect(asked).toEqual(["a", "b"]);
	expect(effectsOf("a")).toEqual([{ type: GREEN_SCREEN_EFFECT, color: "#10c040" }, { type: "blur", color: undefined }]);
	expect(effectsOf("b")).toEqual([{ type: GREEN_SCREEN_EFFECT, color: SCREEN_GREEN }]);
	editor.command.undo();
	expect(effectsOf("a")).toEqual([{ type: "blur", color: undefined }]);
	expect(effectsOf("b")).toEqual([]);
	editor.command.redo();
	expect(effectsOf("a")[0]).toEqual({ type: GREEN_SCREEN_EFFECT, color: "#10c040" });
});

test("clips of one file are read once, and a file that cannot be read still gets the effect", async () => {
	getHost(editor.scenes.getScenes()).tracks.main.elements = [];
	editor.timeline.updateTracks({ ...editor.scenes.getActiveScene().tracks, main: { ...editor.scenes.getActiveScene().tracks.main, elements: [video("a", 0, 4), { ...video("b", 4, 4), mediaId: (video("a", 0, 4) as VideoElement).mediaId } as VideoElement] } });
	let reads = 0;
	const warn = console.warn;
	console.warn = () => {};
	try {
		expect(await addEffectToClips({
			editor, elements: [ref("a"), ref("b")], effectType: GREEN_SCREEN_EFFECT,
			guess: async () => { reads++; throw new Error("no file"); },
		})).toEqual({ added: 2, unsure: 2 });
	} finally {
		console.warn = warn;
	}
	expect(reads).toBe(1);
	expect(effectsOf("b")).toEqual([{ type: GREEN_SCREEN_EFFECT, color: SCREEN_GREEN }]);
});

test("a clip deleted while its picture is read, or one it does not work on, gets nothing and no Undo step", async () => {
	const result = await addEffectToClips({
		editor, elements: [ref("a")], effectType: GREEN_SCREEN_EFFECT,
		guess: async () => {
			editor.timeline.updateTracks({ ...editor.scenes.getActiveScene().tracks, main: { ...editor.scenes.getActiveScene().tracks.main, elements: [] } });
			return "#10c040";
		},
	});
	expect(result).toEqual({ added: 0, unsure: 0 });
	expect(editor.command.canUndo()).toBe(false);
	expect(await addEffectToClips({ editor, elements: [ref("gone")], effectType: "blur" })).toEqual({ added: 0, unsure: 0 });
});

test("picking waits for the clip's picture at the playhead, and lets go when it is cancelled or cannot be read", async () => {
	editor.timeline.addClipEffects({ elements: [ref("b")], effectType: GREEN_SCREEN_EFFECT });
	const effectId = clips()[1].effects?.[0].id ?? "";
	const picture = { width: 1, height: 1, data: new Uint8ClampedArray(4) } as ImageData;
	let at = -1;
	// The playhead is off the clip: it moves to the clip's start.
	expect(await startKeyColorPick(editor, { clip: ref("b"), effectId, read: async (args) => { at = args.at; return picture; } })).toBe("ready");
	expect(at).toBe(clips()[1].startTime);
	expect(useKeyColorPick.getState().pick?.picture).toBe(picture);
	stopKeyColorPick();

	const cancelled = startKeyColorPick(editor, { clip: ref("b"), effectId, read: async () => { stopKeyColorPick(); return picture; } });
	expect(await cancelled).toBe("cancelled");
	expect(useKeyColorPick.getState().pick).toBeNull();

	const warn = console.warn;
	console.warn = () => {};
	try {
		expect(await startKeyColorPick(editor, { clip: ref("b"), effectId, read: async () => { throw new Error("no picture"); } })).toBe("failed");
	} finally {
		console.warn = warn;
	}
	expect(useKeyColorPick.getState().pick).toBeNull();
});
