import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { EditorCore } from "@/core";
import { audio, fixture, getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { useTimelineResize } from "@/timeline/hooks/use-timeline-resize";
import { waveformCache } from "@/services/waveform-cache/service";
import type { MediaAsset } from "@/media/types";
import type { UploadAudioElement } from "@/timeline";

let dom: Window;
let root: Root;
let editor: EditorCore;
let scenes: ReturnType<typeof fixture>;
let restoreGlobals: () => void;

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
	const { createRoot } = await import("react-dom/client");
	root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
	try {
		await act(async () => root.unmount());
		EditorCore.reset();
		await dom.close();
	} finally {
		restoreGlobals();
	}
});

/** A two-track recording: its sound is on track 1 (the second audio track of the file). */
test("trimming an audio clip reads the sound edges of the track the clip plays (#1306)", async () => {
	const date = new Date(0);
	const host = getHost(scenes);
	const clip = { ...audio("sound", 0, 4), sourceType: "upload", mediaId: "m" } as UploadAudioElement;
	host.tracks = { ...host.tracks, overlay: [], main: { ...host.tracks.main, elements: [] }, audio: [{ ...host.tracks.audio[0], elements: [clip] }] };
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "Project", duration: t(10), createdAt: date, updatedAt: date },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		currentSceneId: "main", scenes, version: 1,
	} });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const asset = {
		id: "m", name: "Recording", type: "audio", file: new File(["x"], "recording.mkv"), url: "blob:recording",
		duration: 10, hasAudio: true, audioTrack: 1, audioTracks: 2,
	} as unknown as MediaAsset;
	editor.media.setAssets({ assets: [asset] });

	// The waveform on screen for this clip is the one of its track: `media:m#audio1`.
	const peek = spyOn(waveformCache, "peekSourceSummary").mockReturnValue(undefined);
	function TrimHandle() {
		const { handleResizeStart } = useTimelineResize({ zoomLevel: 1 });
		return <button onMouseDown={(event) => handleResizeStart({
			event, element: clip, track: editor.scenes.getActiveScene().tracks.audio[0], side: "left",
		})}>Trim</button>;
	}
	await act(async () => { root.render(<TrimHandle />); });
	await act(async () => {
		document.querySelector("button")!.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
	});
	const keys = peek.mock.calls.map(([key]) => key);
	peek.mockRestore();
	expect(keys).toEqual(["media:m#audio1"]);
});
