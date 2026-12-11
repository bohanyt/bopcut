import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { exportStageText } = await import("@/export");

afterEach(() => EditorCore.reset());

test("an export's stages reach the editor; its first encoded frame ends the stage before the frames (#1443)", async () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	type Job = { onProgress?: (p: { progress: number; frame?: number }) => void; onStage?: (stage: { kind: string }) => void };
	spyOn(editor.renderer, "exportProject").mockImplementation((async ({ onProgress, onStage }: Job) => {
		onStage?.({ kind: "measuring-loudness" });
		onStage?.({ kind: "mixing-audio" });
		onProgress?.({ progress: 0.05 });
		onStage?.({ kind: "starting-encoding" });
		// The first frame, within the same percent.
		onProgress?.({ progress: 0.051, frame: 1 });
		onProgress?.({ progress: 0.5, frame: 100 });
		onStage?.({ kind: "finalizing" });
		onProgress?.({ progress: 1, frame: 200 });
		return { success: false, error: "x" };
	}) as never);
	const shown: (string | null)[] = [];
	const unsubscribe = editor.project.subscribe(() => {
		const { isExporting, stage, encoding } = editor.project.getExportState();
		if (isExporting) shown.push(stage?.kind ?? (encoding ? "encoding" : null));
	});
	try {
		await editor.project.export({ options: { format: "mp4", quality: "high" } });
	} finally {
		unsubscribe();
	}
	expect(shown).toEqual([null, "measuring-loudness", "mixing-audio", "mixing-audio", "starting-encoding", "encoding", "encoding", "finalizing", "finalizing"]);
	expect(editor.project.getExportState()).not.toHaveProperty("stage");
	expect(editor.project.getExportState()).not.toHaveProperty("encoding");
});

test("an export without audio is encoding from its first frame at 0%; a cancelled one keeps no stage (#1443)", async () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	type Job = { onProgress?: (p: { progress: number; frame?: number }) => void; onStage?: (stage: { kind: string }) => void };
	let atFirstFrame: unknown;
	spyOn(editor.renderer, "exportProject").mockImplementation((async ({ onProgress, onStage }: Job) => {
		onStage?.({ kind: "starting-encoding" });
		onProgress?.({ progress: 0, frame: 1 });
		atFirstFrame = editor.project.getExportState();
		return { success: false, cancelled: true };
	}) as never);
	await editor.project.export({ options: { format: "mp4", quality: "high", includeAudio: false } });
	expect(atFirstFrame).toMatchObject({ isExporting: true, progress: 0, encoding: true });
	expect(atFirstFrame).not.toHaveProperty("stage", expect.anything());
	expect(editor.project.getExportState()).toEqual({ isExporting: false, progress: 0, result: null });
});

test("an agent's export result says the stages in the same words as before", () => {
	expect([
		exportStageText({ kind: "checking-videos", checked: 3, total: 10 }),
		exportStageText({ kind: "measuring-loudness" }),
		exportStageText({ kind: "mixing-audio" }),
		exportStageText({ kind: "starting-encoding" }),
		exportStageText({ kind: "finalizing" }),
	]).toEqual(["checking video 3/10", "measuring loudness", "mixing audio", "starting encoding", "finalizing video"]);
});

test("an export's progress reaches the editor once per percent, not once per frame", async () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as never,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const shown: number[] = [];
	spyOn(editor.renderer, "exportProject").mockImplementation((async ({ onProgress }: { onProgress?: (p: { progress: number }) => void }) => {
		// 9000 frames: five minutes at 30 fps.
		for (let frame = 1; frame <= 9000; frame++) onProgress?.({ progress: frame / 9000 });
		return { success: false, error: "x" };
	}) as never);
	let notified = 0;
	const unsubscribe = editor.project.subscribe(() => {
		notified++;
		shown.push(Math.floor(editor.project.getExportState().progress * 100));
	});
	try {
		await editor.project.export({ options: { format: "mp4", quality: "high" } });
	} finally {
		unsubscribe();
	}
	// Start, 100 percent steps, end.
	expect(notified).toBeLessThanOrEqual(102);
	expect(new Set(shown).size).toBe(101);
	expect(shown.at(-1)).toBe(100);
});
