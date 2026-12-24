import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { TProject, TProjectSettings } from "@/project/types";
import { cutInto, multicam, recordings } from "@/multicam/__tests__/multicam-fixtures";
import type { CompoundElement, TScene } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";
import { startBookmarkArea, useBookmarkArea } from "@/timeline/bookmarks/area-state";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { pollFrames, rootedAt } = await import("./frames");
const { installAgentBridge, logEditsBeforeLeaving, pollExport } = await import("./bridge");
const { snapshotHistory } = await import("./history");
const graphics = await import("@/services/renderer/renderer-device");
const { rendererDevice } = graphics;
const { storageService, normalizeBookmarks } = await import("@/services/storage/service");
const fonts = await import("@/fonts/google-fonts");
const abort = await import("@/utils/abort");
const realWaitAtMost = abort.waitAtMost;

const T = (seconds: number) => mediaTimeFromSeconds({ seconds });
const date = new Date(0);
const scene = (id: string, duration: number): TScene => ({
	id, name: id, isMain: id === "a", bookmarks: [], createdAt: date, updatedAt: date,
	tracks: {
		overlay: [], audio: [],
		main: {
			id: `track-${id}`, name: "Main", type: "video", muted: false, hidden: false,
			elements: [{ id: `clip-${id}`, name: "Image", type: "image", mediaId: "image", params: {}, startTime: T(0), duration: T(duration), trimStart: T(0), trimEnd: T(0) }],
		},
	},
});

const settings: TProjectSettings = {
	canvasSize: { width: 1920, height: 1080 },
	background: { type: "color", color: "#000000" },
	fps: { numerator: 30, denominator: 1 },
};

function setup({ compare, times = [0, 1.95], pauseAt = "/api/agent/frame", failCancellation = false, failResult, imageSize = settings.canvasSize }: {
	compare?: { syncedAt: string }; times?: readonly number[]; pauseAt?: string; failCancellation?: boolean;
	failResult?: "HTTP error" | "network error";
	imageSize?: { width: number; height: number };
} = {}) {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [scene("a", 2), scene("b", 3)];
	const open = (id: string) => {
		const project: TProject = {
			metadata: { id, name: id, duration: T(0), createdAt: date, updatedAt: date },
			scenes, currentSceneId: "a", settings, version: 1,
		};
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes, activeSceneId: "a" });
	};
	open("p");
	const render = spyOn(editor.renderer, "createSnapshot").mockResolvedValue({ success: true, blob: new Blob(["image"]), filename: "frame.png" });
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const results: unknown[] = [];
	// The attempt each result names (kept apart, so the results read as the agent sees them).
	const attempts: unknown[] = [];
	const uploads: FormData[] = [];
	const drawImage = mock((_image: ImageBitmap, _x: number, _y: number, _width: number, _height: number) => {});
	const stored = new Map<string, string>();
	let paused = false;
	let failed = false;
	const globals = {
		fetch: async (input: string, init?: RequestInit) => {
			const action = new URL(input, "http://localhost").searchParams.get("action");
			const url = action ? `/api/agent/${action}` : input;
			if (action === "watch") return new Promise<Response>(() => {});
			if (url === pauseAt && !paused) {
				paused = true;
				entered.resolve();
				await release.promise;
			}
			if (action === "stage") return Response.json({ ok: true });
			if (url === "/api/agent/frames-request") return Response.json({ rev: "frame-test", compare, times });
			if (url === "/api/agent/frame") {
				uploads.push(init?.body as FormData);
				return Response.json({ file: `frame-${uploads.length}.jpg`, ...(uploads.at(-1)?.has("crop") && { crop: "note-crop.jpg" }) });
			}
			if (url === "/api/agent/frames-result") {
				const result = JSON.parse(init?.body as string);
				if (result.files.length && failResult) {
					if (failResult === "network error") throw new Error("Network error");
					return new Response("Write failed", { status: 500 });
				}
				if (failCancellation && !failed && result.error?.startsWith("cancelled:")) {
					failed = true;
					return new Response(null, { status: 500 });
				}
				const { attempt, ...answer } = result;
				attempts.push(attempt);
				results.push(answer);
				return Response.json({});
			}
			throw new Error(`Unexpected request: ${url}`);
		},
		localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
		createImageBitmap: async () => ({ ...imageSize, close() {} }),
		document: { createElement: () => ({ getContext: () => ({ drawImage, strokeRect() {}, fillRect() {}, fillText() {}, measureText: () => ({ width: 40 }) }), toBlob: (done: (blob: Blob) => void, type: string) => done(new Blob(["picture"], { type })) }) },
	};
	for (const [key, value] of Object.entries(globals)) {
		const original = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
		cleanups.push(() => original ? Object.defineProperty(globalThis, key, original) : Reflect.deleteProperty(globalThis, key));
	}
	cleanups.push(() => render.mockRestore());
	return { editor, scenes, open, render, uploads, results, attempts, drawImage, entered: entered.promise, release: release.resolve };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	useBookmarkArea.setState({ editing: null });
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	EditorCore.reset();
});

