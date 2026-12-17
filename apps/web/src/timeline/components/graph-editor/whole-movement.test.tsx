import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ElementAnimations, PropertyRule } from "@/animation/types";
import type { SceneTracks } from "@/timeline";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import { TICKS_PER_SECOND } from "@/wasm";
import { resolveGraphEditorSelectionState } from "./session";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { WholeMovement } = await import("./whole-movement");

function view(seconds: number[], chosen: number, rule?: PropertyRule): string {
	const tracks = fixture()[0].tracks as SceneTracks;
	const clip = tracks.main.elements[0];
	clip.animations = { "transform.scaleX": { keys: seconds.map((time, index) => ({ id: `k${index}`, time: (time * TICKS_PER_SECOND) as never, value: 1 + (index % 2) / 2, segmentToNext: "linear", tangentMode: "flat" })), ...(rule && { rule }) } } as ElementAnimations;
	const state = resolveGraphEditorSelectionState({ tracks, selectedKeyframes: [{ trackId: tracks.main.id, elementId: clip.id, propertyPath: "transform.scaleX", keyframeId: `k${chosen}` }], preferredComponentKey: null });
	EditorCore.reset();
	const html = renderToStaticMarkup(<LocaleProvider initialLocale="id"><WholeMovement state={state} /></LocaleProvider>);
	EditorCore.reset();
	return html;
}

test("the graph editor shows the whole movement with the piece that is shaped, when there is more than that piece", () => {
	expect(view([0, 1], 0)).toBe("");
	const three = view([0, 1, 2], 1);
	expect(three).toContain('aria-label="Bergerak antara 100% dan 150%"');
	const clipSeconds = fixture()[0].tracks.main.elements[0].duration / TICKS_PER_SECOND;
	expect(three).toContain(`left:${(1 / clipSeconds) * 100}%;right:calc(100% - ${(2 / clipSeconds) * 100}%)`);
	expect(view([0, 1], 0, { kind: "loop", mode: "mirror" })).toContain('aria-label="Berulang tiap 2 dtk, antara 100% dan 150%"');
});
