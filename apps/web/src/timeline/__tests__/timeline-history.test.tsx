import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { getKeyframeById } from "@/animation";
import { EditorCore } from "@/core";
import { useEditorActions } from "@/actions/use-editor-actions";
import { useKeybindingsListener } from "@/actions/use-keybindings";
import { fixture, getHost, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import { BASE_TIMELINE_PIXELS_PER_SECOND as pps } from "@/timeline/scale";
import { useTimelineResize } from "@/timeline/hooks/use-timeline-resize";
import { DragDropController, type DragDropConfig } from "@/timeline/controllers/drag-drop-controller";
import { insertCaptionChunksAsTextTrack } from "@/subtitles/insert";
import { parseSubtitleFile } from "@/subtitles/parse";
import type { MediaAsset } from "@/media/types";
import * as mediaProcessing from "@/media/processing";
import { usePasteMedia } from "@/media/use-paste-media";
import { storageService } from "@/services/storage/service";
import type { DragEvent as ReactDragEvent } from "react";

const fps = { numerator: 30, denominator: 1 };
let dom: Window;
let root: Root;
let editor: EditorCore;
let scenes: ReturnType<typeof fixture>;
let restoreGlobals: () => void;
let cleanup: (() => void)[];
beforeEach(async () => {
	dom = new Window();
	const globals = {
		window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node,
		Element: dom.Element, HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement,
		IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
		cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
	};
	const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	restoreGlobals = () => {
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	};
	for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	EditorCore.reset();
	editor = EditorCore.createRenderOnly();
	editor.audio.dispose();
	scenes = fixture();
	cleanup = [];
	const { createRoot } = await import("react-dom/client");
	root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
	try {
		for (const end of cleanup) end();
		await act(async () => root.unmount());
		EditorCore.reset();
		await dom.close();
	} finally { restoreGlobals(); }
});
function start() {
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(10), createdAt: date, updatedAt: date },
		settings: { fps, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
}
function tracks() { return editor.scenes.getActiveScene().tracks; }
function main(...elements: ReturnType<typeof video>[]) {
	const host = getHost(scenes);
	host.tracks = { ...host.tracks, overlay: [], audio: [], main: { ...host.tracks.main, elements } };
}
function Shortcuts() {
	useEditorActions();
	useKeybindingsListener();
	return null;
}

test.each([
	["keeps an explicit frame rate chosen during the probe", "edit", 24],
	["auto-raises after that frame rate edit is undone", "undo", 60],
	["keeps a frame rate edit redone during the probe", "redo", 24],
	["keeps a new explicit choice of the original frame rate", "reselect", 30],
	["auto-raises when Undo and Redo restore the starting edit", "restore", 60],
] as const)("a paste %s", async (_description, change, expectedNumerator) => {
	main();
	start();
	const chosen = { numerator: 24, denominator: 1 };
	if (change === "restore") await editor.project.updateSettings({ settings: { fps: chosen } });
	const probing = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const inserted = Promise.withResolvers<void>();
	const process = spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => {
		probing.resolve();
		await finish.promise;
		return { file: new File(["test video"], file.name), name: file.name, type: "video", fps: 60, duration: 2 };
	});
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue();
	const remove = spyOn(storageService, "deleteMediaAsset").mockResolvedValue();
	const stored = spyOn(storageService, "hasStoredMediaAsset").mockResolvedValue(false);
	const unsubscribe = editor.timeline.subscribe(() => {
		if (tracks().main.elements.length) inserted.resolve();
	});
	cleanup.push(() => { finish.resolve(); unsubscribe(); process.mockRestore(); save.mockRestore(); remove.mockRestore(); stored.mockRestore(); });
	function PasteMedia() {
		usePasteMedia();
		return null;
	}
	await act(async () => { root.render(<PasteMedia />); });
	const transfer = new dom.DataTransfer();
	transfer.items.add(new dom.File(["test video"], "clip.mp4", { type: "video/mp4" }));
	dom.dispatchEvent(new dom.ClipboardEvent("paste", { clipboardData: transfer, cancelable: true }));
	await probing.promise;
	await act(async () => {
		if (change !== "restore") await editor.project.updateSettings({ settings: { fps: chosen } });
		if (change === "undo" || change === "redo" || change === "restore") editor.command.undo();
		if (change === "redo" || change === "restore") editor.command.redo();
		if (change === "reselect") await editor.project.updateSettings({ settings: { fps } });
	});
	finish.resolve();
	await inserted.promise;
	const expectedFps = { numerator: expectedNumerator, denominator: 1 };
	expect(editor.project.getActive().settings.fps).toEqual(expectedFps);
	await act(async () => editor.command.undo());
	await editor.media.settleBinWrites("p");
	expect(tracks().main.elements).toHaveLength(0);
	expect(editor.project.getActive().settings.fps).toEqual(expectedFps);
	await act(async () => editor.command.redo());
	await editor.media.settleBinWrites("p");
	expect(tracks().main.elements).toHaveLength(1);
	expect(editor.project.getActive().settings.fps).toEqual(expectedFps);
});