test("area editing pauses on entry and cancels on external playback, seeks, and scene changes", () => {
	const { editor, scenes } = setup();
	for (const [key, value] of Object.entries({ requestAnimationFrame: (): number => 1, cancelAnimationFrame: (): void => {} })) {
		const original = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { value, configurable: true });
		cleanups.push(() => original ? Object.defineProperty(globalThis, key, original) : Reflect.deleteProperty(globalThis, key));
	}
	editor.playback.play();
	startBookmarkArea(editor, T(1));
	expect(editor.playback.getIsPlaying()).toBe(false);
	expect(useBookmarkArea.getState().editing?.time).toBe(T(1));
	editor.playback.seek({ time: T(0) });
	expect(useBookmarkArea.getState().editing).toBeNull();
	startBookmarkArea(editor, T(1));
	editor.playback.play();
	expect(useBookmarkArea.getState().editing).toBeNull();
	editor.playback.pause();
	startBookmarkArea(editor, T(1));
	editor.scenes.setScenes({ scenes, activeSceneId: "b" });
	expect(useBookmarkArea.getState().editing).toBeNull();
});

test("pointing at an area is unavailable during voice-over capture and cannot pause it", () => {
	const { editor } = setup();
	const capture = spyOn(editor.voiceOver, "isCapturing").mockReturnValue(true);
	const pause = spyOn(editor.playback, "pause");
	try {
		startBookmarkArea(editor, T(1));
		expect(useBookmarkArea.getState().editing).toBeNull();
		expect(pause).not.toHaveBeenCalled();
	} finally {
		capture.mockRestore();
		pause.mockRestore();
	}
});

test("an area note captures its own scene and uploads the annotated frame and clean crop together", async () => {
	const { editor, scenes, uploads, results, render, drawImage } = setup({ pauseAt: "" });
	const box = { x: 0.25, y: 0.25, width: 0.5, height: 0.25 };
	const compound = { ...scenes[1], kind: "compound" as const, bookmarks: [{ id: "area", note: "Smaller", time: T(1), box }] };
	editor.scenes.setScenes({ scenes: [scenes[0], compound], activeSceneId: "a" });
	await pollFrames(() => ({ ready: true, missingMedia: [] }), Response.json({ rev: "area-frame", noteId: "area", sceneId: "b" }));
	expect(render.mock.calls[0][0]).toMatchObject({ time: T(1), sceneId: "b" });
	expect(uploads[0].get("crop")).toBeInstanceOf(Blob);
	expect(drawImage.mock.calls[1].slice(1)).toEqual([480, 270, 960, 270, 0, 0, 768, 216]);
	expect(results).toEqual([{ rev: "area-frame", projectId: "p", files: ["frame-1.jpg"], crop: "note-crop.jpg", box }]);
});

test("only the asked part of a frame is drawn, enlarged to the width", async () => {
	const { results, render, uploads, drawImage } = setup({ pauseAt: "", imageSize: { width: 1080, height: 1920 } });
	await pollFrames(() => ({ ready: true, missingMedia: [] }), Response.json({ rev: "part", times: [0], width: 512, area: [0.25, 0.5, 0.5, 0.25] }));
	expect([render.mock.calls.length, uploads.length, uploads[0].get("crop")]).toEqual([1, 1, null]);
	expect(drawImage.mock.calls.map((args) => args.slice(1))).toEqual([[270, 960, 540, 480, 0, 0, 512, 455]]);
	await pollFrames(() => ({ ready: true, missingMedia: [] }), Response.json({ rev: "bad", times: [0], area: [0.5, 0, 0.9, 1] }));
	expect(results.at(-1)).toMatchObject({ rev: "bad", files: [], error: expect.stringContaining("area is [x, y, width, height]") });
});

