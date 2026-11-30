import { expect, test } from "bun:test";

const read = async (file: string) => (await Bun.file(new URL(file, import.meta.url)).text()).replace(/\r\n/g, "\n");

test("the preview's right-click actions and panning have visible controls for touch screens", async () => {
	const toolbar = await read("./components/toolbar.tsx");
	// A menu with what the right-click menu has: grouping, snapshots, overlays.
	for (const label of ["preview.groupShortcut", "preview.ungroupShortcut", "preview.saveSnapshot", "preview.copySnapshot"]) {
		expect(toolbar).toContain(`{t("${label}")}`);
	}
	expect(toolbar).toContain("<DropdownMenuCheckboxItem");
	expect(toolbar).toContain("<PreviewMoreMenu overlayControls={overlayControls} onOverlayVisibilityChange={onOverlayVisibilityChange} />");
	// The hand tool shows only while zoomed in, and pans with the main button or one finger.
	expect(toolbar).toContain("if (!canPan) return null;");
	const viewport = await read("./components/preview-viewport.tsx");
	expect(viewport).toContain("const panButton = event.button === MIDDLE_MOUSE_BUTTON || (handTool && event.button === 0);");
	expect(viewport).toContain("if (zoom <= 1) setHandTool(false);");
	// The snapshot actions are shared with the right-click menu.
	expect(await read("./components/context-menu.tsx")).toContain("const { copy: handleCopySnapshot, save: handleSaveSnapshot } = usePreviewSnapshotActions();");
	expect(await read("./components/index.tsx")).toContain("overlayControls={overlayControls}\n\t\t\t\t\tonOverlayVisibilityChange={onOverlayVisibilityChange}");
});