test("Media finds a file chosen again by its name, size and modification time", () => {
	start();
	const when = 1_700_000_000_000;
	const file = new window.File(["twelve bytes"], "take.wav", { lastModified: when });
	const asset = { id: "take", name: "Take", type: "audio", file, duration: 2 } as MediaAsset;
	editor.media.setAssets({ assets: [asset] });
	expect(editor.media.findImportedFile(file)).toBe(asset);
	expect(editor.media.findImportedFile(new window.File(["twelve bytes"], "take.wav", { lastModified: when }))).toBe(asset);
	// Edited since (another time or size), or another name: a different file.
	expect(editor.media.findImportedFile(new window.File(["twelve bytes"], "take.wav", { lastModified: when + 1 }))).toBeUndefined();
	expect(editor.media.findImportedFile(new window.File(["thirteen bytes"], "take.wav", { lastModified: when }))).toBeUndefined();
	expect(editor.media.findImportedFile(new window.File(["twelve bytes"], "take 2.wav", { lastModified: when }))).toBeUndefined();
	// Without a modification time, only the very same file matches.
	const undated = (name: string) => ({ name, size: 12, lastModified: 0 }) as File;
	editor.media.setAssets({ assets: [{ ...asset, id: "undated", file: undated("a.wav") }] });
	expect(editor.media.findImportedFile(undated("a.wav"))).toBeUndefined();
});

test("Media finds a GIF chosen again in the video it was converted to", () => {
	start();
	const when = 1_700_000_000_000;
	const converted = { id: "loop", name: "loop.mp4", type: "video", duration: 1, file: new window.File(["converted video"], "loop.mp4", { type: "video/mp4" }), importedFrom: { name: "loop.gif", size: 3, lastModified: when } } as MediaAsset;
	editor.media.setAssets({ assets: [converted] });
	expect(editor.media.findImportedFile(new window.File(["GIF"], "loop.gif", { type: "image/gif", lastModified: when }))).toBe(converted);
	expect(editor.media.findImportedFile(new window.File(["GIF"], "loop.gif", { type: "image/gif", lastModified: when + 1 }))).toBeUndefined();
	expect(editor.media.findImportedFile(new window.File(["GIF!"], "loop.gif", { type: "image/gif", lastModified: when }))).toBeUndefined();
});