test("frames of another Mix render its timeline at its own frame, as does a note on it and a past state of it", async () => {
	const { editor, scenes, results, render } = setup({ pauseAt: "" });
	const vertical = { width: 1080, height: 1920 };
	const short = { ...scenes[1], canvasSize: vertical, bookmarks: [{ id: "hook", note: "Bigger", time: T(1) }] };
	editor.scenes.setScenes({ scenes: [scenes[0], short], activeSceneId: "a" });
	editor.media.setAssets({ assets: [{ id: "image", type: "image", name: "Image", file: new File([], "image.png") }] });
	const ready = () => ({ ready: true, missingMedia: [] });
	// 2.5 s is past the open (main) timeline's end, within the Short's.
	await pollFrames(ready, Response.json({ rev: "mix-frame", sceneId: "b", times: [2.5] }));
	await pollFrames(ready, Response.json({ rev: "note-frame", noteId: "hook" }));
	snapshotHistory.record("before-short", [scenes[0], { ...short, canvasSize: { width: 1080, height: 1350 } }], { projectId: "p", rootSceneId: "a", settings });
	await pollFrames(ready, Response.json({ rev: "past-frame", sceneId: "b", times: [0], state: { syncedAt: "before-short" } }));
	expect(render.mock.calls.map(([args]) => [args?.sceneId, args?.time, args?.settings?.canvasSize])).toEqual([
		["b", T(2.5), vertical], ["b", T(1), vertical], ["b", T(0), { width: 1080, height: 1350 }],
	]);
	expect(results).toEqual([
		{ rev: "mix-frame", projectId: "p", files: ["frame-1.jpg"] },
		{ rev: "note-frame", projectId: "p", files: ["frame-2.jpg"] },
		{ rev: "past-frame", projectId: "p", files: ["frame-3.jpg"] },
	]);

	await pollFrames(ready, Response.json({ rev: "no-mix", sceneId: "nope", times: [0] }));
	snapshotHistory.record("before-mix", [scenes[0]], { projectId: "p", rootSceneId: "a", settings });
	await pollFrames(ready, Response.json({ rev: "no-mix-then", sceneId: "b", times: [0], state: { syncedAt: "before-mix" } }));
	expect(results.slice(3)).toEqual([
		{ rev: "no-mix", projectId: "p", files: [], error: "no scene nope in this project (list_mixes lists them)" },
		{ rev: "no-mix-then", projectId: "p", files: [], error: "no scene b in that state of the project" },
	]);
	expect(render).toHaveBeenCalledTimes(3);
});

test("a PNG is as large as the canvas, and can leave the background out", async () => {
	const { results, render, uploads, drawImage } = setup({ pauseAt: "", imageSize: { width: 1280, height: 720 } });
	const ready = () => ({ ready: true, missingMedia: [] });
	const ask = (request: object) => pollFrames(ready, Response.json({ times: [0], ...request }));
	await ask({ rev: "look" });
	await ask({ rev: "keep", format: "png" });
	await ask({ rev: "cut-out", format: "png", transparent: true, width: 640 });
	expect(uploads.map((form) => (form.get("image") as File).type)).toEqual(["image/jpeg", "image/png", "image/png"]);
	expect(render.mock.calls.map(([args]) => args!.transparent)).toEqual([false, false, true]);
	const { width } = EditorCore.getInstance().project.getActive().settings.canvasSize;
	expect(drawImage.mock.calls.map((args) => args[3])).toEqual([960, width, 640]);
	await ask({ rev: "wrong", format: "gif" });
	await ask({ rev: "no-png", transparent: true });
	expect(results.slice(3)).toEqual([
		{ rev: "wrong", projectId: "p", files: [], error: "format must be jpeg or png." },
		{ rev: "no-png", projectId: "p", files: [], error: "A picture without a background needs format png." },
	]);
});

test("with angles each time gives one picture of every angle of the multicam clip there", async () => {
	const { editor, results, render, drawImage } = setup({ pauseAt: "" });
	const cut = cutInto(multicam().scenes, [[0, 10, 1], [10, 60, 2]]);
	editor.scenes.setScenes({ scenes: cut, activeSceneId: "main" });
	const ready = () => ({ ready: true, missingMedia: [] });
	const ask = (request: object) => pollFrames(ready, Response.json({ angles: true, ...request }));
	await ask({ rev: "sheet", times: [5, 12], width: 640 });
	expect(results).toEqual([{ rev: "sheet", projectId: "p", files: ["frame-1.jpg", "frame-2.jpg"] }]);
	const angleAt = (call: number, piece: number) => { const { scenes } = render.mock.calls[call][0]!; return (scenes!.find(({ id }) => id === "main")!.tracks.main.elements[piece] as CompoundElement).angle; };
	expect(render.mock.calls.map(([args]) => args!.time)).toEqual([T(5), T(5), T(12), T(12)]);
	expect([angleAt(0, 0), angleAt(1, 0), angleAt(2, 1), angleAt(3, 1)]).toEqual(["angle-1", "angle-2", "angle-1", "angle-2"]);
	expect(drawImage.mock.calls.map((args) => args.slice(1))).toEqual([[0, 0, 318, 179], [322, 0, 318, 179], [0, 0, 318, 179], [322, 0, 318, 179]]);

	await ask({ rev: "too-many", times: Array.from({ length: 33 }, (_, index) => 10 + index) });
	await ask({ rev: "note", noteId: "n" });
	expect(results.slice(1)).toEqual([
		{ rev: "too-many", projectId: "p", files: [], error: "at most 64 frames per request (times x angles)" },
		{ rev: "note", projectId: "p", files: [], error: "Use angles with times or elements, without noteId or compare" },
	]);
	// A camera whose file is gone is named, also when it does not show: no empty tile.
	snapshotHistory.record("two-cameras", cut, { projectId: "p", rootSceneId: "main", settings });
	editor.media.setAssets({ assets: [{ id: "media-cam-1", type: "video", name: "Host", file: new File([], "host.mp4") }] });
	await ask({ rev: "gone", times: [5], state: { syncedAt: "two-cameras" } });
	expect(results[3]).toMatchObject({ rev: "gone", files: [], error: expect.stringContaining("media-cam-2") });
	// Without a multicam clip there, that time alone fails.
	editor.scenes.setScenes({ scenes: recordings(), activeSceneId: "main" });
	await ask({ rev: "none", times: [1] });
	expect(results[4]).toMatchObject({ files: [], errors: [{ time: 1, error: "No multicam clip shows on this timeline at 1 s (get_angles lists them)" }] });
	expect(render).toHaveBeenCalledTimes(4);
});

