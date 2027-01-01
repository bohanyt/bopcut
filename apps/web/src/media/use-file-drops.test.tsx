import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { EditorCore } from "@/core";
import * as mediaProcessing from "@/media/processing";
import { usePreviewFileDrop, useRefuseStrayFiles } from "@/media/use-file-drops";
import { storageService } from "@/services/storage/service";
import { fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";

let dom: Window;
let root: Root;
let editor: EditorCore;
let restoreGlobals: () => void;
let mocks: { mockRestore(): void }[];
beforeEach(async () => {
	dom = new Window();
	const globals = {
		window: dom, document: dom.document, navigator: dom.navigator, Node: dom.Node, Element: dom.Element,
		HTMLElement: dom.HTMLElement, HTMLInputElement: dom.HTMLInputElement,
		requestAnimationFrame: (then: () => void) => setTimeout(then, 0), IS_REACT_ACT_ENVIRONMENT: true,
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
	const scenes = fixture();
	const host = getHost(scenes);
	host.tracks = { ...host.tracks, overlay: [], audio: [], main: { ...host.tracks.main, elements: [] } };
	const date = new Date(0);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(10), createdAt: date, updatedAt: date },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	mocks = [
		spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => ({ file, name: file.name, type: "video", fps: 30, duration: 2 })),
		spyOn(storageService, "saveMediaAsset").mockResolvedValue(),
		spyOn(storageService, "hasStoredMediaAsset").mockResolvedValue(false),
	];
	const { createRoot } = await import("react-dom/client");
	root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
	try {
		for (const mock of mocks) mock.mockRestore();
		await act(async () => root.unmount());
		EditorCore.reset();
		await dom.close();
	} finally { restoreGlobals(); }
});

function Page() {
	useRefuseStrayFiles();
	const { isOver, dropProps } = usePreviewFileDrop();
	return <><div id="preview" data-over={isOver} {...dropProps}><span id="inside" /></div><p id="elsewhere" /><input id="picker" type="file" /></>;
}

/** Sends a drag event with a file (or with plain text) to an element of the page. */
function drag(type: string, id: string, withFile = true) {
	const files = withFile ? [new File(["test"], "walk.mp4", { type: "video/mp4" })] : [];
	const dataTransfer = { types: withFile ? ["Files"] : ["text/plain"], files, getData: () => "", dropEffect: "move" };
	const event = Object.assign(new dom.Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
	dom.document.getElementById(id)!.dispatchEvent(event);
	return { refused: event.defaultPrevented, effect: dataTransfer.dropEffect };
}

test("a file dropped on the preview goes on the timeline at the playhead", async () => {
	await act(async () => root.render(<Page />));
	editor.playback.seek({ time: t(3) });
	await act(async () => { drag("dragenter", "preview"); drag("dragenter", "inside"); drag("dragleave", "preview"); });
	expect(dom.document.getElementById("preview")!.getAttribute("data-over")).toBe("true");
	expect(drag("dragover", "inside").effect).toBe("copy");
	const placed = new Promise<void>((resolve) => editor.timeline.subscribe(() => { if (clips().length) resolve(); }));
	const clips = () => { const { overlay, main } = editor.scenes.getActiveScene().tracks; return [main, ...overlay].flatMap((track) => [...track.elements]); };
	await act(async () => { drag("drop", "inside"); await placed; });
	expect(clips().map(({ name, startTime }) => [name, startTime])).toEqual([["walk.mp4", t(3)]]);
	expect(dom.document.getElementById("preview")!.getAttribute("data-over")).toBe("false");
});

test("a file over a place that takes none is refused, so that the browser does not open it", async () => {
	await act(async () => root.render(<Page />));
	expect(drag("dragover", "elsewhere")).toEqual({ refused: true, effect: "none" });
	expect(drag("drop", "elsewhere").refused).toBe(true);
	expect(drag("dragover", "picker").refused).toBe(false);
	expect(drag("dragover", "elsewhere", false).refused).toBe(false);
});
