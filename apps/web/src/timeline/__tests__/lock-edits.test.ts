import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import type { ElementRef } from "@/timeline";
import { fixture, getHost, t, video } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");

let editor: InstanceType<typeof EditorCore>;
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
	host.tracks = { overlay: [], main: { ...host.tracks.main, elements: [video("bg", 0, 4), video("next", 4, 4)] }, audio: [] };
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

test("a locked clip keeps its sound and look: mute and hide leave it, and its effects are not changed", () => {
	editor.timeline.toggleElementsMuted({ elements: [bg, next] });
	editor.timeline.toggleElementsVisibility({ elements: [bg, next] });
	expect([clip(bg)?.params.muted, (clip(bg) as { hidden?: boolean }).hidden]).toEqual([undefined, undefined]);
	expect(clip(next)?.params.muted ?? (clip(next) as { muted?: boolean }).muted).toBeTruthy();
	expect((clip(next) as { hidden?: boolean }).hidden).toBe(true);
});
