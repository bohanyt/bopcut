import { afterEach, describe, expect, mock, test } from "bun:test";
import type { TProject } from "@/project/types";
import type { TScene, TimelineElement } from "@/timeline/types";
import { audio, fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { applyOps } from "./ops";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	getHost(scenes).tracks.audio.push({ id: "t-vo", name: "Voice", type: "audio", muted: false, elements: [audio("take1", 0, 4), audio("take2", 4, 6)] });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
type Editor = ReturnType<typeof setup>;

const take = (editor: Editor, id: string) => getHost(editor.scenes.getScenes()).tracks.audio.find((track) => track.id === "t-vo")!.elements.find((element) => element.id === id) as TimelineElement;
/** Another tab's change, taken in as live sync does: no Undo step of this tab. */
function fromOtherTab(editor: Editor, elementId: string, field: string, to: unknown) {
	const current = take(editor, elementId) as unknown as Record<string, unknown>;
	const from = field.startsWith("params.") ? (current.params as Record<string, unknown>)[field.slice(7)] : current[field];
	const { scenes } = applyOps(editor.scenes.getScenes(), [{ op: "element.set", sceneId: "main", trackId: "t-vo", elementId, field, from, to }]);
	editor.scenes.setScenes({ scenes });
	editor.command.noteExternalChange();
}

afterEach(() => EditorCore.reset());

describe("undo with live sync", () => {
	test("takes back only this tab's change; another tab's later change stays, also through redo", () => {
		const editor = setup();
		editor.timeline.updateElements({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] });
		fromOtherTab(editor, "take2", "params.volume", -9);
		fromOtherTab(editor, "take1", "name", "Intro take");
		editor.command.undo();
		expect([take(editor, "take1").startTime, take(editor, "take1").name, take(editor, "take2").params.volume]).toEqual([t(0), "Intro take", -9]);
		editor.command.redo();
		expect([take(editor, "take1").startTime, take(editor, "take1").name, take(editor, "take2").params.volume]).toEqual([t(1), "Intro take", -9]);
		editor.command.undo();
		expect(take(editor, "take1").startTime).toBe(t(0));
	});

	test("a field another tab changed since keeps their value", () => {
		const editor = setup();
		editor.timeline.updateElements({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] });
		fromOtherTab(editor, "take1", "startTime", t(7));
		editor.command.undo();
		expect(take(editor, "take1").startTime).toBe(t(7));
		expect(editor.command.canUndo()).toBe(false);
		expect(editor.command.canRedo()).toBe(true);
	});

	test("a clip this tab deleted comes back where it was, even after another tab's change", () => {
		const editor = setup();
		editor.timeline.deleteElements({ elements: [{ trackId: "t-vo", elementId: "take1" }] });
		fromOtherTab(editor, "take2", "params.volume", -3);
		editor.command.undo();
		const ids = getHost(editor.scenes.getScenes()).tracks.audio.find((track) => track.id === "t-vo")!.elements.map((element) => element.id);
		expect(ids).toEqual(["take1", "take2"]);
		expect(take(editor, "take2").params.volume).toBe(-3);
	});

	test("without changes from other tabs, undo works as before", () => {
		const editor = setup();
		editor.timeline.updateElements({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] });
		editor.command.undo();
		expect(take(editor, "take1").startTime).toBe(t(0));
		editor.command.redo();
		expect(take(editor, "take1").startTime).toBe(t(1));
	});
});