test("a GIF converted before conversions recorded their GIF is reused when it converts to the same bytes", async () => {
	start();
	const when = 1_700_000_000_000;
	const videoFile = (bytes: string) => new window.File([bytes], "loop.mp4", { type: "video/mp4" });
	const earlier = { id: "loop", name: "loop.mp4", type: "video", duration: 1, file: videoFile("converted video") } as MediaAsset;
	const other = { id: "other", name: "other.mp4", type: "video", duration: 1, file: videoFile("converted VIDEO") } as MediaAsset;
	editor.media.setAssets({ assets: [other, earlier] });
	const gif = (lastModified: number) => new window.File(["GIF"], "loop.gif", { type: "image/gif", lastModified });
	let convertsTo = "converted video";
	const process = spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => ({
		name: "loop.mp4", type: "video", duration: 1, file: videoFile(convertsTo),
		importedFrom: { name: file.name, size: file.size, lastModified: file.lastModified },
	}));
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue();
	const record = spyOn(storageService, "setMediaImportedFrom").mockResolvedValue();
	const promote = spyOn(storageService, "promoteMediaAssets").mockResolvedValue();
	cleanup.push(() => { process.mockRestore(); save.mockRestore(); record.mockRestore(); promote.mockRestore(); });
	const session = editor.media.startImport();
	if (!session) throw new Error("no import session");
	const projectId = session.projectId;
	const results: Array<{ id?: string; reused: boolean }> = [];
	const onFile = ({ asset, reused }: { asset: MediaAsset | null; reused: boolean }) => { results.push({ id: asset?.id, reused }); };

	// The same conversion is in Media already: it is reused, and now knows its GIF.
	const importedFrom = { name: "loop.gif", size: 3, lastModified: when };
	await editor.media.importFiles({ session, files: [gif(when)], onFile });
	expect(results).toEqual([{ id: "loop", reused: true }]);
	expect(save).not.toHaveBeenCalled();
	expect(record).toHaveBeenCalledWith({ projectId, id: "loop", importedFrom });
	expect(editor.media.getAssets()).toEqual([other, { ...earlier, importedFrom }]);

	// Chosen again, it is found without converting.
	process.mockClear();
	await editor.media.importFiles({ session, files: [gif(when)], onFile });
	expect(process).not.toHaveBeenCalled();
	expect(results[1]).toEqual({ id: "loop", reused: true });

	// A GIF whose conversion comes out differently is a new asset, also at the same size.
	convertsTo = "converted v1deo";
	await editor.media.importFiles({ session, files: [gif(when + 1)], onFile });
	expect(save).toHaveBeenCalledTimes(1);
	expect(results[2].reused).toBe(false);
	expect(editor.media.getAssets()).toHaveLength(3);
	expect(record).toHaveBeenCalledTimes(1);
});

test("Ctrl+V in a text field after copying a clip types nothing; other text still pastes", async () => {
	main(video("bg", 0, 10));
	start();
	const paste = spyOn(editor.clipboard, "paste");
	cleanup.push(() => paste.mockRestore());
	function PasteMedia() {
		usePasteMedia();
		return null;
	}
	await act(async () => { root.render(<PasteMedia />); });
	const field = document.body.appendChild(document.createElement("input"));
	field.focus();
	const pasteText = (text: string) => {
		const transfer = new dom.DataTransfer();
		transfer.setData("text/plain", text);
		const event = new dom.ClipboardEvent("paste", { clipboardData: transfer, cancelable: true, bubbles: true });
		field.dispatchEvent(event as unknown as Event);
		return event.defaultPrevented;
	};
	const { CLIPS_CLIPBOARD_MARKER } = await import("@/core/managers/clipboard-manager");
	// The browser's own paste is cancelled, so the field never shows "bopencut:copied-clips".
	expect(pasteText(CLIPS_CLIPBOARD_MARKER)).toBe(true);
	expect(paste).not.toHaveBeenCalled();
	expect(pasteText("Hello World")).toBe(false);
	expect(tracks().main.elements.map((element) => element.id)).toEqual(["bg"]);
});