test("a state rendered from another scene takes the frame of the Mix that scene is in", () => {
	const project = { ...settings, canvasSize: { width: 1280, height: 720 } };
	const main = scene("a", 2);
	const short = { ...scene("b", 2), canvasSize: { width: 1080, height: 1920 } };
	const plain = scene("c", 2);
	const inner = { ...scene("inner", 1), kind: "compound" as const };
	short.tracks.overlay = [{ id: "o", name: "O", type: "video", muted: false, hidden: false, elements: [{ id: "cc", name: "Compound", type: "compound", sceneId: "inner", params: {}, startTime: T(0), duration: T(1), trimStart: T(0), trimEnd: T(0) } as never] }];
	const scenes = [main, short, plain, inner];
	// Recorded with the main scene open: its settings hold the project's frame then.
	const fromMain = { projectId: "p", scenes, rootSceneId: "a", settings };
	expect(rootedAt(fromMain, "b", project).settings?.canvasSize).toEqual({ width: 1080, height: 1920 });
	expect(rootedAt(fromMain, "c", project).settings?.canvasSize).toEqual(settings.canvasSize);
	expect(rootedAt(fromMain, "inner", project).settings?.canvasSize).toEqual({ width: 1080, height: 1920 });
	// Recorded with the Short open: its settings hold the Short's frame, so the project's is today's.
	const fromShort = { ...fromMain, rootSceneId: "b", settings: { ...settings, canvasSize: { width: 1080, height: 1920 } } };
	expect(rootedAt(fromShort, "a", project).settings?.canvasSize).toEqual(project.canvasSize);
	expect(rootedAt(fromShort, "a", project)).toMatchObject({ rootSceneId: "a", settings: { fps: settings.fps, background: settings.background } });
});

test("creating an area note is one undoable edit and old bookmarks still load", async () => {
	const { editor } = setup();
	const time = T(1);
	const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
	await editor.scenes.updateBookmark({ time, create: true, updates: { box, note: "Smaller" } });
	const saved = editor.scenes.getActiveScene().bookmarks;
	expect(normalizeBookmarks({ raw: JSON.parse(JSON.stringify([T(0), ...saved])) }))
		.toEqual([{ time: T(0) }, { time, box, note: "Smaller" }]);
	editor.command.undo();
	expect(editor.scenes.getActiveScene().bookmarks).toEqual([]);
});

test("a render-only core hydrates a saved project without opening a save session or installing the bridge", async () => {
	EditorCore.reset();
	const editor = EditorCore.createRenderOnly();
	expect(() => EditorCore.createRenderOnly()).toThrow("own page");
	const project: TProject = {
		metadata: { id: "render", name: "Render", duration: T(0), createdAt: date, updatedAt: date },
		currentSceneId: "", scenes: [], settings, version: 31,
	};
	const load = spyOn(storageService, "loadProject").mockResolvedValue({ project });
	const media = spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([]);
	cleanups.push(() => { load.mockRestore(); media.mockRestore(); });
	const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const window = {};
	Object.defineProperty(globalThis, "window", { value: window, configurable: true });
	cleanups.push(() => previousWindow ? Object.defineProperty(globalThis, "window", previousWindow) : Reflect.deleteProperty(globalThis, "window"));
	installAgentBridge();
	expect(window).toEqual({});
	await editor.project.loadForRender("render", async () => {});
	expect(load).toHaveBeenCalledWith({ id: "render", readOnly: true });
	expect(editor.save.getCurrent()).toBeNull();
	expect(editor.scenes.getScenes()).toHaveLength(1);
	await pollFrames(() => { throw new Error("render-only poll read an unassigned request"); });
	await pollExport();
});

