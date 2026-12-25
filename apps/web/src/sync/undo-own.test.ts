import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { Bookmark, TScene, TimelineElement } from "@/timeline/types";
import { audio, fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { toast } from "sonner";
import { applyOps } from "./ops";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");
const { AddMediaAssetCommand, BatchCommand, InsertElementCommand, RemoveMediaAssetCommand, UpdateElementsCommand, UpdateProjectSettingsCommand } = await import("@/commands");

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

	test("a canvas drag's step takes back only the drag; a clip another tab added since stays, also through redo", () => {
		const editor = setup();
		// A drag on the canvas or a handle: shown as a preview, then committed as one step.
		editor.timeline.previewElementUpdates({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { params: { ...take(editor, "take1").params, volume: -3 } } }] });
		editor.timeline.commitPreview();
		expect(editor.command.canUndo()).toBe(true);
		fromOtherTab(editor, "take2", "params.volume", -9);
		const added = audio("take3", 10, 2);
		const { scenes } = applyOps(editor.scenes.getScenes(), [{ op: "element.add", sceneId: "main", trackId: "t-vo", element: added, index: 2 }]);
		editor.scenes.setScenes({ scenes });
		editor.command.noteExternalChange();
		const state = () => [take(editor, "take1").params.volume, take(editor, "take2").params.volume, take(editor, "take3")?.id];
		editor.command.undo();
		expect(state()).toEqual([audio("take1", 0, 4).params.volume, -9, "take3"]);
		editor.command.redo();
		expect(state()).toEqual([-3, -9, "take3"]);
	});

	test("Undo of a clip on a new track leaves the track for the clip another tab put there since", () => {
		const editor = setup();
		const old = new Set(getHost(editor.scenes.getScenes()).tracks.audio.map(({ id }) => id));
		editor.timeline.insertElement({ element: audio("mine", 0, 2) as never, placement: { mode: "auto", trackType: "audio" } as never });
		const added = () => getHost(editor.scenes.getScenes()).tracks.audio.find(({ id }) => !old.has(id));
		const { scenes, conflicts } = applyOps(editor.scenes.getScenes(), [{ op: "element.add", sceneId: "main", trackId: added()!.id, element: audio("theirs", 5, 2) }]);
		expect(conflicts).toEqual([]);
		editor.scenes.setScenes({ scenes });
		editor.command.noteExternalChange();
		editor.command.undo();
		expect(added()?.elements.map(({ id }) => id)).toEqual(["theirs"]);
	});

	test("a committed drag ends its gesture with the preview already gone, so nothing sees the old tracks again", () => {
		const editor = setup();
		const seen: boolean[] = [];
		editor.timeline.beginPreviewGesture(() => { seen.push(editor.timeline.isPreviewActive()); });
		editor.timeline.previewElementUpdates({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { params: { ...take(editor, "take1").params, volume: -3 } } }] });
		editor.timeline.commitPreview();
		expect(seen).toEqual([false]);
		expect(take(editor, "take1").params.volume).toBe(-3);
	});

	test("a field another tab changed since keeps their value", () => {
		const editor = setup();
		editor.timeline.updateElements({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] });
		fromOtherTab(editor, "take1", "startTime", t(7));
		editor.command.undo();
		expect(take(editor, "take1").startTime).toBe(t(7));
		expect(editor.command.canUndo()).toBe(false);
		expect(editor.command.canRedo()).toBe(true);
		// Redo moves only this step's own change too: their value stays.
		editor.command.redo();
		expect(take(editor, "take1").startTime).toBe(t(7));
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

	test("undo and redo after another tab's change bring back the step's selection, without a clip that tab removed", () => {
		const editor = setup();
		const ref = (elementId: string) => ({ trackId: "t-vo", elementId });
		editor.selection.applySelectionPatch({ patch: { selectedElements: [ref("take1"), ref("take2")] } });
		editor.timeline.deleteElements({ elements: [ref("take1")] });
		const after = editor.selection.getSnapshot().selectedElements;
		expect(after.some((entry) => entry.elementId === "take1")).toBe(false);
		// Another tab removes take2.
		const { scenes } = applyOps(editor.scenes.getScenes(), [{ op: "element.remove", sceneId: "main", trackId: "t-vo", elementId: "take2", element: take(editor, "take2") }]);
		editor.scenes.setScenes({ scenes });
		editor.command.noteExternalChange();
		editor.command.undo();
		expect(take(editor, "take1")).toBeDefined();
		expect(editor.selection.getSnapshot().selectedElements).toEqual([ref("take1")]);
		editor.command.redo();
		expect(take(editor, "take1")).toBeUndefined();
		expect(editor.selection.getSnapshot().selectedElements).toEqual([]);
	});

	test("after such a redo, Undo brings back the selection from just before the redo, as after a whole redo", () => {
		const editor = setup();
		const ref = (elementId: string) => ({ trackId: "t-vo", elementId });
		editor.selection.applySelectionPatch({ patch: { selectedElements: [ref("take1"), ref("take2")] } });
		editor.timeline.deleteElements({ elements: [ref("take1")] });
		fromOtherTab(editor, "take2", "params.volume", -9);
		editor.command.undo();
		expect(editor.selection.getSnapshot().selectedElements).toEqual([ref("take1"), ref("take2")]);
		editor.selection.applySelectionPatch({ patch: { selectedElements: [ref("take2")] } });
		editor.command.redo();
		editor.command.undo();
		expect(editor.selection.getSnapshot().selectedElements).toEqual([ref("take2")]);
	});

	test("a selected key or mask point another tab removed does not come back with the selection", () => {
		const editor = setup();
		const key = { trackId: "t-vo", elementId: "take2", propertyPath: "params.volume", keyframeId: "gone" } as never;
		const points = { trackId: "t-vo", elementId: "take2", maskId: "gone", pointIds: ["p1"] };
		editor.selection.applySelectionPatch({ patch: { selectedKeyframes: [key], keyframeSelectionAnchor: key, selectedMaskPoints: points } });
		editor.timeline.deleteElements({ elements: [{ trackId: "t-vo", elementId: "take1" }] });
		fromOtherTab(editor, "take2", "params.volume", -9);
		editor.command.undo();
		const after = editor.selection.getSnapshot();
		expect([after.selectedKeyframes, after.keyframeSelectionAnchor, after.selectedMaskPoints]).toEqual([[], null, null]);
	});

	test("a step of another scene than the open one leaves the open scene's selection as it is", () => {
		const editor = setup();
		const main = editor.scenes.getScenes()[0];
		// A second scene with the same ids (as a test fixture can have): its clips must not be selected for main's step.
		editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), { ...main, id: "cut", name: "cut", isMain: false }], activeSceneId: "main" });
		const ref = (elementId: string) => ({ trackId: "t-vo", elementId });
		editor.selection.applySelectionPatch({ patch: { selectedElements: [ref("take1"), ref("take2")] } });
		editor.timeline.deleteElements({ elements: [ref("take1")] });
		editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: "cut" });
		editor.selection.applySelectionPatch({ patch: { selectedElements: [ref("take2")] } });
		fromOtherTab(editor, "take2", "params.volume", -9);
		editor.command.undo();
		expect(editor.selection.getSnapshot().selectedElements).toEqual([ref("take2")]);
	});

	test("undoing a note change keeps another writer's change to a different note (#1427)", () => {
		const editor = setup();
		const a = { id: "a", time: t(1), note: "a", author: "agent", review: "open" } as Bookmark;
		const b = { id: "b", time: t(2), note: "b", author: "agent" } as Bookmark;
		const notes = () => editor.scenes.getScenes().find((scene) => scene.id === "main")!.bookmarks;
		editor.scenes.setScenes({ scenes: editor.scenes.getScenes().map((scene) => (scene.id === "main" ? { ...scene, bookmarks: [a, b] } : scene)) });
		editor.scenes.updateBookmark({ time: a.time, bookmark: a, updates: { review: "kept", resolved: true } });
		// The agent's reply to b comes in from the server.
		const replied = { ...b, replies: [{ id: "r1", author: "agent", text: "done", createdAt: "2026-01-01T00:00:00.000Z" }] } as Bookmark;
		const { scenes } = applyOps(editor.scenes.getScenes(), [{ op: "scene.set", sceneId: "main", field: "bookmarks", from: notes(), to: [notes()[0], replied] }]);
		editor.scenes.setScenes({ scenes });
		editor.command.noteExternalChange();
		editor.command.undo();
		expect(notes()).toEqual([a, replied]);
	});

	test("undoing a note change another writer changed again since keeps theirs, and the person is told (#1427)", () => {
		const editor = setup();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			const a = { id: "a", time: t(1), note: "a", author: "agent" } as Bookmark;
			const notes = () => editor.scenes.getScenes().find((scene) => scene.id === "main")!.bookmarks;
			editor.scenes.setScenes({ scenes: editor.scenes.getScenes().map((scene) => (scene.id === "main" ? { ...scene, bookmarks: [a] } : scene)) });
			editor.scenes.updateBookmark({ time: a.time, bookmark: a, updates: { note: "mine" } });
			const theirs = { ...a, note: "theirs" } as Bookmark;
			const { scenes } = applyOps(editor.scenes.getScenes(), [{ op: "scene.set", sceneId: "main", field: "bookmarks", from: notes(), to: [theirs] }]);
			editor.scenes.setScenes({ scenes });
			editor.command.noteExternalChange();
			editor.command.undo();
			expect(notes()).toEqual([theirs]);
			expect(info).toHaveBeenCalledWith("Undone, except changes another tab made to the same items since");
			// A step that changed the text and the colour: the colour is undone, the text they changed stays.
			info.mockClear();
			editor.scenes.updateBookmark({ time: a.time, bookmark: notes()[0], updates: { note: "mine", color: "#ff0000" } });
			const later = { ...notes()[0], note: "theirs again" } as Bookmark;
			editor.scenes.setScenes({ scenes: applyOps(editor.scenes.getScenes(), [{ op: "scene.set", sceneId: "main", field: "bookmarks", from: notes(), to: [later] }]).scenes });
			editor.command.noteExternalChange();
			editor.command.undo();
			expect(notes()).toEqual([{ ...theirs, note: "theirs again" }]);
			expect(info).toHaveBeenCalledWith("Undone, except changes another tab made to the same items since");
		} finally {
			info.mockRestore();
		}
	});

	test("another tab's save of a different clip in the same Mix: Undo takes back this tab's change without a warning", () => {
		const editor = setup();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			editor.timeline.updateElements({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] });
			// Their save stamps the Mix's updatedAt too, as every save does.
			const main = editor.scenes.getScenes().find((scene) => scene.id === "main")!;
			const volume = take(editor, "take2").params.volume;
			const { scenes } = applyOps(editor.scenes.getScenes(), [
				{ op: "element.set", sceneId: "main", trackId: "t-vo", elementId: "take2", field: "params.volume", from: volume, to: -9 },
				{ op: "scene.set", sceneId: "main", field: "updatedAt", from: main.updatedAt, to: new Date(main.updatedAt.getTime() + 1000) },
			]);
			editor.scenes.setScenes({ scenes });
			editor.command.noteExternalChange();
			editor.command.undo();
			expect([take(editor, "take1").startTime, take(editor, "take2").params.volume]).toEqual([t(0), -9]);
			expect(info).not.toHaveBeenCalled();
		} finally {
			info.mockRestore();
		}
	});

	test("another tab's settings shown here leave a clip step's Undo as it was (whole, and still the last step)", () => {
		const editor = setup();
		const command = new UpdateElementsCommand({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] });
		editor.command.execute({ command });
		const current = editor.project.getActive().settings;
		editor.project.showStoredSettings({ id: "p", settings: { ...current, fps: { numerator: 60, denominator: 1 } }, was: current });
		expect(editor.command.undoIfLast(command)).toBe(true);
		expect(take(editor, "take1").startTime).toBe(t(0));
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 60, denominator: 1 });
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

