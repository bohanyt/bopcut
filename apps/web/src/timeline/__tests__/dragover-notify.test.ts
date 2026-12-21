import { expect, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { ProcessedMediaAsset } from "@/media/processing";
import { DragDropController, type DragDropConfig } from "@/timeline/controllers/drag-drop-controller";
import { TimelineDragSource } from "@/timeline/drag-source";
import { fixture, getHost, t, video } from "./compound-fixtures";

function setup() {
	const scenes = fixture();
	const tracks = getHost(scenes).tracks;
	tracks.main.elements = [video("existing", 0, 2)];
	tracks.overlay = [];
	tracks.audio = [];
	const rect = { left: 0, top: 0, width: 1200, height: 400, right: 1200, bottom: 400 };
	const dragSource = new TimelineDragSource();
	const dataTransfer = { types: [], setData() {} } as unknown as DataTransfer;
	dragSource.begin({
		dataTransfer,
		dragData: { id: "m1", name: "clip", type: "media", mediaType: "video" },
	});
	const config: DragDropConfig = {
		dragSource,
		zoomLevel: 1,
		getContainerEl: () => ({ getBoundingClientRect: () => rect }) as HTMLDivElement,
		getHeaderEl: () => null,
		getTracksScrollEl: () => ({ scrollLeft: 0, scrollTop: 0, getBoundingClientRect: () => rect }) as HTMLDivElement,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
		startMediaImport: () => null,
		getSceneId: () => "main",
		getSceneTracks: () => tracks,
		getCurrentPlayheadTime: () => t(0),
		getMediaAssets: () => [{ id: "m1", name: "clip", type: "video", duration: 2 } as never],
		importMediaFile: async () => null,
		executeCommand: () => undefined,
		insertElement: () => undefined,
		addClipEffect: () => {},
	};
	const controller = new DragDropController({ configRef: { current: config } });
	const at = (clientX: number, clientY = 20) =>
		({ clientX, clientY, preventDefault() {}, dataTransfer }) as unknown as React.DragEvent;
	let notifies = 0;
	controller.subscribe(() => {
		notifies += 1;
	});
	return { controller, at, tracks, notifies: () => notifies };
}

test("a pointer resting over the timeline during a drag re-renders it once, a move re-renders it again", () => {
	const { controller, at, notifies } = setup();
	for (let tick = 0; tick < 20; tick++) controller.onDragOver(at(400));
	expect(notifies()).toBe(1);

	controller.onDragOver(at(600));
	expect(notifies()).toBe(2);
	controller.onDragOver(at(600));
	expect(notifies()).toBe(2);
});

test("the first video from the bin goes to the start of Main wherever it is let go; an overlay without Main stays one", () => {
	const { controller, at, tracks } = setup();
	const drop = (y: number) => { controller.onDragOver(at(400, y)); return controller.dropTarget; };
	const startOfMain = (trackIndex: number) => ({ trackIndex, isNewTrack: false, insertPosition: null, xPosition: 0, targetElement: null });
	expect(drop(300)).toMatchObject({ isNewTrack: true });
	tracks.main.elements = [];
	for (const y of [-30, 20, 300]) expect(drop(y)).toEqual(startOfMain(0) as never);
	// A title and a song came first: the video still goes to Main, under the title.
	tracks.overlay = [{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [] }];
	tracks.audio = [{ id: "song", name: "Song", type: "audio", muted: false, elements: [] }];
	for (const y of [10, 300]) expect(drop(y)).toEqual(startOfMain(1) as never);
	// Main locked, or a clip on a video track above: the drop lands where it is let go.
	tracks.main.locked = true;
	expect(drop(300)).toMatchObject({ isNewTrack: true });
	tracks.main.locked = false;
	tracks.overlay = [{ id: "above", name: "Above", type: "video", muted: false, hidden: false, elements: [video("over", 0, 2)] }];
	expect(drop(300)).toMatchObject({ isNewTrack: true });
});

test("a dropped file counts as dropping until it is in, so the empty timeline's hint stays hidden (#1737)", async () => {
	const tracks = getHost(fixture()).tracks;
	const rect = { left: 0, top: 0, width: 1200, height: 400, right: 1200, bottom: 400 };
	let land: (() => void) | undefined;
	const landed = new Promise<void>((resolve) => { land = resolve; });
	const imported: string[] = [];
	const config: DragDropConfig = {
		dragSource: new TimelineDragSource(), zoomLevel: 1,
		getContainerEl: () => ({ getBoundingClientRect: () => rect }) as HTMLDivElement, getHeaderEl: () => null,
		getTracksScrollEl: () => ({ scrollLeft: 0, scrollTop: 0, getBoundingClientRect: () => rect }) as HTMLDivElement,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
		startMediaImport: () => ({ projectId: "p", signal: new AbortController().signal }),
		getSceneId: () => "main", getSceneTracks: () => tracks, getCurrentPlayheadTime: () => t(0), getMediaAssets: () => [],
		readMediaFile: async ({ file }) => ({ name: file.name, type: "image", file, url: "blob:a", width: 1, height: 1 }) as ProcessedMediaAsset,
		importMediaFile: async ({ file }) => { imported.push(file.name); await landed; return null; },
		executeCommand: () => undefined, insertElement: () => undefined, addClipEffect: () => {},
	};
	const loading = spyOn(toast, "loading").mockImplementation(() => "drop");
	const dismiss = spyOn(toast, "dismiss").mockImplementation(() => "");
	const raf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
	Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, writable: true, value: (callback: () => void) => setTimeout(callback, 0) });
	try {
		const controller = new DragDropController({ configRef: { current: config } });
		const file = new File(["a"], "a.png", { type: "image/png" });
		const dataTransfer = { types: ["Files"], files: [file] } as unknown as DataTransfer;
		controller.onDragEnter({ clientX: 100, clientY: 20, preventDefault() {}, dataTransfer } as unknown as React.DragEvent);
		expect(controller.isDragOver).toBe(true);
		controller.onDrop({ clientX: 100, clientY: 20, preventDefault() {}, dataTransfer } as unknown as React.DragEvent);
		expect(controller.isDragOver).toBe(false);
		expect(controller.isDropping).toBe(true);
		for (let tries = 0; imported.length === 0; tries++) {
			if (tries > 300) throw new Error("never imported");
			await new Promise((resolve) => setTimeout(resolve, 1));
		}
		// Still dropping while the file is saved.
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(controller.isDropping).toBe(true);
		land?.();
		for (let tries = 0; controller.isDropping; tries++) {
			if (tries > 300) throw new Error("still dropping");
			await new Promise((resolve) => setTimeout(resolve, 1));
		}
		expect(imported).toEqual(["a.png"]);
	} finally {
		loading.mockRestore();
		dismiss.mockRestore();
		if (raf) Object.defineProperty(globalThis, "requestAnimationFrame", raf);
		else Reflect.deleteProperty(globalThis, "requestAnimationFrame");
	}
});