test("a pasted file already in Media is placed from there, and Undo leaves it in Media", async () => {
	main();
	start();
	const existing = { id: "existing", name: "clip.mp4", type: "video", duration: 2, file: new dom.File(["test video"], "clip.mp4", { type: "video/mp4", lastModified: 1_700_000_000_000 }) } as unknown as MediaAsset;
	editor.media.setAssets({ assets: [existing] });
	const process = spyOn(mediaProcessing, "processMediaFile");
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue();
	const inserted = Promise.withResolvers<void>();
	const unsubscribe = editor.timeline.subscribe(() => {
		if (tracks().main.elements.length) inserted.resolve();
	});
	cleanup.push(() => { unsubscribe(); process.mockRestore(); save.mockRestore(); });
	function PasteMedia() {
		usePasteMedia();
		return null;
	}
	await act(async () => { root.render(<PasteMedia />); });
	const transfer = new dom.DataTransfer();
	// The same file chosen again: another File object with the same name, size and modification time.
	transfer.items.add(new dom.File(["test video"], "clip.mp4", { type: "video/mp4", lastModified: 1_700_000_000_000 }));
	dom.dispatchEvent(new dom.ClipboardEvent("paste", { clipboardData: transfer, cancelable: true }));
	await inserted.promise;
	expect(process).not.toHaveBeenCalled();
	expect(save).not.toHaveBeenCalled();
	expect(tracks().main.elements.map((element) => "mediaId" in element && element.mediaId)).toEqual(["existing"]);
	await act(async () => editor.command.undo());
	await editor.media.settleBinWrites("p");
	expect(tracks().main.elements).toHaveLength(0);
	expect(editor.media.getAssets()).toEqual([existing]);
	expect(editor.command.canUndo()).toBe(false);
});

test("Ctrl+V pastes what was copied last: the clips, or an image copied after them; nothing under a menu", async () => {
	main(video("bg", 0, 2));
	start();
	const { useKeybindingsStore } = await import("@/actions/keybindings-store");
	editor.media.setAssets({ assets: [{ id: "media-bg", name: "bg", type: "video", duration: 10, file: new dom.File(["bg"], "bg.mp4") } as unknown as MediaAsset] });
	let copied = "";
	Object.defineProperty(dom.navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
	const process = spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => ({ file, name: file.name, type: "image", width: 10, height: 10 }));
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue();
	const stored = spyOn(storageService, "hasStoredMediaAsset").mockResolvedValue(false);
	cleanup.push(() => { process.mockRestore(); save.mockRestore(); stored.mockRestore(); useKeybindingsStore.setState({ overlayDepth: 0 }); });
	function Page() {
		usePasteMedia();
		return <Shortcuts />;
	}
	await act(async () => { root.render(<Page />); });
	// As the browser does it: the paste event follows the key press, unless the page took the key.
	const ctrlV = async (fill: (transfer: InstanceType<typeof dom.DataTransfer>) => void) => {
		const key = new dom.KeyboardEvent("keydown", { key: "v", code: "KeyV", ctrlKey: true, bubbles: true, cancelable: true });
		await act(async () => { dom.document.body.dispatchEvent(key); });
		if (key.defaultPrevented) return;
		const transfer = new dom.DataTransfer();
		fill(transfer);
		await act(async () => { dom.dispatchEvent(new dom.ClipboardEvent("paste", { clipboardData: transfer, cancelable: true })); });
		await dom.happyDOM.waitUntilComplete();
		await act(async () => {});
	};
	const names = () => [...tracks().overlay, tracks().main].flatMap((track) => track.elements.map(({ name }) => name)).sort();
	editor.selection.setSelectedElements({ elements: [{ trackId: tracks().main.id, elementId: "bg" }] });
	await act(async () => { editor.clipboard.copy(); });
	await act(async () => { editor.playback.seek({ time: t(5) }); });
	await ctrlV((transfer) => transfer.setData("text/plain", copied));
	expect(names()).toEqual(["bg", "bg"]);
	const picture = (transfer: InstanceType<typeof dom.DataTransfer>) => { transfer.items.add(new dom.File(["picture"], "picture.png", { type: "image/png" })); };
	useKeybindingsStore.setState({ overlayDepth: 1 });
	await ctrlV(picture);
	expect(names()).toEqual(["bg", "bg"]);
	useKeybindingsStore.setState({ overlayDepth: 0 });
	await ctrlV(picture);
	expect(names()).toEqual(["bg", "bg", "picture.png"]);
});

