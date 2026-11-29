import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

afterEach(() => EditorCore.reset());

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