test("a range job can hydrate the project without waiting for project-wide fonts", async () => {
	const editor = EditorCore.createRenderOnly();
	const saved = scene("a", 10);
	saved.tracks.overlay.push({
		id: "titles", type: "text", name: "Titles", hidden: false,
		elements: [{
			id: "later-title", name: "Later title", type: "text", startTime: T(5), duration: T(1), trimStart: T(0), trimEnd: T(0),
			params: { content: "Later", fontFamily: "Remote font" },
		}],
	});
	const project: TProject = {
		metadata: { id: "range", name: "Range", duration: T(10), createdAt: date, updatedAt: date },
		currentSceneId: saved.id, scenes: [saved], settings, version: 31,
	};
	const load = spyOn(storageService, "loadProject").mockResolvedValue({ project });
	const media = spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([]);
	const loadFonts = spyOn(fonts, "loadFonts").mockResolvedValue(undefined);
	cleanups.push(() => { load.mockRestore(); media.mockRestore(); loadFonts.mockRestore(); });
	await editor.project.loadForRender("range", async () => {}, { skipFonts: true });
	expect(loadFonts).not.toHaveBeenCalled();
});

test("switching projects or leaving the page posts the last completed edit before the debounce expires", async () => {
	const { editor, open } = setup();
	const posts: unknown[] = [];
	const outliving: boolean[] = [];
	let failSelection: (() => never) | undefined;
	const writes = { selection: 0, sync: 0 };
	const view = Object.assign(new EventTarget(), { visibilityState: "visible" });
	const globals = {
		window: {},
		document: view,
		setInterval: () => 0,
		fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
			if (input === "/api/agent/selection") writes.selection++;
			if (input === "/api/agent/sync") writes.sync++;
			if (input === "/api/agent/selection" && failSelection) failSelection();
			if (input === "/api/agent/edits") {
				posts.push(JSON.parse(String(init?.body)));
				outliving.push(init?.keepalive === true);
			}
			return Response.json({});
		},
	};
	for (const [key, value] of Object.entries(globals)) {
		const original = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
		cleanups.push(() => original ? Object.defineProperty(globalThis, key, original) : Reflect.deleteProperty(globalThis, key));
	}

	installAgentBridge();
	editor.timeline.updateElements({ updates: [{ trackId: "track-a", elementId: "clip-a", patch: { duration: T(1) } }] });
	expect(posts).toEqual([]);
	open("other");
	await Bun.sleep(900);
	expect(posts).toEqual([[expect.objectContaining({ projectId: "p", elementId: "clip-a", field: "duration", from: 2, to: 1 })]]);

	// Leaving the page: posted right away, in a request that outlives the page. Also while the next drag
	// is still under way (a trim held on a phone): the finished edit is logged, the drag is not.
	editor.timeline.updateElements({ updates: [{ trackId: "track-a", elementId: "clip-a", patch: { duration: T(1.5) } }] });
	editor.timeline.previewElements({ updates: [{ trackId: "track-a", elementId: "clip-a", updates: { duration: T(0.5) } }] });
	expect(editor.timeline.isPreviewActive()).toBe(true);
	expect(posts).toHaveLength(1);
	logEditsBeforeLeaving();
	expect(posts.at(-1)).toEqual([expect.objectContaining({ projectId: "other", elementId: "clip-a", field: "duration", from: 2, to: 1.5 })]);
	editor.timeline.discardPreview();
	expect(outliving).toEqual([false, true]);
	// The prompt before leaving and the page going away both flush: the second finds nothing left.
	logEditsBeforeLeaving();
	expect(posts).toHaveLength(2);
	// The tab is hidden (a phone may drop it without another event): posted right away too.
	editor.timeline.updateElements({ updates: [{ trackId: "track-a", elementId: "clip-a", patch: { duration: T(1.25) } }] });
	view.visibilityState = "hidden";
	view.dispatchEvent(new Event("visibilitychange"));
	expect(posts.at(-1)).toEqual([expect.objectContaining({ elementId: "clip-a", field: "duration", from: 1.5, to: 1.25 })]);
	expect(outliving).toEqual([false, true, true]);
	view.visibilityState = "visible";

	// The editor goes away (as between tests) while a failed selection write waits to retry and a snapshot
	// waits to go out: neither reads the editor again, which would make a new one, and nothing more is sent.
	failSelection = () => { throw new TypeError("offline"); };
	editor.selection.setSelectedElements({ elements: [{ trackId: "track-a", elementId: "clip-a" }] });
	await Bun.sleep(400);
	const failed = writes.selection;
	expect(failed).toBeGreaterThan(0);
	editor.timeline.updateElements({ updates: [{ trackId: "track-a", elementId: "clip-a", patch: { duration: T(1.25) } }] });
	const synced = writes.sync;
	const made = spyOn(EditorCore, "getInstance");
	cleanups.push(() => made.mockRestore());
	EditorCore.reset();
	await Bun.sleep(1000);
	expect(made).not.toHaveBeenCalled();
	expect(writes).toEqual({ selection: failed, sync: synced });
});

const ready = () => ({ ready: true, missingMedia: [] });