describe("undo of media bin changes with live sync (#1502)", () => {
	const bin = (editor: Editor) => editor.media.getAssets().map((asset) => asset.id);
	const takes = (editor: Editor) => getHost(editor.scenes.getScenes()).tracks.audio.find((track) => track.id === "t-vo")!.elements.map((element) => element.id);
	/** The bin holds take1's media and `extra`; what is sent to storage is recorded as the asset's id, or null for a delete. */
	function withBin(editor: Editor, extra: string[] = []) {
		(editor.media as unknown as { assets: MediaAsset[] }).assets = ["media-take1", ...extra].map((id) => ({ id, name: id, type: "audio", file: new File([], `${id}.wav`) }) as MediaAsset);
		const persisted = spyOn(editor.media, "persistBinChange").mockImplementation(async () => {});
		return Object.assign(() => persisted.mock.calls.map(([{ asset }]) => asset?.id ?? null), { calls: persisted.mock.calls });
	}
	/** Another tab's new clip of `mediaId` on the voice track, taken in as live sync does. */
	function clipFromOtherTab(editor: Editor, id: string, mediaId: string) {
		const element = { ...audio(id, 12, 2), mediaId } as TimelineElement;
		const { scenes } = applyOps(editor.scenes.getScenes(), [{ op: "element.add", sceneId: "main", trackId: "t-vo", element }]);
		editor.scenes.setScenes({ scenes });
		editor.command.noteExternalChange();
	}

	test("a removed media item comes back to the bin with its clip after another tab's change; Redo takes both out again", () => {
		const editor = setup();
		const sent = withBin(editor);
		editor.command.execute({ command: new RemoveMediaAssetCommand({ projectId: "p", assetId: "media-take1" }) });
		expect([bin(editor), takes(editor)]).toEqual([[], ["take2"]]);
		fromOtherTab(editor, "take2", "params.volume", -3);
		editor.command.undo();
		expect([bin(editor), takes(editor)]).toEqual([["media-take1"], ["take1", "take2"]]);
		expect(take(editor, "take2").params.volume).toBe(-3);
		expect(sent()).toEqual([null, "media-take1"]);
		editor.command.redo();
		expect([bin(editor), takes(editor)]).toEqual([[], ["take2"]]);
		expect(sent()).toEqual([null, "media-take1", null]);
	});

	test("a delete still waiting for the save is not sent after that Undo", async () => {
		const editor = setup();
		const sent = withBin(editor);
		let stopped = false;
		spyOn(editor.save, "isRunning").mockReturnValue(true);
		spyOn(editor.save, "getCurrent").mockReturnValue({
			projectId: "p",
			isDirty: () => true,
			whenSaved: (_: unknown, signal?: AbortSignal) => new Promise((resolve) => signal?.addEventListener("abort", () => { stopped = true; resolve(null); })),
		} as never);
		editor.command.execute({ command: new RemoveMediaAssetCommand({ projectId: "p", assetId: "media-take1" }) });
		fromOtherTab(editor, "take2", "params.volume", -3);
		editor.command.undo();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(stopped).toBe(true);
		// Only the restore went out, uploading only if its bytes are not stored: the delete never did.
		expect(sent()).toEqual(["media-take1"]);
		expect(sent.calls[0][0].ifMissing).toBe(true);
		expect(bin(editor)).toEqual(["media-take1"]);
	});

	test("an import its step added leaves the bin on that Undo, and comes back on Redo", () => {
		const editor = setup();
		const sent = withBin(editor, ["media-new"]);
		editor.command.execute({ command: new BatchCommand([
			new AddMediaAssetCommand({ projectId: "p", assetId: "media-new", ratchetFps: false }),
			new UpdateElementsCommand({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] }),
		]) });
		fromOtherTab(editor, "take2", "params.volume", -3);
		editor.command.undo();
		expect([bin(editor), take(editor, "take1").startTime]).toEqual([["media-take1"], t(0)]);
		editor.command.redo();
		expect([bin(editor), take(editor, "take1").startTime]).toEqual([["media-take1", "media-new"], t(1)]);
		expect(sent()).toEqual([null, "media-new"]);
	});

	test("Redo leaves a media item in the bin while a clip another tab added since uses it", () => {
		const editor = setup();
		const sent = withBin(editor);
		editor.command.execute({ command: new RemoveMediaAssetCommand({ projectId: "p", assetId: "media-take1" }) });
		fromOtherTab(editor, "take2", "params.volume", -3);
		editor.command.undo();
		clipFromOtherTab(editor, "take3", "media-take1");
		editor.command.redo();
		expect([bin(editor), takes(editor)]).toEqual([["media-take1"], ["take2", "take3"]]);
		expect(sent()).toEqual([null, "media-take1"]);
	});

	test("an import a clip from another tab uses stays in the bin on that Undo", () => {
		const editor = setup();
		const sent = withBin(editor, ["media-new"]);
		editor.command.execute({ command: new BatchCommand([
			new AddMediaAssetCommand({ projectId: "p", assetId: "media-new", ratchetFps: false }),
			new UpdateElementsCommand({ updates: [{ trackId: "t-vo", elementId: "take1", patch: { startTime: t(1) } }] }),
		]) });
		clipFromOtherTab(editor, "take3", "media-new");
		editor.command.undo();
		expect([bin(editor), take(editor, "take1").startTime]).toEqual([["media-take1", "media-new"], t(0)]);
		editor.command.redo();
		expect(bin(editor)).toEqual(["media-take1", "media-new"]);
		expect(sent()).toEqual([]);
	});
});