test("a paste that is ready after another scene was opened stays in Media", async () => {
	main();
	scenes.push(scene("other", { overlay: [], main: { ...getHost(scenes).tracks.main, id: "other-main" }, audio: [] }));
	start();
	const probing = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const process = spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => {
		probing.resolve();
		await finish.promise;
		return { file, name: file.name, type: "video", duration: 2 };
	});
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue();
	const stored = spyOn(storageService, "hasStoredMediaAsset").mockResolvedValue(false);
	cleanup.push(() => { process.mockRestore(); save.mockRestore(); stored.mockRestore(); });
	function PasteMedia() {
		usePasteMedia();
		return null;
	}
	await act(async () => { root.render(<PasteMedia />); });
	const transfer = new dom.DataTransfer();
	transfer.items.add(new dom.File(["test video"], "clip.mp4", { type: "video/mp4" }));
	dom.dispatchEvent(new dom.ClipboardEvent("paste", { clipboardData: transfer, cancelable: true }));
	await probing.promise;
	const before = JSON.stringify(scenes.map(({ tracks: each }) => each));
	await act(async () => { await editor.scenes.switchToScene({ sceneId: "other" }); });
	finish.resolve();
	await dom.happyDOM.waitUntilComplete();
	await act(async () => {});
	expect(editor.media.getAssets().map(({ name }) => name)).toEqual(["clip.mp4"]);
	expect(JSON.stringify(editor.scenes.getScenes().map(({ tracks: each }) => each))).toBe(before);
});

test("a dropped file already in Media is placed from there instead of imported again", async () => {
	main(video("bg", 0, 10));
	start();
	const file = new window.File(["same bytes"], "dragged.mp4", { lastModified: 1_700_000_000_000 });
	const existing = { id: "existing", name: "dragged.mp4", type: "video", file, duration: 2 } as MediaAsset;
	const imports: string[] = [];
	const config: DragDropConfig = {
		zoomLevel: 1, getContainerEl: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }) as HTMLDivElement,
		getHeaderEl: () => null, getTracksScrollEl: () => null, getActiveProjectFps: () => fps,
		startMediaImport: () => editor.media.startImport(),
		getSceneId: () => editor.scenes.getActiveSceneOrNull()?.id ?? null,
		getSceneTracks: tracks,
		getCurrentPlayheadTime: () => editor.playback.getCurrentTime(), getMediaAssets: () => [existing],
		dragSource: editor.timeline.dragSource,
		importMediaFile: async ({ file: imported }) => { imports.push(imported.name); return null; },
		findImportedMedia: (dropped) => (dropped.name === existing.file.name && dropped.size === existing.file.size && dropped.lastModified === existing.file.lastModified ? existing : undefined),
		executeCommand: (command) => { editor.command.execute({ command }); },
		insertElement: (args) => editor.timeline.insertElement(args),
		addClipEffect: (args) => editor.timeline.addClipEffect(args),
	};
	const controller = new DragDropController({ configRef: { current: config } });
	cleanup.push(() => controller.destroy());
	const again = new window.File(["same bytes"], "dragged.mp4", { lastModified: 1_700_000_000_000 });
	const other = new window.File(["other"], "other.mp4", { lastModified: 1_700_000_000_000 });
	controller.onDrop({ preventDefault() {}, clientX: 12 * pps, clientY: 30, dataTransfer: { files: [again, other], types: ["Files"] } } as unknown as ReactDragEvent);
	await dom.happyDOM.waitUntilComplete();
	await act(async () => {});
	const { overlay, main: mainTrack, audio } = tracks();
	const placed = [...overlay, mainTrack, ...audio].flatMap((track) => track.elements as readonly { mediaId?: string }[]).filter((element) => element.mediaId === "existing");
	expect(placed).toHaveLength(1);
	expect(imports).toEqual(["other.mp4"]);
});