test("CLI frame capture finishes while its progress response is delayed", async () => {
	const { render, results, entered, release } = setup({ pauseAt: "/api/agent/stage", times: [0] });
	const response = Response.json({ rev: "cli-frames", times: [0] }, { headers: { "x-bopencut-render-token": "token" } });
	const capture = pollFrames(ready, response);
	try {
		await entered;
		expect(await Promise.race([capture.then(() => "done"), Bun.sleep(100).then(() => "blocked")])).toBe("done");
		expect(render).toHaveBeenCalledTimes(1);
		expect(results).toEqual([{ rev: "cli-frames", projectId: "p", files: ["frame-1.jpg"] }]);
	} finally {
		release();
		await capture;
	}
});

test("a frame whose clip this browser cannot decode says so; allowMissing takes the picture without it", async () => {
	const { render, results } = setup({ pauseAt: "", times: [0] });
	const reason = "H.264 cannot be decoded in this browser. Open the editor in Chrome, Edge or Safari, or convert the file to VP9 WebM.";
	// As the renderer does: decoding strictly, the clip fails the snapshot; otherwise it is left out of the picture.
	render.mockImplementation(async (options) => options?.strictVideoDecoding
		? { success: false, error: reason }
		: { success: true, blob: new Blob(["image"]), filename: "frame.png" });
	await pollFrames(ready, Response.json({ rev: "undecodable", times: [0, 1] }));
	expect(render.mock.calls.map(([options]) => options?.strictVideoDecoding)).toEqual([true, true]);
	expect(results).toEqual([{ rev: "undecodable", projectId: "p", files: [], errors: [{ time: 0, error: reason }, { time: 1, error: reason }] }]);
	await pollFrames(ready, Response.json({ rev: "anyway", times: [0], allowMissing: true }));
	expect(render.mock.calls.at(-1)?.[0]?.strictVideoDecoding).toBe(false);
	expect(results.at(-1)).toEqual({ rev: "anyway", projectId: "p", files: ["frame-1.jpg"] });
});

test("frames wait for the fonts their text uses, but not for a font server that does not answer", async () => {
	const { editor, scenes, render, results } = setup({ pauseAt: "", times: [0] });
	const title = { id: "title", name: "Title", type: "text", params: { content: "Hi", fontFamily: "Lobster" }, startTime: T(0), duration: T(2), trimStart: T(0), trimEnd: T(0) };
	const titled = scenes.map((entry) => entry.id !== "a" ? entry : { ...entry, tracks: { ...entry.tracks, overlay: [{ id: "track-title", name: "Text", type: "text", hidden: false, elements: [title] }] } }) as TScene[];
	const font = Promise.withResolvers<void>();
	const loadFonts = spyOn(fonts, "loadFonts").mockReturnValue(font.promise);
	cleanups.push(() => loadFonts.mockRestore());
	editor.scenes.setScenes({ scenes: titled, activeSceneId: "a" });
	const first = pollFrames(ready);
	await Bun.sleep(20);
	expect(loadFonts).toHaveBeenCalledWith({ fonts: [{ family: "Lobster", bold: false, italic: false }] });
	expect(render).not.toHaveBeenCalled();
	font.resolve();
	await first;
	expect(render).toHaveBeenCalledTimes(1);

	// The font server never answers: the frame is drawn once the wait runs out.
	loadFonts.mockReturnValue(new Promise<void>(() => {}));
	const wait = spyOn(abort, "waitAtMost").mockImplementation((work) => realWaitAtMost(work, 5));
	cleanups.push(() => wait.mockRestore());
	await pollFrames(ready, Response.json({ rev: "slow-font", times: [0] }));
	expect(wait).toHaveBeenCalledWith(expect.any(Promise), fonts.FONT_WAIT_MS);
	expect(render).toHaveBeenCalledTimes(2);
	expect(results).toEqual([
		{ rev: "frame-test", projectId: "p", files: ["frame-1.jpg"] },
		{ rev: "slow-font", projectId: "p", files: ["frame-2.jpg"] },
	]);
});

test("invalid workspace frame requests receive one error from the matching project", async () => {
	const { results, render, open } = setup({ pauseAt: "" });
	const poll = (body: object) => pollFrames(ready, Response.json(body));
	await poll({ rev: "bad/rev", width: false });
	await poll({ rev: "bad-times", times: [-1], projectId: "another" });
	expect(results).toEqual([]);
	for (let attempt = 0; attempt < 2; attempt++) {
		await poll({ rev: "bad-times", times: [-1], projectId: "p" });
		await poll({ rev: "bad-width", times: [0], width: 4097 });
	}
	open("other");
	await poll({ rev: "bad-width", times: [0], width: 4097 });
	expect(results).toEqual(["bad-times", "bad-width"].map((rev) => ({ rev, projectId: "p", files: [], error: expect.any(String) })));
	expect(render).not.toHaveBeenCalled();
});

