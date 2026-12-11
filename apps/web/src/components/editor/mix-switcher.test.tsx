import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { LocaleProvider } = await import("@/i18n/provider");
const { buildNewProject } = await import("@/project/create");
const { CopyMixCommand } = await import("@/commands/scene");
const { scene, video } = await import("@/timeline/__tests__/compound-fixtures");
const { MixSwitcher, aspectLabel, copyName } = await import("./mix-switcher");

const WIDE = { width: 1920, height: 1080 };
const restore: Array<() => void> = [];
afterEach(() => {
	for (const undo of restore.splice(0)) undo();
	EditorCore.reset();
});
const render = (node: ReactNode, locale: "en" | "id" = "en") => renderToStaticMarkup(<LocaleProvider initialLocale={locale}>{node}</LocaleProvider>);
const tracks = () => ({
	overlay: [],
	main: { id: `track-${Math.random()}`, name: "Main Track", type: "video" as const, muted: false, hidden: false, elements: [video("wide", 0, 4)] },
	audio: [],
});

function editorWithMain() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const markDirty = spyOn(editor.save, "markDirty").mockImplementation(() => {});
	restore.push(() => markDirty.mockRestore());
	const project = buildNewProject({ name: "Mixes" });
	editor.project.setActiveProject({ project: { ...project, settings: { ...project.settings, canvasSize: WIDE } } });
	editor.scenes.setScenes({ scenes: [{ ...scene("main", tracks()), name: "Main cut", isMain: true }], activeSceneId: "main" });
	return editor;
}

test("aspect labels and copy names", () => {
	expect(aspectLabel({ width: 1080, height: 1920 })).toBe("9:16");
	expect(aspectLabel({ width: 1279, height: 720 })).toBe("1279 × 720");
	const scenes = [scene("a", tracks(), { name: "Short (copy)" }), scene("b", tracks(), { name: "Short (copy) 2" })];
	expect(copyName("Short (copy)", scenes)).toBe("Short (copy) 3");
	expect(copyName("Hook (copy)", scenes)).toBe("Hook (copy)");
});

test("the header shows the open Mix's aspect ratio, and its name once there are several", async () => {
	const editor = editorWithMain();
	let markup = render(<MixSwitcher />);
	expect(markup).toContain('aria-label="Scenes, frame and project settings: Main cut, 16:9"');
	expect(markup).toContain("16:9");
	// One scene: its name is only in the button's label, not shown.
	expect(markup).not.toContain(">Main cut<");

	// Duplicate: a copy with its own frame, one Undo step.
	const command = new CopyMixCommand("main", "Main cut (copy)");
	editor.command.execute({ command });
	const copy = editor.scenes.getScenes().find(({ id }) => id === command.getMixId())!;
	expect(copy).toMatchObject({ name: "Main cut (copy)", isMain: false, canvasSize: WIDE });
	expect(copy.tracks.main.elements[0].id).not.toBe("wide");
	await editor.scenes.switchToScene({ sceneId: copy.id });
	markup = render(<MixSwitcher />, "id");
	expect(markup).toContain('aria-label="Scene, frame, dan pengaturan proyek: Main cut (copy), 16:9"');
	expect(markup).toContain(">Main cut (copy)<");

	editor.command.undo();
	expect(editor.scenes.getScenes().map(({ id }) => id)).toEqual(["main"]);
	expect(editor.scenes.getActiveScene().id).toBe("main");
	editor.command.redo();
	expect(editor.scenes.getScenes().map(({ id }) => id)).toEqual(["main", copy.id]);
});