test("undoing an unrelated project setting keeps an FPS change from a later import", async () => {
	start();
	await editor.project.updateSettings({ settings: { background: { type: "color", color: "#ffffff" } } });
	editor.project.ratchetFpsForImportedMedia({ importedAssets: [{ type: "video", fps: 60 }] });
	editor.command.undo();
	expect(editor.project.getActive().settings).toMatchObject({
		background: { type: "color", color: "#000000" }, fps: { numerator: 60, denominator: 1 },
	});
});

async function press(key: string) {
	await act(async () => document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
}

test("Ctrl+Z and Ctrl+Y work while a popover is open, other shortcuts do not, and a modal blocks all", async () => {
	main(video("a", 0, 2), video("b", 2, 2));
	start();
	const { useKeybindingsStore } = await import("@/actions/keybindings-store");
	await act(async () => { root.render(<Shortcuts />); });
	const ctrl = (key: string) => act(async () => {
		document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
	});
	const ids = () => tracks().main.elements.map((element) => element.id);
	await act(async () => editor.timeline.deleteElements({ elements: [{ trackId: tracks().main.id, elementId: "a" }] }));
	expect(ids()).toEqual(["b"]);
	await act(async () => useKeybindingsStore.getState().openOverlay("notes-popover"));
	cleanup.push(() => useKeybindingsStore.getState().closeOverlay("notes-popover"));
	try {
		await ctrl("z");
		expect(ids()).toEqual(["a", "b"]);
		await ctrl("y");
		expect(ids()).toEqual(["b"]);
		// Split stays off under the popover.
		await act(async () => editor.playback.seek({ time: t(3) }));
		await press("s");
		expect(ids()).toEqual(["b"]);
		// Under a modal dialog (its overlay is open) nothing runs.
		const modal = document.body.appendChild(document.createElement("div"));
		modal.setAttribute("data-modal-overlay", "");
		modal.setAttribute("data-state", "open");
		await ctrl("z");
		expect(ids()).toEqual(["b"]);
		modal.remove();
		await ctrl("z");
		expect(ids()).toEqual(["a", "b"]);
	} finally {
		useKeybindingsStore.getState().closeOverlay("notes-popover");
	}
});

test.each([false, true])("left trim previews the first Main clip anchored at zero with ripple %s", async (ripple) => {
	const clip = video("first", 0, 2);
	clip.animations = { opacity: { keys: [
		{ id: "surviving", time: t(1.5), value: 0.5, segmentToNext: "linear", tangentMode: "flat" },
	] } };
	const next = video("next", 2, 2);
	main(clip, next);
	start();
	editor.command.isRippleEnabled = ripple;
	const before = tracks();
	function TrimHandle() {
		const { handleResizeStart } = useTimelineResize({ zoomLevel: 1 });
		return <button onMouseDown={(event) => handleResizeStart({
			event, element: clip, track: before.main, side: "left",
		})}>Trim</button>;
	}
	await act(async () => { root.render(<TrimHandle />); });
	await act(async () => {
		document.querySelector("button")!.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
		document.dispatchEvent(new window.MouseEvent("mousemove", { clientX: pps }));
	});
	const preview = editor.timeline.getPreviewTracks()!;
	expect(tracks()).toBe(before);
	expect(editor.command.canUndo()).toBe(false);
	await act(async () => { document.dispatchEvent(new window.MouseEvent("mouseup", { clientX: pps })); });
	const after = tracks();
	const trimmed = (state: typeof before) => {
		const { startTime, duration, trimStart, animations } = state.main.elements[0];
		const key = getKeyframeById({ animations, propertyPath: "opacity", keyframeId: "surviving" });
		return [startTime, duration, trimStart, key?.time];
	};
	expect(trimmed(preview)).toEqual(trimmed(after));
	expect(trimmed(after)).toEqual([t(0), t(1), t(1), t(0.5)]);
	expect(preview.main.elements[1]).toEqual(after.main.elements[1]);
	expect(after.main.elements[1]).toEqual({ ...next, startTime: t(ripple ? 1 : 2) });
	await act(async () => editor.command.undo());
	expect(tracks()).toEqual(before);
	expect(editor.command.canUndo()).toBe(false);
	await act(async () => editor.command.redo());
	expect(tracks()).toEqual(after);
});

test.each(["w", "s", "e", "q"])("%s preserves the one-frame minimum for an off-grid subtitle", async (key) => {
	main();
	start();
	const captions = parseSubtitleFile({ fileName: "cue.srt", input: "1\n00:00:00,020 --> 00:00:01,020\nCue\n" }).captions;
	const trackId = insertCaptionChunksAsTextTrack({ editor, captions });
	editor.command.clear();
	const clip = tracks().overlay[0].elements[0];
	expect(clip.startTime).toBe(t(0.02));
	await act(async () => { root.render(<Shortcuts />); });
	await act(async () => {
		editor.selection.setSelectedElements({ elements: [{ trackId: trackId!, elementId: clip.id }] });
		editor.playback.seek({ time: key === "q" ? t(1) : t(1/30) });
	});
	const before = tracks();
	await press(key);
	expect(tracks()).toBe(before);
	expect(editor.command.canUndo()).toBe(false);
});

test("deleting a track retires its selected clip refs before the next Delete", async () => {
	start();
	await act(async () => { root.render(<Shortcuts />); });
	const ref = { trackId: "t-text", elementId: "title" };
	await act(async () => editor.selection.setSelectedElements({ elements: [ref] }));
	const before = tracks();
	await act(async () => editor.timeline.removeTrack({ trackId: ref.trackId }));
	const after = tracks();
	expect(editor.selection.getSelectedElements()).toEqual([]);
	await press("Delete");
	await act(async () => editor.command.undo());
	expect({ restored: tracks().overlay.some((track) => track.id === ref.trackId), selection: editor.selection.getSelectedElements() })
		.toEqual({ restored: true, selection: [ref] });
	expect(tracks()).toEqual(before);
	expect(editor.command.canUndo()).toBe(false);
	await act(async () => editor.command.redo());
	expect(tracks()).toEqual(after);
	expect(editor.selection.getSelectedElements()).toEqual([]);
});

test("Mute track on a text track is not an Undo step", () => {
	start();
	const before = tracks();
	editor.timeline.toggleTrackMute({ trackId: "t-text" });
	expect(tracks()).toEqual(before);
	expect(editor.command.canUndo()).toBe(false);
});

test("deleting a missing clip adds no Undo step", () => {
	start();
	const before = tracks();
	editor.timeline.deleteElements({ elements: [{ trackId: "t-text", elementId: "missing" }] });
	expect(tracks()).toBe(before);
	expect(editor.command.canUndo()).toBe(false);
});

test("Hide track on an audio track is not an Undo step", () => {
	start();
	const before = tracks();
	editor.timeline.toggleTrackVisibility({ trackId: "t-music" });
	expect(tracks()).toEqual(before);
	expect(editor.command.canUndo()).toBe(false);
});

test.each(["scene switch", "project switch", "scene switch between files"] as const)("timeline file import respects the edit boundary for %s", async (scenario) => {
	main(video("bg", 0, 10));
	const other = scene("other", { ...fixture()[0].tracks, overlay: [], audio: [], main: { ...fixture()[0].tracks.main, elements: [video("other-bg", 0, 10)] } });
	scenes.push(other);
	start();
	const file = new window.File([], "dragged.mp4");
	const media = { id: "import-1", name: file.name, type: "video", file, duration: 2 } as MediaAsset;
	const secondFile = new window.File([], "second.mp4");
	const secondMedia = { ...media, id: "import-2", name: secondFile.name, file: secondFile };
	const assets: MediaAsset[] = [];
	const pending = new Map<string, (asset: MediaAsset) => void>();
	const config: DragDropConfig = {
		zoomLevel: 1, getContainerEl: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }) as HTMLDivElement,
		getHeaderEl: () => null, getTracksScrollEl: () => null, getActiveProjectFps: () => fps,
		startMediaImport: () => editor.media.startImport(),
		getSceneId: () => editor.scenes.getActiveSceneOrNull()?.id ?? null,
		getSceneTracks: tracks,
		getCurrentPlayheadTime: () => editor.playback.getCurrentTime(), getMediaAssets: () => assets,
		dragSource: editor.timeline.dragSource, importMediaFile: async ({ file }) => new Promise<MediaAsset>((resolve) => { pending.set(file.name, resolve); }),
		executeCommand: (command) => { editor.command.execute({ command }); },
		insertElement: (args) => editor.timeline.insertElement(args),
		addClipEffect: (args) => editor.timeline.addClipEffect(args),
	};
	const controller = new DragDropController({ configRef: { current: config } });
	cleanup.push(() => controller.destroy());
	const multiple = scenario === "scene switch between files";
	controller.onDrop({ preventDefault() {}, clientX: 12 * pps, clientY: 30, dataTransfer: { files: multiple ? [file, secondFile] : [file], types: ["Files"] } } as unknown as ReactDragEvent);
	await dom.happyDOM.waitUntilComplete();
	expect(pending.get(file.name)).toBeFunction();
	const complete = async (asset: MediaAsset) => {
		assets.push(asset);
		await act(async () => pending.get(asset.name)!(asset));
	};
	if (multiple) {
		await complete(media);
		const { overlay, main, audio } = tracks();
		const names = [...overlay, main, ...audio].flatMap((track) => track.elements.map(({ name }) => name));
		expect(names).toContain(file.name);
		expect(pending.get(secondFile.name)).toBeFunction();
	}
	const sourceTracks = tracks();
	if (scenario === "project switch") {
		const prior = editor.project.getActive();
		editor.project.setActiveProject({ project: { ...prior, metadata: { ...prior.metadata, id: "other-project" } } });
	}
	await editor.scenes.switchToScene({ sceneId: "other" });
	const destinationTracks = tracks();
	await complete(multiple ? secondMedia : media);
	expect(tracks()).toBe(destinationTracks);
	expect(getHost(editor.scenes.getScenes()).tracks).toBe(sourceTracks);
	expect(editor.command.canUndo()).toBe(multiple);
});