describe("undo of project settings with live sync (#1529)", () => {
	const settings = (editor: Editor) => {
		const { fps, canvasSize } = editor.project.getActive().settings;
		return { fps, canvasSize };
	};
	const original = { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } };

	test("a frame rate and canvas change comes back after another tab's change; Redo sets it again", () => {
		const editor = setup();
		const changed = { fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } };
		void editor.project.updateSettings({ settings: changed });
		fromOtherTab(editor, "take2", "params.volume", -3);
		editor.command.undo();
		expect(settings(editor)).toEqual(original);
		expect(take(editor, "take2").params.volume).toBe(-3);
		editor.command.redo();
		expect(settings(editor)).toEqual(changed);
		editor.command.undo();
		expect(settings(editor)).toEqual(original);
	});

	test("a Mix's own canvas moves with the scenes, and its frame rate change with the project", () => {
		const editor = setup();
		const scenes = editor.scenes.getScenes();
		const main = scenes.find((scene) => scene.isMain)!;
		editor.scenes.setScenes({ scenes: [...scenes, { ...main, id: "cut", name: "cut", isMain: false }], activeSceneId: "cut" });
		const cut = () => editor.scenes.getScenes().find((scene) => scene.id === "cut")!.canvasSize;
		void editor.project.updateSettings({ settings: { fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } } });
		expect([settings(editor), cut()]).toEqual([{ ...original, fps: { numerator: 25, denominator: 1 } }, { width: 1080, height: 1920 }]);
		fromOtherTab(editor, "take2", "params.volume", -3);
		editor.command.undo();
		expect([settings(editor), cut()]).toEqual([original, undefined]);
		editor.command.redo();
		// The project's own canvas is never set to the Mix's.
		expect([settings(editor), cut()]).toEqual([{ ...original, fps: { numerator: 25, denominator: 1 } }, { width: 1080, height: 1920 }]);
	});

	test("a setting another tab changed since keeps their value, and the person is told; the rest comes back", () => {
		const editor = setup();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			void editor.project.updateSettings({ settings: { fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } } });
			// The other tab's frame rate, as live sync shows it.
			const current = editor.project.getActive().settings;
			editor.project.showStoredSettings({ id: "p", settings: { ...current, fps: { numerator: 60, denominator: 1 } }, was: current });
			editor.command.undo();
			expect(settings(editor)).toEqual({ fps: { numerator: 60, denominator: 1 }, canvasSize: original.canvasSize });
			expect(info).toHaveBeenCalledWith("Undone, except project settings another tab changed since");
			// Redo sets again only what this step still owns.
			info.mockClear();
			editor.command.redo();
			expect(settings(editor)).toEqual({ fps: { numerator: 60, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } });
			expect(info).toHaveBeenCalledWith("Redone, except project settings another tab changed since");
		} finally {
			info.mockRestore();
		}
	});

	/** The open project with an empty timeline in `sceneId` ("main", or a Mix "cut" without a frame of its own) and a 1280 × 720, 60 fps video in the bin. */
	function emptyTimeline(sceneId: "main" | "cut") {
		const editor = setup();
		const scenes = editor.scenes.getScenes();
		const main = scenes.find((scene) => scene.isMain)!;
		const empty = { ...main, tracks: { ...main.tracks, main: { ...main.tracks.main, elements: [] }, overlay: [], audio: [] } };
		editor.scenes.setScenes({
			scenes: sceneId === "main" ? scenes.map((scene) => (scene === main ? empty : scene)) : [...scenes, { ...empty, id: "cut", name: "cut", isMain: false }],
			activeSceneId: sceneId,
		});
		(editor.media as unknown as { assets: MediaAsset[] }).assets = [
			{ id: "m-clip", name: "clip", type: "video", width: 1280, height: 720, fps: 60, file: new File([], "clip.mp4") } as MediaAsset,
		];
		editor.command.execute({ command: new InsertElementCommand({
			element: { type: "video", mediaId: "m-clip", name: "clip", startTime: t(0), duration: t(2), trimStart: t(0), trimEnd: t(0) } as never,
			placement: { mode: "auto" },
		}) });
		const clips = () => editor.scenes.getScenes().find((scene) => scene.id === sceneId)!.tracks.main.elements.length;
		return { editor, clips };
	}

	test("the frame rate the first clip set, changed since by another tab, keeps theirs on Undo; its canvas comes back", () => {
		const { editor, clips } = emptyTimeline("main");
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			const current = editor.project.getActive().settings;
			editor.project.showStoredSettings({ id: "p", settings: { ...current, fps: { numerator: 25, denominator: 1 } }, was: current });
			editor.command.undo();
			expect([clips(), settings(editor)]).toEqual([0, { fps: { numerator: 25, denominator: 1 }, canvasSize: original.canvasSize }]);
			expect(info).toHaveBeenCalledWith("Undone, except project settings another tab changed since");
		} finally {
			info.mockRestore();
		}
	});

	test("a settings change inside a step of several changes keeps another tab's later value too", () => {
		const editor = setup();
		const info = spyOn(toast, "info").mockImplementation(() => 0);
		try {
			editor.command.execute({ command: new BatchCommand([new UpdateProjectSettingsCommand({ fps: { numerator: 25, denominator: 1 } })]) });
			const current = editor.project.getActive().settings;
			editor.project.showStoredSettings({ id: "p", settings: { ...current, fps: { numerator: 50, denominator: 1 } }, was: current });
			editor.command.undo();
			expect(settings(editor)).toEqual({ ...original, fps: { numerator: 50, denominator: 1 } });
		} finally {
			info.mockRestore();
		}
	});

	test("the first clip of a Mix gave it its own frame: an ordinary Undo leaves the Mix without one again, and Redo gives it back", () => {
		const { editor, clips } = emptyTimeline("cut");
		const cut = () => editor.scenes.getScenes().find((scene) => scene.id === "cut")!.canvasSize;
		expect([clips(), cut()]).toEqual([1, { width: 1280, height: 720 }]);
		editor.command.undo();
		expect([clips(), cut(), settings(editor)]).toEqual([0, undefined, original]);
		editor.command.redo();
		expect([clips(), cut(), settings(editor)]).toEqual([1, { width: 1280, height: 720 }, { ...original, fps: { numerator: 60, denominator: 1 } }]);
	});

	/** An empty Mix "cut" without a frame and a 4K video: its frame waits for the graphics to know their limits. */
	async function waitingFrame() {
		const graphics = await import("@/services/renderer/renderer-device");
		const listeners: (() => void)[] = [];
		const subscribe = spyOn(graphics.rendererDevice, "subscribe").mockImplementation((listener: () => void) => {
			listeners.push(listener);
			return () => {};
		});
		const limits = spyOn(graphics, "getRendererLimits").mockReturnValue({} as ReturnType<typeof graphics.getRendererLimits>);
		const editor = setup();
		const scenes = editor.scenes.getScenes();
		const main = scenes.find((scene) => scene.isMain)!;
		const empty = { ...main, tracks: { ...main.tracks, main: { ...main.tracks.main, elements: [] }, overlay: [], audio: [] } };
		editor.scenes.setScenes({ scenes: [...scenes, { ...empty, id: "cut", name: "cut", isMain: false }], activeSceneId: "cut" });
		(editor.media as unknown as { assets: MediaAsset[] }).assets = [
			{ id: "m-4k", name: "clip", type: "video", width: 3840, height: 2160, fps: 30, file: new File([], "clip.mp4") } as MediaAsset,
		];
		editor.command.execute({ command: new InsertElementCommand({
			element: { type: "video", mediaId: "m-4k", name: "clip", startTime: t(0), duration: t(2), trimStart: t(0), trimEnd: t(0) } as never,
			placement: { mode: "auto" },
		}) });
		const cut = () => editor.scenes.getScenes().find((scene) => scene.id === "cut")!;
		const land = () => {
			limits.mockReturnValue({ maxTextureDimension: 8192, maxSurfaceDimension: 8192 } as ReturnType<typeof graphics.getRendererLimits>);
			for (const listener of listeners.splice(0)) listener();
		};
		const restore = () => { subscribe.mockRestore(); limits.mockRestore(); };
		return { editor, cut, land, restore };
	}

	test("a frame the first clip gave its Mix once the graphics were ready goes with an Undo after another tab's change, and comes back on Redo", async () => {
		const { editor, cut, land, restore } = await waitingFrame();
		try {
			expect(cut().canvasSize).toBeUndefined();
			land();
			expect(cut().canvasSize).toEqual({ width: 3840, height: 2160 });
			editor.command.noteExternalChange();
			editor.command.undo();
			expect([cut().tracks.main.elements.length, cut().canvasSize]).toEqual([0, undefined]);
			editor.command.redo();
			expect([cut().tracks.main.elements.length, cut().canvasSize]).toEqual([1, { width: 3840, height: 2160 }]);
		} finally {
			restore();
		}
	});

	test("that frame comes back on a Redo after another tab's change, also after an ordinary Undo", async () => {
		const { editor, cut, land, restore } = await waitingFrame();
		try {
			land();
			editor.command.undo();
			expect([cut().tracks.main.elements.length, cut().canvasSize]).toEqual([0, undefined]);
			expect(editor.project.getActive().settings.originalCanvasSize).toBeUndefined();
			editor.command.noteExternalChange();
			editor.command.redo();
			expect([cut().tracks.main.elements.length, cut().canvasSize]).toEqual([1, { width: 3840, height: 2160 }]);
		} finally {
			restore();
		}
	});

	test("a Mix given a frame of its own while the size waited keeps it when the graphics are ready", async () => {
		const { editor, cut, land, restore } = await waitingFrame();
		try {
			const scenes = editor.scenes.getScenes();
			editor.scenes.setScenes({ scenes: scenes.map((scene) => scene.id === "cut" ? { ...scene, canvasSize: { width: 1080, height: 1920 } } : scene) });
			land();
			expect(cut().canvasSize).toEqual({ width: 1080, height: 1920 });
			expect(editor.project.getActive().settings.canvasSize).toEqual(original.canvasSize);
		} finally {
			restore();
		}
	});

	test("the first clip of a Mix gave it its own frame: Undo and Redo from another Mix leave the project's canvas alone", () => {
		const { editor, clips } = emptyTimeline("cut");
		const cut = () => editor.scenes.getScenes().find((scene) => scene.id === "cut")!.canvasSize;
		expect([clips(), cut(), settings(editor)]).toEqual([1, { width: 1280, height: 720 }, { ...original, fps: { numerator: 60, denominator: 1 } }]);
		editor.command.noteExternalChange();
		editor.scenes.setScenes({ scenes: editor.scenes.getScenes(), activeSceneId: "main" });
		editor.command.undo();
		expect([clips(), cut(), settings(editor)]).toEqual([0, undefined, original]);
		editor.command.redo();
		expect([clips(), cut(), settings(editor)]).toEqual([1, { width: 1280, height: 720 }, { ...original, fps: { numerator: 60, denominator: 1 } }]);
	});

	test("the project's canvas the first clip set comes back on the project while another Mix is open", () => {
		const { editor, clips } = emptyTimeline("main");
		const fromClip = { fps: { numerator: 60, denominator: 1 }, canvasSize: { width: 1280, height: 720 } };
		expect([clips(), settings(editor)]).toEqual([1, fromClip]);
		editor.command.noteExternalChange();
		const scenes = editor.scenes.getScenes();
		editor.scenes.setScenes({ scenes: [...scenes, { ...scenes.find((scene) => scene.isMain)!, id: "cut", name: "cut", isMain: false }], activeSceneId: "cut" });
		const cut = () => editor.scenes.getScenes().find((scene) => scene.id === "cut")!.canvasSize;
		editor.command.undo();
		expect([clips(), cut(), settings(editor)]).toEqual([0, undefined, original]);
		editor.command.redo();
		expect([clips(), cut(), settings(editor)]).toEqual([1, undefined, fromClip]);
	});

	test("the canvas and frame rate the first clip set come back with it after another tab's change; Redo sets them again", () => {
		const editor = setup();
		const empty = editor.scenes.getScenes().map((scene) => scene.isMain
			? { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: [] }, overlay: [], audio: [] } }
			: scene);
		editor.scenes.setScenes({ scenes: empty, activeSceneId: "main" });
		(editor.media as unknown as { assets: MediaAsset[] }).assets = [
			{ id: "m-clip", name: "clip", type: "video", width: 1280, height: 720, fps: 60, file: new File([], "clip.mp4") } as MediaAsset,
		];
		const clips = () => editor.scenes.getActiveScene().tracks.main.elements.length;
		editor.command.execute({ command: new InsertElementCommand({
			element: { type: "video", mediaId: "m-clip", name: "clip", startTime: t(0), duration: t(2), trimStart: t(0), trimEnd: t(0) } as never,
			placement: { mode: "auto" },
		}) });
		const fromClip = { fps: { numerator: 60, denominator: 1 }, canvasSize: { width: 1280, height: 720 } };
		expect([clips(), settings(editor)]).toEqual([1, fromClip]);
		editor.command.noteExternalChange();
		editor.command.undo();
		expect([clips(), settings(editor)]).toEqual([0, original]);
		editor.command.redo();
		expect([clips(), settings(editor)]).toEqual([1, fromClip]);
		editor.command.undo();
		expect([clips(), settings(editor)]).toEqual([0, original]);
	});
});
