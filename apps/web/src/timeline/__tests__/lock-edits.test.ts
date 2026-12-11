import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { ElementRef } from "@/timeline";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { getBrowserTranslator } = await import("@/i18n/browser");

let editor: ReturnType<typeof EditorCore.getInstance>;
const bg: ElementRef = { trackId: "t-main", elementId: "bg" };
const next: ElementRef = { trackId: "t-main", elementId: "next" };
const clip = (ref: ElementRef) => editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element;
const keyframe = (ref: ElementRef, keyframeId: string) => ({ ...ref, propertyPath: "opacity" as const, time: t(1), value: 0.5, keyframeId });

beforeEach(() => {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks = { overlay: [{ id: "over", name: "Over", type: "video", hidden: false, muted: false, elements: [video("top", 0, 2)] } as never], main: { ...host.tracks.main, elements: [video("bg", 0, 4), video("next", 4, 4)] }, audio: [] };
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes,
			currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	// Both clips get a keyframe, then the first is locked.
	editor.timeline.upsertKeyframes({ keyframes: [keyframe(bg, "kb"), keyframe(next, "kn")] });
	editor.timeline.setElementsLocked({ elements: [bg], locked: true });
});
afterEach(() => EditorCore.reset());

test("a locked clip keeps its keyframes and effects; the unlocked one beside it changes", () => {
	const lockedBefore = JSON.stringify({ animations: clip(bg)?.animations, effects: (clip(bg) as { effects?: unknown }).effects });
	expect(clip(bg)?.locked).toBe(true);
	editor.timeline.upsertKeyframes({ keyframes: [{ ...keyframe(bg, "kb2"), time: t(2) }, { ...keyframe(next, "kn2"), time: t(2) }] });
	editor.timeline.retimeKeyframe({ ...bg, propertyPath: "opacity", keyframeId: "kb", time: t(3) });
	editor.timeline.removeKeyframes({ keyframes: [{ ...bg, propertyPath: "opacity", keyframeId: "kb" }, { ...next, propertyPath: "opacity", keyframeId: "kn" }] });
	editor.timeline.addClipEffects({ elements: [bg, next], effectType: "blur" });
	expect(editor.timeline.addClipEffect({ ...bg, effectType: "blur" })).toBe("");
	expect(JSON.stringify({ animations: clip(bg)?.animations, effects: (clip(bg) as { effects?: unknown }).effects })).toBe(lockedBefore);
	const unlocked = JSON.stringify(clip(next)?.animations);
	expect(unlocked).toContain("kn2");
	expect(unlocked).not.toContain("\"kn\"");
	expect((clip(next) as { effects?: unknown[] }).effects).toHaveLength(1);
});

test("a locked clip keeps its sound and look: mute and hide leave it", () => {
	editor.timeline.toggleElementsMuted({ elements: [bg, next] });
	editor.timeline.toggleElementsVisibility({ elements: [bg, next] });
	expect([clip(bg)?.params.muted, (clip(bg) as { hidden?: boolean }).hidden]).toEqual([undefined, undefined]);
	expect(clip(next)?.params.muted ?? (clip(next) as { muted?: boolean }).muted).toBeTruthy();
	expect((clip(next) as { hidden?: boolean }).hidden).toBe(true);
});

test("a locked clip keeps the effects it has: remove, toggle, reorder and new values leave them", () => {
	editor.timeline.setElementsLocked({ elements: [bg], locked: false });
	const blur = editor.timeline.addClipEffect({ ...bg, effectType: "blur" });
	editor.timeline.addClipEffect({ ...bg, effectType: "blur" });
	editor.timeline.setElementsLocked({ elements: [bg], locked: true });
	const effects = () => JSON.stringify((clip(bg) as { effects?: unknown }).effects);
	const before = effects();
	editor.timeline.toggleClipEffect({ ...bg, effectId: blur });
	editor.timeline.updateClipEffectParams({ ...bg, effectId: blur, params: { intensity: 99 } as never });
	editor.timeline.reorderClipEffects({ ...bg, fromIndex: 0, toIndex: 1 });
	editor.timeline.removeClipEffect({ ...bg, effectId: blur });
	expect(effects()).toBe(before);
});

test("the notice counts locked clips, not the keyframes asked for", () => {
	editor.timeline.setElementsLocked({ elements: [bg], locked: false });
	editor.timeline.upsertKeyframes({ keyframes: [{ ...keyframe(bg, "kb2"), time: t(2) }] });
	editor.timeline.setElementsLocked({ elements: [bg], locked: true });
	const info = spyOn(toast, "info");
	try {
		editor.timeline.removeKeyframes({ keyframes: ["kb", "kb2"].map((keyframeId) => ({ ...bg, propertyPath: "opacity" as const, keyframeId })) });
		expect(info).toHaveBeenCalledTimes(1);
		expect(info.mock.calls[0]?.[0]).toBe(getBrowserTranslator()("timeline.lockedClips", { count: 1 }));
	} finally {
		info.mockRestore();
	}
});

test("a previewed edit counts locked clips too, not the updates for them", () => {
	const info = spyOn(toast, "info");
	try {
		editor.timeline.previewElements({ updates: [{ ...bg, updates: { name: "a" } }, { ...bg, updates: { name: "b" } }] });
		expect(info).toHaveBeenCalledTimes(1);
		expect(info.mock.calls[0]?.[0]).toBe(getBrowserTranslator()("timeline.lockedClips", { count: 1 }));
	} finally {
		editor.timeline.discardPreview();
		info.mockRestore();
	}
});

test("a track with a locked clip is not deleted; once unlocked it is", () => {
	const top: ElementRef = { trackId: "over", elementId: "top" };
	const hasTrack = () => editor.scenes.getActiveScene().tracks.overlay.some(({ id }) => id === "over");
	editor.timeline.setElementsLocked({ elements: [top], locked: true });
	editor.timeline.removeTrack({ trackId: "over" });
	expect(hasTrack()).toBe(true);
	editor.timeline.setElementsLocked({ elements: [top], locked: false });
	editor.timeline.removeTrack({ trackId: "over" });
	expect(hasTrack()).toBe(false);
});

test("the sound is not recovered while its separated clip is locked", () => {
	editor.media.setAssets({ assets: [{ id: "media-next", name: "next", type: "video", hasAudio: true }] as never });
	const separated = () => editor.scenes.getActiveScene().tracks.audio.flatMap((track) => track.elements.map((element) => ({ trackId: track.id, elementId: element.id })));
	editor.timeline.toggleSourceAudioSeparation(next);
	const [audio] = separated();
	expect(audio).toBeDefined();
	editor.timeline.setElementsLocked({ elements: [audio as ElementRef], locked: true });
	editor.timeline.toggleSourceAudioSeparation(next);
	expect(separated()).toEqual([audio as ElementRef]);
	editor.timeline.setElementsLocked({ elements: [audio as ElementRef], locked: false });
	editor.timeline.toggleSourceAudioSeparation(next);
	expect(separated()).toEqual([]);
});