test("agent frame resizing caps the height of a narrow portrait canvas", async () => {
	const { drawImage, results } = setup({ pauseAt: "", times: [0], imageSize: { width: 64, height: 4096 } });
	const limits = spyOn(graphics, "getRendererLimits")
		.mockReturnValue({ maxTextureDimension: 4096, maxSurfaceDimension: 4096 });
	cleanups.push(() => limits.mockRestore());
	await pollFrames(ready);
	expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 64, 4096);
	expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: ["frame-1.jpg"] }]);
});

test("a frame request during an unfinished edit waits for it: the server is told, and the frames are taken when the edit ends", async () => {
	const { editor, render, results } = setup({ times: [0], pauseAt: "never" });
	const inner = globalThis.fetch;
	// What each read of the frame request says about an edit in progress.
	const reads: (string | null)[] = [];
	Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async (input: string, init?: RequestInit) => {
		if (input === "/api/agent/frames-request") reads.push(new Headers(init?.headers).get("x-bopencut-editing"));
		return inner(input, init);
	} });
	// A field being typed in, or a drag: the timeline shows a change that is not made yet.
	editor.timeline.previewElements({ updates: [{ trackId: "track-a", elementId: "clip-a", updates: { duration: T(0.5) } }] });
	expect(editor.timeline.isPreviewActive()).toBe(true);
	// The edit's change is unsaved for a moment after it ends: the tab takes no request until it is saved.
	let saved = true;
	const readiness = () => ({ ready: saved, missingMedia: [] });
	await pollFrames(readiness);
	await pollFrames(readiness);
	await Bun.sleep(10);
	expect(reads).toEqual(["1", "1"]);
	expect(render).not.toHaveBeenCalled();
	expect(results).toEqual([]);

	saved = false;
	editor.timeline.commitPreview();
	await Bun.sleep(20);
	expect(reads).toHaveLength(2);
	saved = true;
	// The save says that a write ended.
	editor.save.discardProject("another-project");
	for (let i = 0; i < 50 && results.length === 0; i++) await Bun.sleep(10);
	expect(reads.at(-1)).toBeNull();
	expect(render).toHaveBeenCalledTimes(1);
	expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: ["frame-1.jpg"] }]);

	// The wait is over: a later change of the timeline reads nothing.
	const before = reads.length;
	editor.timeline.previewElements({ updates: [{ trackId: "track-a", elementId: "clip-a", updates: { duration: T(0.25) } }] });
	editor.timeline.discardPreview();
	await Bun.sleep(20);
	expect(reads).toHaveLength(before);
});

test("a frames request remains unanswered through graphics startup and recovery", async () => {
	const { render, results, entered, release } = setup({ pauseAt: "/api/agent/frames-request", times: [0] });
	let state = "starting";
	Object.defineProperty(rendererDevice, "status", { configurable: true, get: () => ({ state }) });
	cleanups.push(() => { Reflect.deleteProperty(rendererDevice, "status"); });
	const starting = pollFrames(ready);
	try {
		await Promise.race([
			starting,
			entered.then(() => { throw new Error("Read a frames request during graphics startup"); }),
		]);
		state = "ready";
		const pending = pollFrames(ready);
		await entered;
		state = "recovering";
		release();
		await pending;
		expect(results).toEqual([]);
		expect(render).not.toHaveBeenCalled();
		state = "ready";
		await pollFrames(ready);
		expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: ["frame-1.jpg"] }]);
	} finally {
		release();
		await starting;
	}
});

test("keeps the live and compare states fixed across a frame upload", async () => {
	const { editor, scenes, render, results, entered, release } = setup({ compare: { syncedAt: "compare-frame" } });
	const pastScenes = [scene("past", 3)];
	const pastSettings = { ...settings, canvasSize: { width: 640, height: 480 } };
	snapshotHistory.record("compare-frame", pastScenes, { projectId: "p", rootSceneId: "past", settings: pastSettings });
	editor.media.setAssets({ assets: [{ id: "image", type: "image", name: "Image", file: new File([], "image.png") }] });
	let isReady = true;
	const running = pollFrames(() => ({ ready: isReady, missingMedia: [] }));
	await entered;
	try {
		isReady = false;
		editor.scenes.setScenes({ scenes: [scene("a", 1), scenes[1]], activeSceneId: "b" });
		await editor.project.updateSettings({
			settings: { canvasSize: { width: 1080, height: 1920 }, fps: { numerator: 10, denominator: 1 }, background: { type: "color", color: "#ffffff" } },
			pushHistory: false,
		});
	} finally {
		release();
		await running;
	}
	expect(render.mock.calls.map(([args]) => [args?.sceneId, args?.settings])).toEqual([
		["a", settings], ["past", pastSettings], ["a", settings], ["past", pastSettings],
	]);
	expect(render.mock.calls[2]?.[0]?.scenes).toBe(scenes);
	expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: ["frame-1.jpg", "frame-3.jpg"], compare: ["frame-2.jpg", "frame-4.jpg"] }]);
});

