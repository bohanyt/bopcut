// Changing a track's sound effects (#1689): heard while they are dragged, saved as one Undo step.
import { beforeEach, expect, test } from "bun:test";
import { EditorCore } from "@/core";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

let editor: ReturnType<typeof EditorCore.getInstance>;
beforeEach(() => {
	EditorCore.reset();
	editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = fixture();
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
});
const main = () => editor.scenes.getActiveScene().tracks.main;
const change = (params: Record<string, number | boolean>) => editor.timeline.previewTrackAudio({ trackId: main().id, params });

test("a drag shows its settings without saving them, then saves them as one Undo step", () => {
	const saved = main();
	change({ compOn: true });
	change({ compThreshold: -20 });
	change({ compThreshold: -30 });
	expect(main()).toBe(saved);
	expect(editor.timeline.getPreviewTracks()?.main.audioFx).toEqual({ compOn: true, compThreshold: -30 });
	editor.timeline.commitPreview();
	expect([main().audioFx, main().elements, editor.timeline.isPreviewActive()]).toEqual([{ compOn: true, compThreshold: -30 }, saved.elements, false]);
	change({ compRatio: 8 });
	editor.timeline.commitPreview();
	expect(main().audioFx).toEqual({ compOn: true, compThreshold: -30, compRatio: 8 });
	editor.command.undo();
	expect(main().audioFx).toEqual({ compOn: true, compThreshold: -30 });
	editor.command.undo();
	expect([main().audioFx, editor.command.canUndo()]).toEqual([undefined, false]);
	editor.command.redo();
	expect(main().audioFx).toEqual({ compOn: true, compThreshold: -30 });
});

test("a cancelled change leaves nothing, and a locked track, a text track or a missing one takes none", () => {
	change({ compOn: true });
	editor.timeline.discardPreview();
	expect([editor.timeline.isPreviewActive(), main().audioFx, editor.command.canUndo()]).toEqual([false, undefined, false]);
	const { tracks } = editor.scenes.getActiveScene();
	editor.timeline.updateTracks({ ...tracks, main: { ...tracks.main, locked: true } });
	const textTrack = tracks.overlay.find(({ type }) => type === "text");
	expect([change({ compOn: true }), textTrack && editor.timeline.previewTrackAudio({ trackId: textTrack.id, params: {} }), editor.timeline.previewTrackAudio({ trackId: "gone", params: {} })]).toEqual([false, false, false]);
	expect(editor.timeline.isPreviewActive()).toBe(false);
});
