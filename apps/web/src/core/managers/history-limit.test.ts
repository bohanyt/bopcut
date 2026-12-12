import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { TProject } from "@/project/types";
import { fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { MAX_UNDO_STEPS } = await import("./commands");
const { UpdateElementsCommand } = await import("@/commands");

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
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
const boxStart = (editor: Editor) => Number(getHost(editor.scenes.getScenes()).tracks.overlay.flatMap((track): readonly { id: string; startTime: number }[] => track.elements).find((element) => element.id === "box")!.startTime);
/** Moves the graphic to `seconds`: one Undo step each. */
const move = (editor: Editor, seconds: number) =>
	editor.timeline.updateElements({ updates: [{ trackId: "t-gfx", elementId: "box", patch: { startTime: t(seconds) } }] });

afterEach(() => EditorCore.reset());

describe("the Undo history's length (#1438)", () => {
	test("keeps the newest steps only; an Undo past them says older steps are not kept", () => {
		const editor = setup();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			// The graphic starts at 1 s; step n moves it to 10 + n s, 205 steps in all.
			for (let step = 1; step <= MAX_UNDO_STEPS + 5; step++) move(editor, 10 + step);
			let undone = 0;
			while (editor.command.canUndo()) {
				editor.command.undo();
				undone++;
			}
			expect(undone).toBe(MAX_UNDO_STEPS);
			// Back to before the oldest kept step (the 6th, from 15 s), not to the start.
			expect(boxStart(editor)).toBe(Number(t(15)));
			expect(info).not.toHaveBeenCalled();
			editor.command.undo();
			expect(info.mock.calls.map(([message, options]) => [message, (options as { id?: string } | undefined)?.id])).toEqual([
				["Undo goes back 200 steps; older changes can't be undone.", "history-older-steps"],
			]);
			expect(editor.command.hasDroppedSteps()).toBe(true);
			expect(boxStart(editor)).toBe(Number(t(15)));
			// Redo still goes all the way forward.
			while (editor.command.canRedo()) editor.command.redo();
			expect(boxStart(editor)).toBe(Number(t(MAX_UNDO_STEPS + 15)));
		} finally {
			info.mockRestore();
		}
	});

	test("within the limit, an Undo with nothing left says nothing; a cleared history forgets the dropped steps", () => {
		const editor = setup();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			move(editor, 2);
			editor.command.undo();
			editor.command.undo();
			expect(boxStart(editor)).toBe(Number(t(1)));
			for (let step = 1; step <= MAX_UNDO_STEPS + 1; step++) move(editor, 10 + step);
			editor.command.clear();
			editor.command.undo();
			expect(info).not.toHaveBeenCalled();
		} finally {
			info.mockRestore();
		}
	});

	test("exactly the limit drops nothing; an Undo past it says nothing", () => {
		const editor = setup();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			for (let step = 1; step <= MAX_UNDO_STEPS; step++) move(editor, 10 + step);
			while (editor.command.canUndo()) editor.command.undo();
			expect(boxStart(editor)).toBe(Number(t(1)));
			editor.command.undo();
			expect(info).not.toHaveBeenCalled();
			expect(editor.command.hasDroppedSteps()).toBe(false);
		} finally {
			info.mockRestore();
		}
	});

	test("steps added as already made (a drag's commit) are held to the limit too", () => {
		const editor = setup();
		for (let step = 1; step <= MAX_UNDO_STEPS + 5; step++) {
			// Added to Undo as it is made, as a drag's commit does.
			const command = new UpdateElementsCommand({ updates: [{ trackId: "t-gfx", elementId: "box", patch: { startTime: t(10 + step) } }] });
			editor.command.push({ command, apply: () => command.execute() });
		}
		let undone = 0;
		while (editor.command.canUndo()) {
			editor.command.undo();
			undone++;
		}
		expect(undone).toBe(MAX_UNDO_STEPS);
		expect(editor.command.hasDroppedSteps()).toBe(true);
	});
});