test.each([true, false])("checks the current root and readiness when the request arrives (ready: %s)", async (isReady) => {
	const { editor, render, results, entered, release } = setup({ pauseAt: "/api/agent/frames-request", times: [0] });
	let ready = true;
	const running = pollFrames(() => ({ ready, missingMedia: [] }));
	await entered;
	try {
		ready = isReady;
		await editor.scenes.switchToScene({ sceneId: "b" });
	} finally {
		release();
		await running;
	}
	if (isReady) {
		expect(render.mock.calls[0]?.[0]?.sceneId).toBe("b");
		expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: ["frame-1.jpg"] }]);
	} else {
		expect(render).not.toHaveBeenCalled();
		expect(results).toEqual([]);
	}
});

test.each([{ times: [0, 1] }, { times: [0] }])("cancels during an upload after returning to the same project ($times)", async ({ times }) => {
	const { open, render, results, entered, release } = setup({ times });
	const running = pollFrames(ready);
	await entered;
	try {
		open("q");
		open("p");
	} finally {
		release();
		await running;
	}
	expect(render).toHaveBeenCalledTimes(1);
	expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: [], error: "cancelled: the project session changed during the frame request" }]);
});

test("leaves a cancelled request answered after a project switch", async () => {
	const { open, render, results, entered, release } = setup();
	const running = pollFrames(ready);
	await entered;
	try {
		open("q");
	} finally {
		release();
		await running;
	}
	await pollFrames(ready);
	expect(render).toHaveBeenCalledTimes(1);
	expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: [], error: "cancelled: the project session changed during the frame request" }]);
});

test("a tab's frame uploads and its answer name one attempt; a retried request is a new attempt", async () => {
	const { uploads, attempts, open } = setup({ pauseAt: "" });
	await pollFrames(ready);
	expect(uploads).toHaveLength(2);
	const [attempt] = attempts;
	expect(attempt).toMatch(/^[a-zA-Z0-9_-]{1,100}$/);
	expect(uploads.map((form) => form.get("attempt") as unknown)).toEqual([attempt, attempt]);
	open("q");
	await pollFrames(ready);
	expect(attempts).toHaveLength(2);
	expect(attempts[1]).not.toBe(attempt);
});

test("a cancellation names the attempt whose pictures the server removes, also when it is retried", async () => {
	const { open, uploads, attempts, entered, release } = setup({ failCancellation: true });
	const running = pollFrames(ready);
	await entered;
	try {
		open("q");
	} finally {
		release();
		await running;
	}
	await pollFrames(ready);
	expect(attempts).toEqual([uploads[0].get("attempt")]);
});

test("retries a failed cancellation for the original project", async () => {
	const { open, render, results, entered, release } = setup({ failCancellation: true });
	const running = pollFrames(ready);
	await entered;
	try {
		open("q");
	} finally {
		release();
		await running;
	}
	expect(results).toEqual([]);
	await pollFrames(ready);
	expect(render).toHaveBeenCalledTimes(1);
	expect(results).toEqual([{ rev: "frame-test", projectId: "p", files: [], error: "cancelled: the project session changed during the frame request" }]);
});

test.each([
	{ failResult: "HTTP error", expected: { files: [], error: "cancelled: the project session changed during the frame request" } },
	{ failResult: "network error", expected: { files: [], error: "cancelled: the project session changed during the frame request" } },
	{ failResult: undefined, expected: { files: ["frame-1.jpg"] } },
] as const)("keeps a result post bound to its project during a switch ($failResult)", async ({ failResult, expected }) => {
	const { open, render, results, entered, release } = setup({ pauseAt: "/api/agent/frames-result", times: [0], failResult });
	const running = pollFrames(ready);
	await entered;
	try {
		open("q");
	} finally {
		release();
		await running;
	}
	await pollFrames(ready);
	expect(render).toHaveBeenCalledTimes(1);
	expect(results).toEqual([{ rev: "frame-test", projectId: "p", ...expected }]);
});

test("reports media removed between live frames instead of rendering without them", async () => {
	const { editor, render, results, entered, release } = setup();
	editor.media.setAssets({ assets: [{ id: "image", type: "image", name: "Image", file: new File([], "image.png") }] });
	const running = pollFrames(ready);
	await entered;
	try {
		editor.media.setAssets({ assets: [] });
	} finally {
		release();
		await running;
	}
	expect(render).toHaveBeenCalledTimes(1);
	expect(results).toEqual([{
		rev: "frame-test", projectId: "p", files: ["frame-1.jpg"],
		errors: [{ time: 1.95, error: expect.stringContaining("Image") }],
	}]);
});