test("Undo of keyboard keyframe deletion restores the keyframe selection", async () => {
	const clip = video("a", 0, 5);
	clip.params.opacity = 1;
	clip.animations = { opacity: { keys: [
		{ id: "first", time: t(1), value: 0.5, segmentToNext: "linear", tangentMode: "flat" },
		{ id: "second", time: t(2), value: 1, segmentToNext: "linear", tangentMode: "flat" },
	] } };
	main(clip);
	start();
	await act(async () => { root.render(<Shortcuts />); });
	const ref = { trackId: tracks().main.id, elementId: clip.id, propertyPath: "opacity", keyframeId: "first" };
	await act(async () => {
		editor.selection.setSelectedElements({ elements: [{ trackId: ref.trackId, elementId: ref.elementId }] });
		editor.selection.setSelectedKeyframes({ keyframes: [ref], anchorKeyframe: ref });
	});
	const first = () => getKeyframeById({ animations: tracks().main.elements[0].animations, propertyPath: "opacity", keyframeId: "first" });
	expect(first()?.time).toBe(t(1));
	await press("Delete");
	expect(first()).toBeNull();
	expect(editor.selection.getSelectedKeyframes()).toEqual([]);
	await act(async () => editor.command.undo());
	expect(first()?.time).toBe(t(1));
	expect(editor.selection.getSelectedKeyframes()).toEqual([ref]);
	expect(editor.selection.getSnapshot().keyframeSelectionAnchor).toEqual(ref);
	expect(editor.command.canUndo()).toBe(false);
	await act(async () => editor.command.redo());
	expect(first()).toBeNull();
	expect(editor.selection.getSnapshot().keyframeSelectionAnchor).toBeNull();
});
