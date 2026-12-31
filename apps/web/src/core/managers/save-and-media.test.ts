import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import type { ProjectNavigation } from "@/services/storage/types";
import { ZoomController } from "@/timeline/controllers/zoom-controller";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { roundMediaTime } from "@/wasm";
import { projectList } from "@/project/project-list";
import { toast } from "sonner";
import { isValidElement } from "react";
import { beginPageWork } from "@/core/page-work";

// Stub the GPU modules (unused here) before EditorCore pulls them in; see scene-history.test.ts.
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { agentReadiness } = await import("@/agent/bridge");
const { StorageService, storageService } = await import("@/services/storage/service");
const { CanvasRenderer } = await import("@/services/renderer/canvas-renderer");
const { ProjectSaveConflict, SERVER_AWAY } = await import("@/services/storage/disk-adapter");
const { rememberPlayhead } = await import("@/project/playhead-memory");
const { rememberVisit } = await import("@/project/last-visits");
const { beginTimelineGesture } = await import("@/timeline/gesture-state");
const fonts = await import("@/fonts/google-fonts");
const abortUtils = await import("@/utils/abort");
const { OPEN_FONT_WAIT_MS } = await import("./project-manager");
const { MAX_SAVE_WAIT_MS, saveStatusOf } = await import("./save-manager");
const { RemoteMediaFile } = await import("@/media/media-file");
const { RemovedMediaGone } = await import("@/services/storage/removed-media-gone");

const asset = (id: string) => ({ id, name: id, type: "image", file: new File([id], `${id}.png`) }) as MediaAsset;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const project = (id: string, updatedAt: Date) => ({
	metadata: { id, name: id, thumbnail: "t", createdAt: new Date(0), updatedAt }, currentSceneId: "main",
	scenes: [{ id: "main", name: "Main", isMain: true, tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] }, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) }],
	settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
}) as unknown as TProject;

const stubbed = new Set<string>();
function stub(methods: Record<string, unknown>) {
	Object.assign(storageService, methods);
	for (const key of Object.keys(methods)) stubbed.add(key);
}
afterEach(() => {
	for (const key of stubbed) delete (storageService as any)[key];
	stubbed.clear();
	EditorCore.reset();
});

/** Loads `stored` through the real ProjectManager.loadProject (storage stubbed). */
async function load(stored: TProject, media: { assets?: MediaAsset[]; failed?: string[] } = {}) {
	const editor = EditorCore.getInstance();
	stub({
		ensureMigrations: async () => {},
		loadProject: async () => ({ project: structuredClone(stored) }),
		loadAllMediaAssets: async ({ onFailed }: { onFailed?: (f: { id: string; name: string; error: string }) => void }) => {
			for (const id of media.failed ?? []) onFailed?.({ id, name: id, error: "Media cannot be read" });
			return media.assets ?? [];
		},
		saveProject: async () => {},
	});
	await editor.project.loadProject({ id: stored.metadata.id });
	return editor;
}

describe("fonts on open", () => {
	test("fonts load alongside the timeline media, and a font server that does not answer does not hold the editor", async () => {
		const editor = EditorCore.getInstance();
		const stored = project("p", new Date(0));
		stored.scenes[0].tracks.overlay = [{
			id: "t-title", name: "Text", type: "text", muted: false, hidden: false,
			elements: [{ id: "title", name: "Title", type: "text", params: { content: "Hi", fontFamily: "Lobster" }, startTime: 0, duration: 30, trimStart: 0, trimEnd: 0 }],
		}] as unknown as TProject["scenes"][number]["tracks"]["overlay"];
		const media = Promise.withResolvers<MediaAsset[]>();
		const loadFonts = spyOn(fonts, "loadFontsChecked").mockReturnValue(new Promise<boolean>(() => {}));
		const realWaitAtMost = abortUtils.waitAtMost;
		const waitAtMost = spyOn(abortUtils, "waitAtMost").mockImplementation((work) => realWaitAtMost(work, 5));
		// Fonts load only in a browser.
		const original = Object.getOwnPropertyDescriptor(globalThis, "document");
		if (typeof globalThis.document === "undefined") Object.defineProperty(globalThis, "document", { value: {}, configurable: true, writable: true });
		try {
			stub({
				ensureMigrations: async () => {},
				loadProject: async () => ({ project: structuredClone(stored) }),
				loadAllMediaAssets: () => media.promise,
				saveProject: async () => {},
			});
			const opening = editor.project.loadProject({ id: "p" });
			await wait(20);
			expect(loadFonts).toHaveBeenCalledWith({ fonts: [{ family: "Lobster", bold: false, italic: false }] });
			expect(editor.project.getIsLoading()).toBe(true);
			media.resolve([]);
			await opening;
			expect(editor.project.getIsLoading()).toBe(false);
			expect(waitAtMost).toHaveBeenCalledWith(expect.any(Promise), OPEN_FONT_WAIT_MS);
			// The wait is capped (stubbed to 5 ms above); the real cap keeps the loading screen up half a second at most.
			expect(OPEN_FONT_WAIT_MS).toBeLessThanOrEqual(500);
		} finally {
			if (original) Object.defineProperty(globalThis, "document", original);
			else Reflect.deleteProperty(globalThis, "document");
			loadFonts.mockRestore();
			waitAtMost.mockRestore();
		}
	});
});

describe("missing media", () => {
	test("a stored file that cannot be read is reported, not silently dropped, and can be retried", async () => {
		const editor = await load(project("p", new Date(0)), { assets: [asset("a")], failed: ["b"] });
		expect(editor.media.getMissingMedia()).toEqual([{ id: "b", name: "b", error: "Media cannot be read" }]);
		// Policy: loading finished, so ready; the agent sees what is missing and decides.
		expect(agentReadiness()).toMatchObject({ ready: true, mediaLoaded: true, missingMedia: [{ id: "b" }] });
		stub({ loadMediaAsset: async ({ id }: { id: string }) => asset(id) });
		expect(await editor.media.retryMissingMedia({ projectId: "p" })).toEqual([]);
		expect(editor.media.getAssets().map((m) => m.id).sort()).toEqual(["a", "b"]);
		expect(agentReadiness().missingMedia).toEqual([]);
	});

	test("the missing-media toast's Retry is in the page's language (#1432)", async () => {
		const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { documentElement: { lang: "id", dataset: {} } } });
		const error = spyOn(toast, "error").mockImplementation(() => "missing");
		try {
			await load(project("p", new Date(0)), { assets: [asset("a")], failed: ["b"] });
			const missing = error.mock.calls.find(([, options]) => (options as { id?: string } | undefined)?.id === "missing-media-p");
			expect((missing?.[1] as { action?: { label?: string } } | undefined)?.action?.label).toBe("Coba lagi");
		} finally {
			error.mockRestore();
			if (previous) Object.defineProperty(globalThis, "document", previous);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	test("media the timeline uses but storage does not list is reported on open, and a retry reads it back", async () => {
		// A removal reached the disk before the timeline's save: the saved timeline still uses "gone".
		const stored = project("p", new Date(0));
		stored.scenes[0].tracks.main.elements = [
			{ id: "clip", name: "Interview", type: "video", mediaId: "gone", startTime: 0, duration: 30, trimStart: 0, trimEnd: 0, params: {} },
			{ id: "logo", name: "Logo", type: "image", mediaId: "a", startTime: 30, duration: 30, trimStart: 0, trimEnd: 0, params: {} },
		] as unknown as TProject["scenes"][number]["tracks"]["main"]["elements"];
		const editor = await load(stored, { assets: [asset("a")] });
		expect(editor.media.getMissingMedia()).toEqual([{ id: "gone", name: "Interview", error: "not in storage" }]);
		expect(agentReadiness()).toMatchObject({ ready: true, mediaLoaded: true, missingMedia: [{ id: "gone" }] });
		// The bytes are still there: a retry brings the media back.
		stub({ loadMediaAsset: async ({ id }: { id: string }) => asset(id) });
		expect(await editor.media.retryMissingMedia({ projectId: "p" })).toEqual([]);
		expect(editor.media.getAssets().map((m) => m.id).sort()).toEqual(["a", "gone"]);
	});

	test("relinking missing media stops reporting it once no clip uses it, and Undo reports it again (#1432)", async () => {
		const { ReplaceClipMediaCommand } = await import("@/commands");
		const stored = project("p", new Date(0));
		const clip = (id: string, locked = false) => ({ id, name: "Interview", type: "video", mediaId: "gone", startTime: 0, duration: 30, trimStart: 0, trimEnd: 0, params: {}, ...(locked ? { locked } : {}) });
		stored.scenes[0].tracks.main.elements = [clip("one"), clip("two", true)] as unknown as TProject["scenes"][number]["tracks"]["main"]["elements"];
		const fresh = { ...asset("fresh"), type: "video", duration: 60 } as MediaAsset;
		const editor = await load(stored, { assets: [fresh] });
		const dismiss = spyOn(toast, "dismiss");
		const error = spyOn(toast, "error").mockImplementation(() => "missing");
		try {
			const media = { id: "fresh", type: "video", duration: 60 } as const;
			// A locked clip still shows the missing file: it stays missing.
			editor.command.execute({ command: new ReplaceClipMediaCommand({ fromId: "gone", media }) });
			expect(editor.media.getMissingMedia().map(({ id }) => id)).toEqual(["gone"]);
			editor.command.undo();
			editor.timeline.updateElements({ updates: [{ trackId: "t-main", elementId: "two", patch: { locked: false } }] });
			dismiss.mockClear();
			error.mockClear();
			editor.command.execute({ command: new ReplaceClipMediaCommand({ fromId: "gone", media }) });
			expect(editor.media.getMissingMedia()).toEqual([]);
			expect(agentReadiness().missingMedia).toEqual([]);
			expect(dismiss.mock.calls.map(([id]) => id)).toContain("missing-media-p");
			expect(error).not.toHaveBeenCalled();
			editor.command.undo();
			expect(editor.media.getMissingMedia()).toEqual([{ id: "gone", name: "Interview", error: "not in storage" }]);
			expect(error.mock.calls.some(([, options]) => (options as { id?: string } | undefined)?.id === "missing-media-p")).toBe(true);
			editor.command.redo();
			expect(editor.media.getMissingMedia()).toEqual([]);
		} finally {
			dismiss.mockRestore();
			error.mockRestore();
		}
	});

	test("a retry still reading when a relink drops the media does not list it again (#1432)", async () => {
		const { ReplaceClipMediaCommand } = await import("@/commands");
		const stored = project("p", new Date(0));
		stored.scenes[0].tracks.main.elements = [
			{ id: "one", name: "Interview", type: "video", mediaId: "gone", startTime: 0, duration: 30, trimStart: 0, trimEnd: 0, params: {} },
		] as unknown as TProject["scenes"][number]["tracks"]["main"]["elements"];
		const editor = await load(stored, { assets: [{ ...asset("fresh"), type: "video", duration: 60 } as MediaAsset] });
		const error = spyOn(toast, "error").mockImplementation(() => "missing");
		const pending = Promise.withResolvers<null>();
		stub({ loadMediaAsset: async () => pending.promise });
		try {
			const retry = editor.media.retryMissingMedia({ projectId: "p" });
			await Bun.sleep(0);
			editor.command.execute({ command: new ReplaceClipMediaCommand({ fromId: "gone", media: { id: "fresh", type: "video", duration: 60 } }) });
			expect(editor.media.getMissingMedia()).toEqual([]);
			error.mockClear();
			pending.resolve(null);
			expect(await retry).toEqual([]);
			expect(editor.media.getMissingMedia()).toEqual([]);
			expect(error).not.toHaveBeenCalled();
			// Undo shows the file missing again, as before.
			editor.command.undo();
			expect(editor.media.getMissingMedia().map(({ id }) => id)).toEqual(["gone"]);
		} finally {
			pending.resolve(null);
			error.mockRestore();
		}
	});

	test("a read that succeeds after a relink dropped the media puts it back in the bin, and an Undo of the relink leaves it there", async () => {
		const { ReplaceClipMediaCommand } = await import("@/commands");
		const stored = project("p", new Date(0));
		stored.scenes[0].tracks.main.elements = [
			{ id: "one", name: "Interview", type: "video", mediaId: "gone", startTime: 0, duration: 30, trimStart: 0, trimEnd: 0, params: {} },
		] as unknown as TProject["scenes"][number]["tracks"]["main"]["elements"];
		const editor = await load(stored, { assets: [{ ...asset("fresh"), type: "video", duration: 60 } as MediaAsset] });
		const error = spyOn(toast, "error").mockImplementation(() => "missing");
		const pending = Promise.withResolvers<MediaAsset>();
		stub({ loadMediaAsset: async () => pending.promise });
		try {
			const retry = editor.media.retryMissingMedia({ projectId: "p" });
			await Bun.sleep(0);
			editor.command.execute({ command: new ReplaceClipMediaCommand({ fromId: "gone", media: { id: "fresh", type: "video", duration: 60 } }) });
			pending.resolve({ ...asset("gone"), type: "video", duration: 30 } as MediaAsset);
			expect(await retry).toEqual([]);
			expect(editor.media.getAssets().map(({ id }) => id).sort()).toEqual(["fresh", "gone"]);
			editor.command.undo();
			// The clip uses it again, and it is in the bin, read well: not missing.
			expect(editor.media.getMissingMedia()).toEqual([]);
			expect(editor.media.getAssets().map(({ id }) => id).sort()).toEqual(["fresh", "gone"]);
		} finally {
			error.mockRestore();
		}
	});

	test("an export's retry of media the timeline uses still lists a failed read that was not listed before", async () => {
		const stored = project("p", new Date(0));
		stored.scenes[0].tracks.main.elements = [
			{ id: "l", name: "Logo", type: "image", mediaId: "logo", startTime: 0, duration: 30, trimStart: 0, trimEnd: 0, params: {} },
		] as unknown as TProject["scenes"][number]["tracks"]["main"]["elements"];
		const editor = await load(stored, { assets: [asset("logo")] });
		const error = spyOn(toast, "error").mockImplementation(() => "missing");
		stub({ loadMediaAsset: async () => null });
		try {
			expect(editor.media.getMissingMedia()).toEqual([]);
			const failures = [{ id: "logo", name: "Logo", error: "Media type does not match the timeline reference", unreadable: true }];
			expect((await editor.media.retryMissingMedia({ projectId: "p", failures })).map(({ id }) => id)).toEqual(["logo"]);
		} finally {
			error.mockRestore();
		}
	});

	test("the storage loader reports every unreadable file", async () => {
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (url: string) => (/\/media$/.test(String(url))
			? new Response(JSON.stringify([{ id: "a", name: "A", type: "image" }, { id: "b", name: "B", type: "image" }]))
			: String(url).endsWith("/b") ? new Response(null, { status: 404 }) : new Response(new Blob(["x"])))) as typeof fetch;
		try {
			const failed: string[] = [];
			const assets = await new StorageService().loadAllMediaAssets({ projectId: "p", onFailed: ({ id }) => failed.push(id) });
			expect(assets.map((a) => a.id)).toEqual(["a"]);
			expect(failed).toEqual(["b"]);
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	test("toast and export retries share a read, and a stale export result skips the restored asset", async () => {
		const editor = await load(project("p", new Date(0)), { failed: ["b"] });
		const failures = editor.media.getMissingMedia();
		const restored = { ...asset("b"), url: "blob:restored" };
		const pending = Promise.withResolvers<MediaAsset>();
		const read = mock(() => pending.promise);
		stub({ loadMediaAsset: read });

		const toastRetry = editor.media.retryMissingMedia({ projectId: "p" });
		const exportRetry = editor.media.retryMissingMedia({ projectId: "p", failures });
		pending.resolve(restored);
		expect(await Promise.all([toastRetry, exportRetry])).toEqual([[], []]);
		expect(read).toHaveBeenCalledTimes(1);
		expect(editor.media.getAssets()).toEqual([restored]);

		expect(await editor.media.retryMissingMedia({ projectId: "p", failures })).toEqual([]);
		expect(read).toHaveBeenCalledTimes(1);
	});

	test("a batch retry publishes assets and failures together after all reads", async () => {
		const editor = await load(project("p", new Date(0)), { failed: ["a", "b", "c"] });
		const pending = Promise.withResolvers<null>();
		stub({ loadMediaAsset: async ({ id }: { id: string }) => id === "c" ? pending.promise : asset(id) });
		const changed = mock(() => {});
		const unsubscribe = editor.media.subscribe(changed);
		const retry = editor.media.retryMissingMedia({ projectId: "p" });
		try {
			await Bun.sleep(0);
			expect(editor.media.getAssets()).toEqual([]);
			expect(editor.media.getMissingMedia().map(({ id }) => id)).toEqual(["a", "b", "c"]);
			pending.resolve(null);
			expect(await retry).toEqual([{ id: "c", name: "c", error: "not in storage" }]);
			expect(editor.media.getAssets().map(({ id }) => id).sort()).toEqual(["a", "b"]);
			expect(changed).toHaveBeenCalledTimes(1);
		} finally {
			pending.resolve(null);
			await retry;
			unsubscribe();
		}
	});
});

/** Renames the main scene: an edit the save manager sees, and visible in what is written. */
function edit(editor: ReturnType<typeof EditorCore.getInstance>, label: string) {
	const scenes = editor.scenes.getScenes().map((scene) => (scene.isMain ? { ...scene, name: label } : scene));
	editor.scenes.setScenes({ scenes, activeSceneId: editor.scenes.getActiveScene().id });
}
const mainName = (stored: TProject) => stored.scenes.find((scene) => scene.isMain)?.name;

/**
 * Storage held in memory: saveProject writes a copy, loadProject reads one. `writes` lists every write
 * in order; the hooks can hold or fail a read, a media load or a write.
 */
function memoryDisk(stored: TProject[]) {
	const files = new Map(stored.map((p) => [p.metadata.id, structuredClone(p)]));
	const writes: { id: string; main: string | undefined; scenes: number }[] = [];
	const viewWrites: { id: string; navigation: ProjectNavigation }[] = [];
	const hooks: {
		read?: (id: string) => Promise<void> | void;
		media?: (projectId: string) => Promise<void> | void;
		write?: (project: TProject) => Promise<void> | void;
		rename?: (id: string) => Promise<void> | void;
		navigation?: () => Promise<void> | void;
	} = {};
	stub({
		ensureMigrations: async () => {},
		loadProject: async ({ id }: { id: string }) => {
			// What a slow read returns is the file as it was when the read started.
			const file = files.get(id);
			const copy = file ? structuredClone(file) : null;
			await hooks.read?.(id);
			return copy ? { project: copy } : null;
		},
		loadAllMediaAssets: async ({ projectId }: { projectId: string }) => {
			await hooks.media?.(projectId);
			return [];
		},
		saveProject: async ({ project: written }: { project: TProject }) => {
			writes.push({ id: written.metadata.id, main: mainName(written), scenes: written.scenes.length });
			await hooks.write?.(written);
			files.set(written.metadata.id, structuredClone(written));
		},
		saveProjectNavigation: async ({ id, navigation }: { id: string; navigation: ProjectNavigation }) => {
			viewWrites.push({ id, navigation });
			await hooks.navigation?.();
		},
		// Applied to the stored copy at the moment it is written (see DiskAdapter.update).
		renameProject: async ({ id, name }: { id: string; name: string }) => {
			await hooks.rename?.(id);
			const file = files.get(id);
			if (!file) return null;
			file.metadata = { ...file.metadata, name, updatedAt: new Date() };
			return file.metadata;
		},
	});
	return { files, writes, viewWrites, hooks };
}
const gate = () => {
	let open!: () => void;
	let fail!: (error: Error) => void;
	const promise = new Promise<void>((resolve, reject) => {
		open = resolve;
		fail = reject;
	});
	return { promise, open, fail };
};

describe("removing used media", () => {
	async function setup() {
		const a = project("a", new Date(0));
		const b = project("b", new Date(0));
		const assets = ["first", "second"].map(asset);
		const editor = await load(a, { assets });
		const disk = memoryDisk([a, b]);
		for (const [index, { id }] of assets.entries()) {
			editor.timeline.insertElement({
				element: buildElementFromMedia({
					mediaId: id, mediaType: "image", name: id,
					startTime: roundMediaTime({ time: 120_000 * index }),
					duration: roundMediaTime({ time: 120_000 }),
				}),
				placement: { mode: "auto" },
			});
		}
		expect(await editor.save.flush()).toBe(true);
		const remove = mock(async () => {});
		const restore = mock(async () => {});
		const stored = mock(async () => true);
		stub({ deleteMediaAsset: remove, saveMediaAsset: restore, hasStoredMediaAsset: stored });
		return { editor, disk, remove, restore, stored };
	}

	test("undo before the write keeps the bytes, and a second removal waits again", async () => {
		const { editor, disk, remove, restore } = await setup();
		const drop = () => editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		drop();
		expect(remove).not.toHaveBeenCalled();
		editor.command.undo();
		expect(await editor.save.flush()).toBe(true);
		expect(restore).not.toHaveBeenCalled();
		expect(remove).not.toHaveBeenCalled();

		editor.command.redo();
		editor.command.undo();
		drop();
		const writing = gate();
		disk.hooks.write = () => writing.promise;
		const saved = editor.save.flush();
		expect(remove).not.toHaveBeenCalled();
		expect(restore).not.toHaveBeenCalled();
		writing.open();
		expect(await saved).toBe(true);
		await until(() => remove.mock.calls.length === 1);
		expect(remove).toHaveBeenCalledWith({ projectId: "a", id: "first", preserveForUndo: true });
	});

	test("undo before the write restores the media when another tab deleted it meanwhile", async () => {
		const { editor, remove, restore, stored } = await setup();
		stored.mockImplementation(async () => false);
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		editor.command.undo();
		await until(() => restore.mock.calls.length === 1);
		expect(remove).not.toHaveBeenCalled();
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["first", "second"]);
	});

	test("undo before the write restores deleted bytes after a project switch", async () => {
		const { editor, restore, stored } = await setup();
		const checking = gate();
		stored.mockImplementation(async () => {
			await checking.promise;
			return false;
		});
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		editor.command.undo();
		await editor.project.loadProject({ id: "b" });
		checking.open();
		await until(() => restore.mock.calls.length === 1);
		expect(restore).toHaveBeenCalledWith(expect.objectContaining({ projectId: "a", mediaAsset: expect.objectContaining({ id: "first" }) }));
	});

	test("a redo during the undo's storage check sends only the delete", async () => {
		const { editor, remove, restore, stored } = await setup();
		const checking = gate();
		stored.mockImplementation(async () => {
			await checking.promise;
			return false;
		});
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		editor.command.undo();
		editor.save.stop();
		editor.command.redo();
		checking.open();
		await until(() => remove.mock.calls.length === 1);
		await editor.media.settleBinWrites("a");
		expect(restore).not.toHaveBeenCalled();
	});

	test("a media list that cannot be read says so and loads again from Retry", async () => {
		const { editor } = await setup();
		const assets = editor.media.getAssets();
		const read = mock(async (): Promise<MediaAsset[]> => { throw new Error("The server is away"); });
		stub({ loadAllMediaAssets: read });
		const told = spyOn(toast, "error").mockReturnValue("told");
		const logged = spyOn(console, "error").mockImplementation(() => {});
		try {
			await editor.media.loadProjectMedia({ projectId: "a" });
			expect(told).toHaveBeenCalledTimes(1);
			const { action } = told.mock.calls[0][1] as unknown as { action: { onClick: () => void } };
			read.mockImplementation(async () => assets);
			action.onClick();
			await until(() => editor.media.getAssets().length === assets.length);
			expect(read).toHaveBeenCalledTimes(2);
		} finally {
			told.mockRestore();
			logged.mockRestore();
		}
	});

	test("a removal while the project media reloads stays removed", async () => {
		const { editor } = await setup();
		const assets = editor.media.getAssets();
		const loading = gate();
		stub({ loadAllMediaAssets: async () => {
			await loading.promise;
			return assets.map((item) => ({ ...item }));
		} });
		const reload = editor.media.loadProjectMedia({ projectId: "a" });
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		loading.open();
		await reload;
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["second"]);
	});

	test("a saved waiter lets go of its signal", async () => {
		const { editor } = await setup();
		const session = editor.save.getCurrent()!;
		const controller = new AbortController();
		const release = spyOn(controller.signal, "removeEventListener");
		editor.save.markNavigationDirty();
		const saved = session.whenSaved(undefined, controller.signal);
		expect(await session.settle()).toBe(true);
		expect(await saved).not.toBeNull();
		expect(release).toHaveBeenCalledWith("abort", expect.any(Function));
	});

	test("undo drops the waiting removal", async () => {
		const { editor } = await setup();
		const session = editor.save.getCurrent()!;
		const waiters = () => (session as unknown as { savedWaiters: unknown[] }).savedWaiters.length;
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		expect(waiters()).toBe(1);
		editor.command.undo();
		expect(waiters()).toBe(0);
	});

	test("a navigation write after the clip's deletion still sends the delete", async () => {
		const { editor, disk, remove } = await setup();
		const { main } = editor.scenes.getActiveScene().tracks;
		const first = main.elements.find((clip) => "mediaId" in clip && clip.mediaId === "first")!;
		editor.timeline.deleteElements({ elements: [{ trackId: main.id, elementId: first.id }] });
		expect(await editor.save.flush()).toBe(true);
		const writes = disk.writes.length;
		editor.save.markNavigationDirty();
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		expect(remove).not.toHaveBeenCalled();
		// Only the navigation record is written: the project file is the one saved after the deletion.
		expect(await editor.save.getCurrent()!.settle()).toBe(true);
		expect(disk.writes).toHaveLength(writes);
		expect(disk.viewWrites.length).toBeGreaterThan(0);
		await until(() => remove.mock.calls.length === 1);
		expect(remove).toHaveBeenCalledWith({ projectId: "a", id: "first", preserveForUndo: true });
	});

	test("two removals survive a project switch and a failed save", async () => {
		const { editor, disk, remove } = await setup();
		let attempts = 0;
		const writing = gate();
		disk.hooks.write = async () => {
			if (++attempts === 1) throw new Error("Disk unavailable");
			await writing.promise;
		};
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		editor.media.removeMediaAsset({ projectId: "a", id: "second" });
		await editor.project.loadProject({ id: "b" });
		await until(() => attempts === 2);
		expect(remove).not.toHaveBeenCalled();
		writing.open();
		await until(() => remove.mock.calls.length === 2);
		expect(remove).toHaveBeenCalledWith({ projectId: "a", id: "first", preserveForUndo: true });
		expect(remove).toHaveBeenCalledWith({ projectId: "a", id: "second", preserveForUndo: true });
	});

	test("an asset waits for the earlier removal of its last clip to save", async () => {
		const { editor, disk, remove } = await setup();
		const { main } = editor.scenes.getActiveScene().tracks;
		const first = main.elements.find((clip) => "mediaId" in clip && clip.mediaId === "first")!;
		editor.timeline.deleteElements({ elements: [{ trackId: main.id, elementId: first.id }] });
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		const writing = gate();
		disk.hooks.write = () => writing.promise;
		const saved = editor.save.flush();
		expect(remove).not.toHaveBeenCalled();
		writing.open();
		expect(await saved).toBe(true);
		await until(() => remove.mock.calls.length === 1);
		expect(remove).toHaveBeenCalledWith({ projectId: "a", id: "first", preserveForUndo: true });
	});

	test.each(["clean", "saving off", "no session"])("deletes immediately when %s", async (mode) => {
		const { editor, remove } = await setup();
		editor.media.setAssets({ assets: [...editor.media.getAssets(), asset("unused")] });
		if (mode === "saving off") editor.save.stop();
		if (mode === "no session") editor.save.discardProject("a");
		editor.media.removeMediaAsset({ projectId: "a", id: "unused" });
		expect(remove).toHaveBeenCalledWith({ projectId: "a", id: "unused", preserveForUndo: true });
	});

	test("undo after deletion can save while the asset upload is pending", async () => {
		const { editor, disk, remove, restore } = await setup();
		editor.media.removeMediaAsset({ projectId: "a", id: "first" });
		expect(await editor.save.flush()).toBe(true);
		await until(() => remove.mock.calls.length === 1);
		const restoring = gate();
		restore.mockImplementation(() => restoring.promise);
		const writes = disk.writes.length;
		editor.command.undo();
		try {
			expect(await editor.save.flush()).toBe(true);
			expect(restore).toHaveBeenCalledTimes(1);
			expect(disk.writes).toHaveLength(writes + 1);
		} finally {
			restoring.open();
			await editor.media.settleBinWrites("a");
		}
	});

	test("undo goes ahead when the deletion's reply does not come in time", async () => {
		const { editor, remove, restore } = await setup();
		editor.media.setAssets({ assets: [...editor.media.getAssets(), asset("unused")] });
		editor.media.binWriteWaitMs = 30;
		const deleting = gate();
		remove.mockImplementationOnce(() => deleting.promise);
		try {
			editor.media.removeMediaAsset({ projectId: "a", id: "unused" });
			await until(() => remove.mock.calls.length === 1);
			editor.command.undo();
			await wait(5);
			expect(restore).not.toHaveBeenCalled();
			// The server runs requests that reached it in order: the restore is sent after the wait.
			await until(() => restore.mock.calls.length === 1);
		} finally {
			deleting.open();
			await editor.media.settleBinWrites("a");
		}
	});

	test("undo waits for a slow deletion's reply, and redo waits for the restore", async () => {
		const { editor, remove, restore } = await setup();
		editor.media.setAssets({ assets: [...editor.media.getAssets(), asset("unused")] });
		const deleting = gate();
		const restoring = gate();
		remove.mockImplementationOnce(() => deleting.promise);
		restore.mockImplementationOnce(() => restoring.promise);
		editor.media.removeMediaAsset({ projectId: "a", id: "unused" });
		editor.command.undo();
		try {
			await until(() => remove.mock.calls.length === 1);
			await wait(20);
			// The server keeps the file for the Undo only once the delete is done: the Undo goes after it.
			expect(restore).not.toHaveBeenCalled();
			deleting.open();
			await until(() => restore.mock.calls.length === 1);
			editor.command.redo();
			expect(remove).toHaveBeenCalledTimes(1);
			restoring.open();
			await until(() => remove.mock.calls.length === 2);
		} finally {
			deleting.open();
			restoring.open();
			await editor.media.settleBinWrites("a");
		}
	});

	describe("read from the server", () => {
		const served = (id: string) => new RemoteMediaFile({ name: `${id}.mp4`, type: "video/mp4", size: 4, lastModified: 7, url: `/media/${id}` });
		/** Serves each file's bytes (the id), listing what was read. */
		function serve() {
			const reads: string[] = [];
			const realFetch = globalThis.fetch;
			globalThis.fetch = (async (url: string) => {
				reads.push(String(url));
				return new Response(String(url).split("/").pop());
			}) as unknown as typeof fetch;
			return { reads, restore: () => { globalThis.fetch = realFetch; } };
		}
		async function setupServed() {
			const context = await setup();
			const file = served("clip");
			context.editor.media.setAssets({ assets: [...context.editor.media.getAssets(), { ...asset("clip"), type: "video", file }] });
			return { ...context, file };
		}

		test("Undo when the server no longer has its file takes it out of the bin again and says why; Redo still removes its clips", async () => {
			const { editor, remove, restore } = await setupServed();
			editor.timeline.insertElement({
				element: buildElementFromMedia({
					mediaId: "clip", mediaType: "image", name: "clip",
					startTime: roundMediaTime({ time: 240_000 }), duration: roundMediaTime({ time: 120_000 }),
				}),
				placement: { mode: "auto" },
			});
			const clips = () => {
				const { main, overlay } = editor.scenes.getActiveScene().tracks;
				return [main, ...overlay].flatMap(({ elements }): readonly unknown[] => elements)
					.filter((element) => (element as { mediaId?: string }).mediaId === "clip").length;
			};
			expect(clips()).toBe(1);
			const notify = spyOn(toast, "error");
			const logged = spyOn(console, "error").mockImplementation(() => {});
			restore.mockImplementationOnce(async () => {
				throw new RemovedMediaGone("clip");
			});
			try {
				editor.media.removeMediaAsset({ projectId: "a", id: "clip" });
				await until(() => remove.mock.calls.length === 1);
				expect(clips()).toBe(0);
				editor.command.undo();
				expect(editor.media.getAssets().some(({ id }) => id === "clip")).toBe(true);
				await until(() => notify.mock.calls.length > 0);
				// As after a reload: the bin no longer lists it; its clips are back, their media missing.
				expect(editor.media.getAssets().map(({ id }) => id)).not.toContain("clip");
				expect(clips()).toBe(1);
				expect(String(notify.mock.calls[0]?.[0])).toContain("“clip”: its file is no longer on the server");

				// Redo removes the clips again; there is nothing left to delete or to put back.
				editor.command.redo();
				expect(clips()).toBe(0);
				editor.command.undo();
				expect(clips()).toBe(1);
				await editor.media.settleBinWrites("a");
				expect([remove.mock.calls.length, restore.mock.calls.length, notify.mock.calls.length]).toEqual([1, 1, 1]);
			} finally {
				notify.mockRestore();
				logged.mockRestore();
				await editor.media.settleBinWrites("a");
			}
		});

		test("removing it reads none of its bytes, and Undo brings back the same file, still on the server", async () => {
			const { editor, remove, restore, file } = await setupServed();
			const server = serve();
			try {
				editor.media.removeMediaAsset({ projectId: "a", id: "clip" });
				await until(() => remove.mock.calls.length === 1);
				// The server keeps the file for Undo (see removeMedia): nothing is copied into the tab.
				expect(server.reads).toEqual([]);
				editor.command.undo();
				const back = editor.media.getAssets().find(({ id }) => id === "clip");
				expect(back?.file).toBe(file);
				expect(back?.url).toBe("/media/clip");
				await until(() => restore.mock.calls.length === 1);
				expect((restore.mock.calls[0] as unknown as [{ mediaAsset: MediaAsset }])[0].mediaAsset.file).toBe(file);
				expect(server.reads).toEqual([]);
			} finally {
				server.restore();
				await editor.media.settleBinWrites("a");
			}
		});
	});
});
/** Resolves once `check` holds, checking every few ms (test helper only). */
async function until(check: () => boolean, timeoutMs = 2000) {
	const deadline = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > deadline) throw new Error("condition not met in time");
		await wait(2);
	}
}

describe("failed saves", () => {
	test("discarding a conflict keeps local edits if reload fails and replaces them after a successful read", async () => {
		const editor = await load(project("p", new Date(0)));
		const stored = project("p", new Date(0));
		stored.scenes[0].name = "Saved by other tab";
		const disk = memoryDisk([stored]);
		disk.hooks.write = () => { throw new ProjectSaveConflict("saved-version"); };
		const notify = spyOn(toast, "error");
		try {
			edit(editor, "Pending local edit");
			expect(await editor.save.flush()).toBe(false);
			const button = notify.mock.calls.at(-1)?.[1]?.cancel;
			if (!isValidElement<{ onClick: () => void }>(button)) throw new Error("Missing discard action");
			disk.hooks.read = () => { throw new Error("Unavailable"); };
			button.props.onClick();
			await until(() => notify.mock.calls.some(([message]) => String(message).includes("Could not reload")));
			expect(mainName({ scenes: editor.scenes.getScenes() } as TProject)).toBe("Pending local edit");
			expect(editor.save.hasUnsavedChangesOf("p")).toBe(true);

			disk.hooks.read = undefined;
			button.props.onClick();
			await until(() => editor.scenes.getActiveScene().name === "Saved by other tab");
			expect(editor.save.hasUnsavedChangesOf("p")).toBe(false);
			expect(disk.writes).toHaveLength(1);
		} finally {
			notify.mockRestore();
		}
	});

	test("a conflicting save keeps the pending edits across a project switch and waits for explicit overwrite", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).retryDelaysMs = [5, 10];
		const disk = memoryDisk([project("p", new Date(0)), project("q", new Date(0))]);
		const attempts: { revision?: string; main: string | undefined }[] = [];
		stub({
			saveProject: async ({ project: written, saveRevision }: {
				project: TProject; saveRevision: { value?: string };
			}) => {
				attempts.push({ revision: saveRevision.value, main: mainName(written) });
				if (saveRevision.value !== "conflicting-version") throw new ProjectSaveConflict("conflicting-version");
			},
		});
		const notify = spyOn(toast, "error");
		try {
			edit(editor, "first pending edit");
			expect(await editor.save.flush()).toBe(false);
			edit(editor, "latest pending edit");
			await editor.project.loadProject({ id: "q" });
			await wait(40);
			expect(attempts).toEqual([{ revision: undefined, main: "first pending edit" }]);
			expect(editor.save.hasUnsavedChangesOf("p")).toBe(true);
			expect(await editor.save.settleProject("p")).toBeTruthy();
			expect(disk.writes).toEqual([]);
			const action = notify.mock.calls.at(-1)?.[1]?.action;
			if (!action || typeof action !== "object" || !("onClick" in action)) throw new Error("Missing overwrite action");
			action.onClick(new Event("click", { cancelable: true }) as unknown as Parameters<typeof action.onClick>[0]);
			await until(() => !editor.save.hasUnsavedChangesOf("p"));
			expect(attempts.at(-1)).toEqual({ revision: "conflicting-version", main: "latest pending edit" });
		} finally {
			notify.mockRestore();
		}
	});

	const dirty = async (failures: number, error = "EPERM: operation not permitted") => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).retryDelaysMs = [5, 10];
		(editor.save as any).outageDelayMs = 20;
		const disk = memoryDisk([project("p", new Date(0))]);
		let calls = 0;
		disk.hooks.write = () => {
			calls++;
			if (calls <= failures) throw new Error(error);
		};
		edit(editor, "edited");
		expect(await editor.save.flush()).toBe(false);
		return { editor, calls: () => calls };
	};

	test("are retried with backoff without any further edit", async () => {
		const { editor, calls } = await dirty(2);
		expect(agentReadiness()).toMatchObject({ ready: false, saveError: "EPERM: operation not permitted" });
		await wait(80);
		expect(calls()).toBe(3);
		expect(editor.save.getIsDirty()).toBe(false);
		expect(agentReadiness()).toMatchObject({ ready: true, saveError: null });
	});

	test("stop retrying after the backoff, then a manual retry saves", async () => {
		const { editor, calls } = await dirty(3);
		await wait(80);
		expect(calls()).toBe(3);
		await wait(40);
		expect(calls()).toBe(3);
		expect(agentReadiness().ready).toBe(false);
		editor.save.retry();
		expect(await editor.save.settle()).toBe(true);
		expect(calls()).toBe(4);
		expect(agentReadiness()).toMatchObject({ ready: true, saveError: null });
	});

	test("are retried while the server does not answer, until it does", async () => {
		const { editor, calls } = await dirty(6, SERVER_AWAY);
		await until(() => !editor.save.getIsDirty());
		expect(calls()).toBe(7);
		expect(agentReadiness()).toMatchObject({ ready: true, saveError: null });
	});

	test("are retried while the disk is full, until it has room", async () => {
		const { editor, calls } = await dirty(6, 'Storage failed (400): {"error":"Error: ENOSPC: no space left on device, write"}');
		await until(() => !editor.save.getIsDirty());
		expect(calls()).toBe(7);
	});

	test("of a closed project are retried while the server does not answer, until it does", async () => {
		const { editor, calls } = await dirty(6, SERVER_AWAY);
		editor.project.closeProject();
		await until(() => !editor.save.hasUnsavedChangesOf("p"));
		expect(calls()).toBe(7);
	});

	test("of a closed project stop after the backoff for any other error", async () => {
		const { editor, calls } = await dirty(6);
		editor.project.closeProject();
		// Backoff 5 + 10 ms, then nothing: an outage-style retry (20 ms) would have written again by now.
		await wait(150);
		expect(calls()).toBe(3);
		expect(editor.save.hasUnsavedChangesOf("p")).toBe(true);
	});

	test("settle gives up at its deadline even while a save hangs", async () => {
		const editor = await load(project("p", new Date(0)));
		const disk = memoryDisk([project("p", new Date(0))]);
		disk.hooks.write = () => new Promise(() => {});
		edit(editor, "edited");
		const started = Date.now();
		expect(await editor.save.settle({ timeoutMs: 40 })).toBe(false);
		expect(Date.now() - started).toBeLessThan(500);
	});

	test("a save that fails after stop() schedules no retry", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).retryDelaysMs = [10];
		const disk = memoryDisk([project("p", new Date(0))]);
		const write = gate();
		disk.hooks.write = () => write.promise;
		edit(editor, "edited");
		const saving = editor.save.flush();
		await wait(5);
		editor.save.stop();
		write.fail(new Error("EPERM: operation not permitted"));
		expect(await saving).toBe(false);
		await wait(40);
		expect(disk.writes.length).toBe(1);
	});
});

describe("the header's save status", () => {
	const status = (editor: ReturnType<typeof EditorCore.getInstance>) => saveStatusOf(editor.save.getCurrent());

	test("saving from an edit until it is on disk, then saved, with a few notifications and no timer of its own", async () => {
		const editor = await load(project("p", new Date(0)));
		const disk = memoryDisk([project("p", new Date(0))]);
		const write = gate();
		disk.hooks.write = () => write.promise;
		expect(status(editor)).toBe("saved");
		let notified = 0;
		const seen: string[] = [];
		const stop = editor.save.subscribe(() => { notified++; seen.push(status(editor)); });
		try {
			edit(editor, "one");
			// Told at once, not only when the write starts.
			expect(seen).toEqual(["saving"]);
			edit(editor, "two");
			expect(status(editor)).toBe("saving");
			const saving = editor.save.flush();
			await until(() => disk.writes.length === 1);
			expect(status(editor)).toBe("saving");
			write.open();
			expect(await saving).toBe(true);
			expect(status(editor)).toBe("saved");
			// The first edit, the write starting and the write ending.
			expect(notified).toBeLessThanOrEqual(4);
			expect(seen.at(-1)).toBe("saved");
		} finally {
			stop();
		}
	});

	test("failed while the last write failed, until a write succeeds, also for an error without a message", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).retryDelaysMs = [5, 5];
		const disk = memoryDisk([project("p", new Date(0))]);
		let calls = 0;
		disk.hooks.write = () => {
			calls++;
			if (calls === 1) throw new Error("EPERM: operation not permitted");
			if (calls === 2) throw new Error();
		};
		const seen: string[] = [];
		const errors: (string | null)[] = [];
		const stop = editor.save.subscribe(() => { seen.push(status(editor)); errors.push(editor.save.getCurrent()?.lastError ?? null); });
		try {
			edit(editor, "edited");
			expect(await editor.save.flush()).toBe(false);
			expect(seen.at(-1)).toBe("failed");
			expect(errors.at(-1)).toBe("EPERM: operation not permitted");
			await until(() => status(editor) === "saved");
			expect(calls).toBe(3);
			// The second failure was told with its own reason, and still read as failed.
			expect(errors).toContain("");
			expect(seen[errors.indexOf("")]).toBe("failed");
			expect(seen.at(-1)).toBe("saved");
		} finally {
			stop();
		}
	});

	test("hidden while no project is open or it is still opening", async () => {
		expect(status(EditorCore.getInstance())).toBe("hidden");
		const editor = await load(project("p", new Date(0)));
		expect(status(editor)).toBe("saved");
		editor.project.closeProject();
		expect(status(editor)).toBe("hidden");
	});
});

describe("savedAt", () => {
	test("is per project: from the stored project on load, then only from successful writes", async () => {
		const storedA = new Date("2026-01-01T00:00:00Z");
		const editor = await load(project("a", storedA));
		expect(agentReadiness().savedAt).toBe(storedA.toISOString());
		edit(editor, "unsaved");
		expect(agentReadiness().savedAt).toBe(storedA.toISOString());
		const before = Date.now();
		expect(await editor.project.saveCurrentProject()).toBe(true);
		const savedA = agentReadiness().savedAt!;
		expect(Date.parse(savedA)).toBeGreaterThanOrEqual(before);

		const storedB = new Date("2025-06-01T00:00:00Z");
		await load(project("b", storedB));
		expect(agentReadiness().savedAt).toBe(storedB.toISOString());
		stub({ saveProject: async () => { throw new Error("disk full"); } });
		expect(await editor.project.saveCurrentProject()).toBe(false);
		expect(agentReadiness()).toMatchObject({ savedAt: storedB.toISOString(), saveError: "disk full" });
		expect(editor.save.getLastSavedAt("a")?.toISOString()).toBe(savedA);
	});
});

describe("saving does not re-render the editor", () => {
	test("persisting keeps the active project object and does not notify project subscribers", async () => {
		const editor = await load(project("p", new Date(0)));
		const active = editor.project.getActive();
		let notified = 0;
		const unsubscribe = editor.project.subscribe(() => notified++);
		expect(await editor.project.saveCurrentProject()).toBe(true);
		unsubscribe();
		expect(editor.project.getActive()).toBe(active);
		expect(notified).toBe(0);
	});
});

describe("navigation and thumbnails", () => {
	/** A track with one title of two seconds. */
	const titleTrack = () => [{ id: "t-title", name: "Text", type: "text", hidden: false, elements: [{ id: "title", type: "text", name: "Title", startTime: 0, duration: 240_000, trimStart: 0, trimEnd: 0, params: { content: "Hi" } }] }] as never;

	const view = (scrollLeft: number) => ({ zoomLevel: 2, scrollLeft, playheadTime: roundMediaTime({ time: 0 }) });

	test("coalesces navigation and writes it for the outgoing project without saving its timeline", async () => {
		const a = project("a", new Date(0));
		a.scenes.push({ ...a.scenes[0], id: "second", isMain: false });
		const editor = await load(a);
		const disk = memoryDisk([a, project("b", new Date(0))]);
		await editor.scenes.switchToScene({ sceneId: "second" });
		const scroller = { scrollLeft: 11 } as HTMLDivElement;
		const zoom = new ZoomController({
			initialZoom: 2,
			configRef: { current: {
				minZoom: 1,
				getContainerEl: () => null,
				getTracksScrollEl: () => scroller,
				getRulerScrollEl: () => null,
				getCurrentPlayheadTime: () => editor.playback.getCurrentTime(),
				setTimelineViewState: (viewState) => editor.project.setTimelineViewState({ viewState }),
			} },
		});
		zoom.saveScrollPosition();
		scroller.scrollLeft = 23;
		zoom.saveScrollPosition();
		await editor.project.loadProject({ id: "b" });
		expect(await editor.save.settleProject("a")).toBeNull();
		expect(disk.writes).toEqual([]);
		expect(disk.viewWrites).toEqual([{
			id: "a", navigation: { currentSceneId: "second", timelineViewState: view(23) },
		}]);

		editor.project.setTimelineViewState({ viewState: view(23) });
		expect(await editor.save.settle()).toBe(true);
		editor.project.setTimelineViewState({ viewState: view(23) });
		expect(await editor.save.settle()).toBe(true);
		expect(disk.viewWrites.map(({ id }) => id)).toEqual(["a", "b"]);
	});

	describe("the playhead after seeks without the mouse", () => {
		const seconds = (value: number) => roundMediaTime({ time: value * 120_000 });
		const withText = (id: string, playhead: number) => {
			const stored = project(id, new Date(0));
			const text = { id: "text", type: "text", name: "text", startTime: 0, duration: seconds(60), trimStart: 0, trimEnd: 0, params: { content: "text" } };
			stored.scenes[0].tracks.overlay = [{ id: "t", name: "t", type: "text", hidden: false, elements: [text] }] as never;
			stored.timelineViewState = { zoomLevel: 2, scrollLeft: 7, playheadTime: seconds(playhead) };
			return stored;
		};
		const page = Object.assign(new EventTarget(), { hidden: false });
		const hide = (hidden: boolean) => { page.hidden = hidden; page.dispatchEvent(new Event("visibilitychange")); };
		const original = Object.getOwnPropertyDescriptor(globalThis, "document");
		// Both projects were open in this browser before.
		const kept = new Map<string, string>();
		const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		beforeEach(() => {
			page.hidden = false;
			Object.defineProperty(globalThis, "document", { value: page, configurable: true, writable: true });
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
			for (const id of ["a", "b"]) rememberVisit(id);
		});
		afterEach(() => {
			if (original) Object.defineProperty(globalThis, "document", original); else delete (globalThis as { document?: unknown }).document;
			if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage); else delete (globalThis as { localStorage?: unknown }).localStorage;
		});
		async function open(stored: TProject, others: TProject[] = []) {
			const editor = await load(stored);
			const disk = memoryDisk([stored, ...others]);
			return { editor, disk, leave: rememberPlayhead(editor), saved: () => disk.viewWrites.map(({ id, navigation }) => [id, navigation.timelineViewState?.playheadTime]) };
		}

		test("is stored on exit and nothing is written per seek", async () => {
			const { editor, disk, leave, saved } = await open(withText("a", 2));
			expect(editor.playback.getCurrentTime()).toBe(seconds(2));
			for (const at of [3, 4, 5]) editor.playback.seek({ time: seconds(at) });
			expect(editor.save.getIsDirty()).toBe(false);
			await editor.project.prepareExit();
			editor.project.closeProject();
			leave();
			expect(await editor.save.settleProject("a")).toBeNull();
			expect(saved()).toEqual([["a", seconds(5)]]);
			expect(disk.viewWrites[0].navigation.timelineViewState).toMatchObject({ zoomLevel: 2, scrollLeft: 7 });
			expect(disk.writes).toEqual([]);
		});

		test("is not taken from another computer: a project new to this browser opens at its start, and where it is left counts from then on", async () => {
			kept.clear();
			const { editor, leave, saved } = await open(withText("a", 30));
			expect(editor.playback.getCurrentTime()).toBe(seconds(0));
			editor.playback.seek({ time: seconds(4) });
			leave();
			await wait(5);
			expect(saved()).toEqual([["a", seconds(4)]]);
			const again = await open(withText("a", 4));
			expect(again.editor.playback.getCurrentTime()).toBe(seconds(4));
			again.leave();
		});

		test("closing with the playhead past the start finishes: the open preview's seek listener does not stop it", async () => {
			const { editor, leave } = await open(withText("a", 5));
			// The preview reads the last frame's time on every seek; the close moves the playhead back to 0.
			const lastFrameTimes: unknown[] = [];
			const stopListening = editor.playback.onSeek(() => lastFrameTimes.push(editor.timeline.getLastFrameTime()));
			try {
				expect(editor.playback.getCurrentTime()).toBe(seconds(5));
				expect(editor.media.getAssets().length + editor.scenes.getScenes().length).toBeGreaterThan(0);
				editor.project.closeProject();
				expect(editor.project.getActiveOrNull()).toBeNull();
				expect(lastFrameTimes.length).toBeGreaterThan(0);
				expect(editor.media.getAssets()).toEqual([]);
				expect(editor.scenes.getScenes()).toEqual([]);
			} finally {
				stopListening();
				leave();
			}
		});

		test("is written at once when the page is hidden, and only if it moved", async () => {
			const { editor, leave, saved } = await open(withText("a", 2));
			hide(true);
			hide(false);
			await wait(5);
			expect(saved()).toEqual([]);
			editor.playback.seek({ time: seconds(9) });
			hide(true);
			await wait(5);
			expect(saved()).toEqual([["a", seconds(9)]]);
			leave();
			hide(true);
			await wait(5);
			expect(saved()).toHaveLength(1);
		});

		test("is written at once when the editor is left without Exit", async () => {
			const { editor, leave, saved } = await open(withText("a", 2));
			editor.playback.seek({ time: seconds(9) });
			leave();
			await wait(5);
			expect(saved()).toEqual([["a", seconds(9)]]);
			expect(editor.save.hasUnsavedChanges()).toBe(false);
		});

		test("does not retry a failed save early", async () => {
			const { editor, disk } = await open(withText("a", 2));
			let writes = 0;
			disk.hooks.write = () => { writes++; throw new Error("disk full"); };
			edit(editor, "edited");
			expect(await editor.save.settle()).toBe(false);
			(editor.save as any).debounceMs = 5;
			editor.playback.seek({ time: seconds(9) });
			hide(true);
			await wait(40);
			expect(writes).toBe(1);
		});

		test("belongs to the project that was left", async () => {
			const { editor, leave, saved } = await open(withText("a", 2), [withText("b", 30)]);
			editor.playback.seek({ time: seconds(9) });
			const loading = editor.project.loadProject({ id: "b" });
			leave();
			await loading;
			leave();
			const leaveB = rememberPlayhead(editor);
			expect(editor.playback.getCurrentTime()).toBe(seconds(30));
			leaveB();
			expect(await editor.save.settleProject("a")).toBeNull();
			expect(await editor.save.settleProject("b")).toBeNull();
			expect(saved()).toEqual([["a", seconds(9)]]);
		});
	});

	test("a failed navigation write retries without serializing committed edits again", async () => {
		const a = project("a", new Date(0));
		const editor = await load(a);
		const disk = memoryDisk([a]);
		editor.project.setTimelineViewState({ viewState: view(23) });
		edit(editor, "new content");
		disk.hooks.navigation = () => { throw new Error("disk busy"); };
		expect(await editor.save.settle()).toBe(false);
		expect(mainName(disk.files.get("a")!)).toBe("new content");
		disk.hooks.navigation = undefined;
		editor.save.retry();
		expect(await editor.save.settle()).toBe(true);
		expect(disk.writes).toHaveLength(1);
		expect(disk.viewWrites).toHaveLength(2);
	});

	test("Exit does not wait for the thumbnail: it is drawn and saved after the project closes", async () => {
		const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const encode = mock((callback: BlobCallback, type?: string) => callback(new Blob(["image"], { type })));
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: { createElement: () => ({ width: 0, height: 0, toBlob: encode }) },
		});
		const rendering = gate();
		const render = spyOn(CanvasRenderer.prototype, "renderToCanvas").mockImplementation(() => rendering.promise);
		const saving = mock(async () => "/api/storage/projects/left/thumbnail?v=exit");
		const stored = project("left", new Date(0));
		memoryDisk([stored]);
		stub({ saveProjectThumbnail: saving });
		const modelTools = await (await import("@/model3d/graphics")).loadModelTools();
		const releaseModels = spyOn(modelTools, "releaseModels");
		try {
			const editor = await load(stored);
			const exiting = editor.project.prepareExit();
			// The first frame is still being drawn, and Exit is already done.
			expect(await Promise.race([exiting.then(() => true), wait(100).then(() => false)])).toBe(true);
			expect(render).toHaveBeenCalled();
			releaseModels.mockClear();
			editor.project.closeProject();
			expect(editor.project.getActiveOrNull()).toBeNull();
			// Closing lets go of the parsed 3D models, and again once the card's frame (which may load
			// them back) is drawn.
			expect(releaseModels).toHaveBeenCalledTimes(1);
			rendering.open();
			await until(() => saving.mock.calls.length > 0);
			expect(releaseModels).toHaveBeenCalledTimes(2);
			expect(saving).toHaveBeenCalledWith({ id: "left", thumbnail: expect.any(Blob) });
			await until(() => projectList.getProjects().find((entry) => entry.id === "left")?.thumbnail === "/api/storage/projects/left/thumbnail?v=exit");
		} finally {
			rendering.open();
			releaseModels.mockRestore();
			render.mockRestore();
			if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});

	test("Exit draws the card's thumbnail again only when the project changed since it was drawn", async () => {
		const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const kept = new Map<string, string>();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) },
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: { createElement: () => ({ width: 0, height: 0, toBlob: (callback: BlobCallback, type?: string) => callback(new Blob(["image"], { type })) }) },
		});
		let unreadable = false;
		const render = spyOn(CanvasRenderer.prototype, "renderToCanvas").mockImplementation(async function (this: InstanceType<typeof CanvasRenderer>) {
			if (unreadable) this.onMediaFailure?.("clip", new Error("unreadable"));
		});
		let missingFont = false;
		const fontsIn = spyOn(fonts, "loadFontsChecked").mockImplementation(async () => !missingFont);
		const saving = mock(async () => "/api/storage/projects/same/thumbnail?v=exit");
		const stored = project("same", new Date(0));
		memoryDisk([stored]);
		stub({ saveProjectThumbnail: saving });
		const leave = async (editor: ReturnType<typeof EditorCore.getInstance>) => {
			await editor.project.prepareExit();
			editor.project.closeProject();
			await wait(20);
		};
		try {
			// Never drawn from this browser: drawn once.
			await leave(await load(stored));
			await until(() => saving.mock.calls.length === 1);
			// Opened and left without a change: the card keeps its picture.
			await leave(await load(stored));
			expect(saving).toHaveBeenCalledTimes(1);
			expect(render).toHaveBeenCalledTimes(1);
			// Changed: drawn again.
			const editor = await load(stored);
			edit(editor, "changed");
			await leave(editor);
			await until(() => saving.mock.calls.length === 2);
			expect(render).toHaveBeenCalledTimes(2);
			// Text whose font did not come in: drawn in a fallback, saved, but drawn again on the next Exit.
			const titled = structuredClone(stored);
			titled.scenes[0].tracks.overlay = [{
				id: "t-title", name: "Text", type: "text", muted: false, hidden: false,
				elements: [{ id: "title", name: "Title", type: "text", params: { content: "Hi", fontFamily: "Lobster" }, startTime: 0, duration: 30, trimStart: 0, trimEnd: 0 }],
			}] as unknown as TProject["scenes"][number]["tracks"]["overlay"];
			missingFont = true;
			await leave(await load(titled));
			await until(() => saving.mock.calls.length === 3);
			await leave(await load(titled));
			await until(() => saving.mock.calls.length === 4);
			missingFont = false;
			await leave(await load(titled));
			await until(() => saving.mock.calls.length === 5);
			await leave(await load(titled));
			expect(saving).toHaveBeenCalledTimes(5);
			// Changed while the font is missing (saved, not remembered), then changed back: drawn again, since the
			// card shows the changed text.
			missingFont = true;
			const retitled = await load(titled);
			edit(retitled, "retitled");
			await leave(retitled);
			await until(() => saving.mock.calls.length === 6);
			missingFont = false;
			await leave(await load(titled));
			await until(() => saving.mock.calls.length === 7);
			// A medium that cannot be read: drawn, but the card the project has stays, and the next Exit tries again.
			unreadable = true;
			const broken = await load(titled);
			edit(broken, "broken media");
			const renders = render.mock.calls.length;
			await leave(broken);
			expect(render.mock.calls.length).toBe(renders + 1);
			expect(saving).toHaveBeenCalledTimes(7);
			unreadable = false;
			const readable = await load(titled);
			edit(readable, "broken media");
			await leave(readable);
			await until(() => saving.mock.calls.length === 8);
			// An image whose file did not load when the project opened is left out of the picture without a
			// failure from the renderer: the card stays too.
			const pictured = structuredClone(titled);
			pictured.scenes[0].tracks.overlay.push({
				id: "t-photo", name: "Photo", type: "video", muted: false, hidden: false,
				elements: [{ id: "photo", name: "Photo", type: "image", mediaId: "photo-file", params: {}, startTime: 0, duration: 30, trimStart: 0, trimEnd: 0 }],
			} as unknown as TProject["scenes"][number]["tracks"]["overlay"][number]);
			const drawn = render.mock.calls.length;
			await leave(await load(pictured, { failed: ["photo-file"] }));
			expect(render.mock.calls.length).toBe(drawn + 1);
			expect(saving).toHaveBeenCalledTimes(8);
			// Read as a video clip, the picture is not drawn either: the card stays.
			const mismatched = structuredClone(pictured);
			const photo = mismatched.scenes[0].tracks.overlay.at(-1)!.elements[0] as unknown as { type: string };
			photo.type = "video";
			const image = { id: "photo-file", name: "photo", type: "image", url: "blob:photo", file: new File(["x"], "photo.png", { type: "image/png" }) } as MediaAsset;
			await leave(await load(mismatched, { assets: [image] }));
			expect(saving).toHaveBeenCalledTimes(8);
			// A project without a card gets its first picture. One drawn later without a medium does not replace it,
			// even though the project was opened before that card was saved (its metadata has no card).
			const fresh = structuredClone(pictured);
			fresh.metadata = { ...fresh.metadata, id: "fresh", thumbnail: undefined };
			await leave(await load(fresh, { assets: [image] }));
			await until(() => saving.mock.calls.length === 9);
			await leave(await load(fresh, { failed: ["photo-file"] }));
			expect(saving).toHaveBeenCalledTimes(9);
			// While a project's first card is still uploading, a later picture missing a medium is not queued after it.
			const gate = Promise.withResolvers<string>();
			saving.mockImplementationOnce(() => gate.promise);
			const uploading = structuredClone(pictured);
			uploading.metadata = { ...uploading.metadata, id: "uploading", thumbnail: undefined };
			await leave(await load(uploading, { assets: [image] }));
			expect(saving).toHaveBeenCalledTimes(10);
			await leave(await load(uploading, { failed: ["photo-file"] }));
			gate.resolve("/api/storage/projects/uploading/thumbnail?v=1");
			await wait(20);
			expect(saving).toHaveBeenCalledTimes(10);
		} finally {
			fontsIn.mockRestore();
			render.mockRestore();
			if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
			else Reflect.deleteProperty(globalThis, "document");
			if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
			else Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	test("a project gets its card with the first save that shows something, when nobody watches, records or exports", async () => {
		const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const originalIdle = Object.getOwnPropertyDescriptor(globalThis, "requestIdleCallback");
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: { createElement: () => ({
				width: 0, height: 0, toBlob: (callback: BlobCallback, type?: string) => callback(new Blob(["image"], { type })),
				getContext: () => ({ drawImage() {}, getImageData: () => ({ data: pixels }) }),
			}) },
		});
		const black = new Uint8ClampedArray(64);
		const drawn = new Uint8ClampedArray(64).fill(200, 0, 32);
		let pixels = drawn;
		const idle: (() => void)[] = [];
		Object.defineProperty(globalThis, "requestIdleCallback", { configurable: true, value: (callback: () => void) => idle.push(callback) });
		const render = spyOn(CanvasRenderer.prototype, "renderToCanvas").mockImplementation(async () => {});
		const saving = mock(async () => "/api/storage/projects/new/thumbnail?v=1");
		try {
			const stored = project("new", new Date(0));
			stored.metadata.thumbnail = undefined;
			const editor = await load(stored);
			stub({ saveProjectThumbnail: saving });
			const save = async (whileWaiting = () => {}) => {
				expect(await editor.project.persistProject(editor.project.snapshotActive()!)).toBeNull();
				whileWaiting();
				idle.splice(0).forEach((run) => run());
				await wait(20);
			};
			const show = (from: number) => {
				const [scene] = editor.scenes.getScenes();
				const [track] = titleTrack() as unknown as { elements: { startTime: number }[] }[];
				track.elements[0].startTime = from;
				editor.scenes.setScenes({ scenes: [{ ...scene, tracks: { ...scene.tracks, overlay: [track] as never } }], activeSceneId: scene.id });
			};
			await editor.project.ensureThumbnail();
			await save();
			// Something, but not at the start: its picture would be as black.
			show(600_000);
			await save();
			expect(render).not.toHaveBeenCalled();
			show(0);
			const playing = spyOn(editor.playback, "getIsPlaying").mockReturnValue(true);
			await save();
			playing.mockRestore();
			const exporting = spyOn(editor.renderer, "isExportRunning").mockReturnValue(true);
			await save();
			exporting.mockRestore();
			const recording = spyOn(editor.voiceOver, "isCapturing").mockReturnValue(true);
			await save();
			recording.mockRestore();
			let started: { mockRestore(): void } | undefined;
			await save(() => { started = spyOn(editor.playback, "getIsPlaying").mockReturnValue(true); });
			started?.mockRestore();
			expect(render).not.toHaveBeenCalled();
			// Its title still fades in at the start: black, so it is not kept.
			pixels = black;
			await save();
			expect([render.mock.calls.length, saving.mock.calls.length]).toEqual([1, 0]);
			pixels = drawn;
			await save();
			expect(saving).toHaveBeenCalledTimes(1);
			expect(editor.project.getActive().metadata.thumbnail).toBe("/api/storage/projects/new/thumbnail?v=1");
			await save();
			expect(render).toHaveBeenCalledTimes(2);
		} finally {
			render.mockRestore();
			for (const [key, original] of [["document", originalDocument], ["requestIdleCallback", originalIdle]] as const) {
				if (original) Object.defineProperty(globalThis, key, original);
				else Reflect.deleteProperty(globalThis, key);
			}
		}
	});

	test("opening a 4K project completes before the mounted editor renders its compact thumbnail", async () => {
		const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const encode = mock((callback: BlobCallback, type?: string) => callback(new Blob(["image"], { type })));
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: { createElement: () => ({
				width: 0, height: 0, toBlob: encode,
				getContext: () => ({ drawImage() {}, getImageData: () => ({ data: Uint8ClampedArray.of(0, 0, 0, 255, 200, 0, 0, 255) }) }),
			}) },
		});
		const rendering = gate();
		const render = spyOn(CanvasRenderer.prototype, "renderToCanvas").mockImplementation(() => rendering.promise);
		const saving = mock(async () => "/api/storage/projects/4k/thumbnail");
		const uploading = Promise.withResolvers<string>();
		const stored = project("4k", new Date(0));
		stored.scenes[0].tracks.overlay = titleTrack();
		stored.metadata.thumbnail = undefined;
		stored.settings.canvasSize = { width: 3840, height: 2160 };
		const disk = memoryDisk([stored]);
		stub({ saveProjectThumbnail: saving });
		const editor = EditorCore.getInstance();
		const opening = editor.project.loadProject({ id: "4k" });
		try {
			expect(await Promise.race([opening.then(() => true), wait(100).then(() => false)])).toBe(true);
			expect(editor.project.getIsLoading()).toBe(false);
			expect(render).not.toHaveBeenCalled();
			const thumbnail = editor.project.ensureThumbnail();
			expect(render.mock.calls[0]?.[0].targetCanvas).toMatchObject({ width: 480, height: 270 });
			expect(saving).not.toHaveBeenCalled();
			rendering.open();
			await thumbnail;
			expect(editor.project.getActive().metadata.thumbnail).toBe("/api/storage/projects/4k/thumbnail");
			expect(encode).toHaveBeenCalledWith(expect.any(Function), "image/webp", 0.78);
			expect(saving).toHaveBeenCalledWith({ id: "4k", thumbnail: expect.any(Blob) });
			expect(disk.writes).toEqual([]);

			const snapshot = editor.project.snapshotActive()!;
			const duration = roundMediaTime({ time: 480_000 });
			expect(await editor.project.persistProject({
				...snapshot, metadata: { ...snapshot.metadata, duration },
			})).toBeNull();
			saving.mockImplementationOnce(() => uploading.promise);
			const exiting = editor.project.prepareExit();
			expect(await Promise.race([exiting.then(() => true), wait(100).then(() => false)])).toBe(true);
			editor.project.closeProject();
			const refreshed = "/api/storage/projects/4k/thumbnail?v=exit";
			uploading.resolve(refreshed);
			await until(() => projectList.getProjects()[0]?.thumbnail === refreshed);
			expect(projectList.getProjects()[0]?.duration).toBe(duration);
		} finally {
			rendering.open();
			uploading.resolve("/api/storage/projects/4k/thumbnail");
			await opening;
			render.mockRestore();
			if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});
});

describe("media manifest cache", () => {
	test("keeps the two most recent projects and forgets closed ones", async () => {
		let lists = 0;
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (url: string) => {
			if (/\/media$/.test(String(url))) {
				lists++;
				return new Response(JSON.stringify([{ id: "m", name: "m", type: "image" }]));
			}
			return new Response(new Blob(["x"]));
		}) as typeof fetch;
		try {
			const service = new StorageService();
			for (const id of ["p1", "p2", "p3"]) await service.loadAllMediaAssets({ projectId: id });
			expect(lists).toBe(3);
			await service.loadMediaAsset({ projectId: "p3", id: "m" });
			await service.loadMediaAsset({ projectId: "p2", id: "m" });
			expect(lists).toBe(3);
			await service.loadMediaAsset({ projectId: "p1", id: "m" });
			expect(lists).toBe(4);
			service.forgetMediaManifest({ projectId: "p1" });
			await service.loadMediaAsset({ projectId: "p1", id: "m" });
			expect(lists).toBe(5);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});

test("two quick duplicates of one project get different numbers", async () => {
	const a = project("a", new Date(0));
	const editor = await load(a);
	const disk = memoryDisk([a]);
	const reading = gate();
	let reads = 0;
	disk.hooks.read = async () => { if (++reads === 1) await reading.promise; };
	const first = editor.project.duplicateProjects({ ids: ["a"] });
	const second = editor.project.duplicateProjects({ ids: ["a"] });
	reading.open();
	const ids = [...await first, ...await second];
	const names = ids.map((id) => disk.files.get(id)?.metadata.name);
	expect(names).toEqual([`(1) ${a.metadata.name}`, `(2) ${a.metadata.name}`]);
});

test("a duplicate has the last edits: they are saved first, or it is not made", async () => {
	const editor = await load(project("a", new Date(0)));
	const disk = memoryDisk([project("a", new Date(0))]);
	const failed = spyOn(toast, "error");
	try {
		let full = true;
		disk.hooks.write = ({ metadata }) => { if (full && metadata.id === "a") throw new Error("The disk is full"); };
		edit(editor, "the last edit");
		editor.project.closeProject();
		await expect(editor.project.duplicateProjects({ ids: ["a"] })).rejects.toThrow("not saved yet");
		expect(disk.files.size).toBe(1);
		full = false;
		const [copy] = await editor.project.duplicateProjects({ ids: ["a"] });
		expect(mainName(disk.files.get(copy)!)).toBe("the last edit");
	} finally {
		failed.mockRestore();
	}
});

describe("project command history", () => {
	test.each([
		["after clearing history", false],
		["with stale entries retained", true],
	] as const)("keeps both saved timelines and media isolated %s", async (_scenario, keepStaleEntries) => {
		const a = project("a", new Date(0));
		const b = project("b", new Date(0));
		b.scenes.push({ ...b.scenes[0], id: "b-secondary", name: "B secondary", isMain: false });
		const editor = await load(a, { assets: [asset("shared-id")] });
		const disk = memoryDisk([a, b]);
		const deleteMedia = mock(async () => {});
		const saveMedia = mock(async () => {});
		const bAsset = { ...asset("shared-id"), name: "B file" };
		stub({
			deleteMediaAsset: deleteMedia,
			saveMediaAsset: saveMedia,
			// The delete waited for A's save and was never sent: the bytes are still stored.
			hasStoredMediaAsset: async () => true,
			loadAllMediaAssets: async () => [bAsset],
		});

		const sceneId = await editor.scenes.createScene({ name: "Secondary", isMain: false });
		await editor.scenes.switchToScene({ sceneId });
		await editor.scenes.deleteScene({ sceneId });
		editor.media.removeMediaAsset({ projectId: "a", id: "shared-id" });
		editor.command.undo();
		expect(editor.command.canUndo()).toBe(true);
		expect(editor.command.canRedo()).toBe(true);
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["shared-id"]);

		// Exercise the replay guard independently of the normal stack reset.
		const clear = keepStaleEntries ? spyOn(editor.command, "clear").mockImplementation(() => {}) : null;
		try {
			await editor.project.loadProject({ id: "b" });
		} finally {
			clear?.mockRestore();
		}

		// Undo can restore the missing scene. Redo recognizes the shared main scene ID.
		editor.command.undo();
		expect(editor.scenes.getScenes().map(({ id }) => id)).toEqual(["main", "b-secondary"]);
		editor.command.redo();
		if (!keepStaleEntries) {
			expect(editor.command.canUndo()).toBe(false);
			expect(editor.command.canRedo()).toBe(false);
		}
		expect(editor.media.getAssets()).toEqual([bAsset]);
		expect(deleteMedia).not.toHaveBeenCalled();
		expect(saveMedia).not.toHaveBeenCalled();
		expect(await editor.save.settleProject("a")).toBeNull();
		// Persist a real edit in B after the replay attempts.
		edit(editor, "b: edited");
		expect(await editor.save.flush()).toBe(true);
		expect(disk.files.get("a")?.scenes.map(({ id }) => id)).toEqual(["main"]);
		expect(disk.files.get("b")?.scenes.map(({ id }) => id)).toEqual(["main", "b-secondary"]);
	});

	test.each([
		["close", (editor: ReturnType<typeof EditorCore.getInstance>) => editor.project.closeProject()],
		["create", (editor: ReturnType<typeof EditorCore.getInstance>) => editor.project.createNewProject({ name: "New" })],
		["delete", (editor: ReturnType<typeof EditorCore.getInstance>) => editor.project.deleteProjects({ ids: ["a"] })],
		["replace", (editor: ReturnType<typeof EditorCore.getInstance>) => editor.project.setActiveProject({ project: project("b", new Date(0)) })],
		["reopen", (editor: ReturnType<typeof EditorCore.getInstance>) => editor.project.loadProject({ id: "a" })],
	] as const)("%s drops both stacks from the previous session", async (_action, transition) => {
		const a = project("a", new Date(0));
		const editor = await load(a);
		memoryDisk([a]);
		stub({ deleteProject: async () => {} });
		await editor.scenes.renameScene({ sceneId: "main", name: "First" });
		await editor.scenes.renameScene({ sceneId: "main", name: "Second" });
		editor.command.undo();
		expect(editor.command.canUndo()).toBe(true);
		expect(editor.command.canRedo()).toBe(true);

		await transition(editor);

		expect(editor.command.canUndo()).toBe(false);
		expect(editor.command.canRedo()).toBe(false);
		expect(await editor.save.settleProject("a")).toBeNull();
	});

	test("a failed load leaves Undo and Redo available in the open project", async () => {
		const a = project("a", new Date(0));
		const editor = await load(a);
		memoryDisk([a]);
		await editor.scenes.renameScene({ sceneId: "main", name: "Renamed" });

		await expect(editor.project.loadProject({ id: "missing" })).rejects.toThrow("not found");

		editor.command.undo();
		expect(editor.scenes.getActiveScene().name).toBe("Main");
		editor.command.redo();
		expect(editor.scenes.getActiveScene().name).toBe("Renamed");
	});

	test("an unfinished preview cannot commit old tracks or create history after a switch", async () => {
		const a = project("a", new Date(0));
		const b = project("b", new Date(0));
		const editor = await load(a);
		memoryDisk([a, b]);
		editor.timeline.insertElement({
			element: {
				type: "text", name: "Title", params: { content: "Title" },
				startTime: roundMediaTime({ time: 0 }),
				duration: roundMediaTime({ time: 480_000 }),
				trimStart: roundMediaTime({ time: 0 }),
				trimEnd: roundMediaTime({ time: 0 }),
			},
			placement: { mode: "auto" },
		});
		const [track] = editor.scenes.getActiveScene().tracks.overlay;
		editor.timeline.previewElements({
			updates: [{ trackId: track.id, elementId: track.elements[0].id, updates: { name: "Preview" } }],
		});
		expect(editor.timeline.isPreviewActive()).toBe(true);

		await editor.project.loadProject({ id: "b" });
		editor.timeline.commitPreview();

		expect(editor.scenes.getActiveScene().tracks).toEqual(b.scenes[0].tracks);
		expect(editor.timeline.getPreviewTracks()).toBe(editor.scenes.getActiveScene().tracks);
		expect(editor.command.canUndo()).toBe(false);
		expect(await editor.save.settleProject("a")).toBeNull();
	});
});

describe("save sessions across project switches", () => {
	test("A→B: an edit made just before the switch is written to A, from A's timeline, in the background", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const write = gate();
		disk.hooks.write = (p) => (p.metadata.id === "a" ? write.promise : undefined);
		edit(editor, "a: last edit");
		// The edit is still waiting for its debounce when b opens; the switch does not wait for its write.
		await editor.project.loadProject({ id: "b" });
		expect(editor.project.getActive().metadata.id).toBe("b");
		expect(editor.save.hasUnsavedChangesOf("a")).toBe(true);
		expect(editor.save.hasUnsavedChanges()).toBe(true);
		write.open();
		expect(await editor.save.settleProject("a")).toBeNull();
		expect(mainName(disk.files.get("a")!)).toBe("a: last edit");
		// Nothing of a was written as b, and b (not edited) was not written at all.
		expect(disk.writes.filter((w) => w.id === "b")).toEqual([]);
		expect(editor.save.hasUnsavedChanges()).toBe(false);
		// b's own state: nothing pending, ready for the agent.
		expect(agentReadiness()).toMatchObject({ ready: true, pendingSave: false, saveError: null });
	});

	test("A→B→C where C cannot be read: B (still loading its media) stays, finishes, and autosaves", async () => {
		const editor = await load(project("a", new Date(0)));
		(editor.save as any).debounceMs = 5;
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const media = gate();
		disk.hooks.media = (id) => (id === "b" ? media.promise : undefined);
		const b = editor.project.loadProject({ id: "b" });
		await until(() => editor.project.getActiveOrNull()?.metadata.id === "b");
		await expect(editor.project.loadProject({ id: "c" })).rejects.toThrow("not found");
		expect(editor.project.getActive().metadata.id).toBe("b");
		expect(editor.project.getIsLoading()).toBe(true);
		media.open();
		await b;
		expect(editor.project.getIsLoading()).toBe(false);
		expect(editor.save.getCurrent()).toMatchObject({ projectId: "b" });
		expect(editor.save.getCurrent()?.isLoading()).toBe(false);
		edit(editor, "b: edited");
		await until(() => !editor.save.getIsDirty());
		expect(mainName(disk.files.get("b")!)).toBe("b: edited");
		expect(agentReadiness()).toMatchObject({ ready: true });
	});

	test("A→A: reopening the open project writes its unsaved edit first, and the reopened timeline has it", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		let reads = 0;
		disk.hooks.read = () => {
			reads++;
		};
		edit(editor, "a: unsaved");
		await editor.project.loadProject({ id: "a" });
		expect(mainName({ scenes: editor.scenes.getScenes() } as TProject)).toBe("a: unsaved");
		expect(editor.save.hasUnsavedChanges()).toBe(false);
		// The edit was on disk before the read started: read once, not again.
		expect(reads).toBe(1);
	});

	test("A→B→A quickly: A opens again only after its background write, and has the edit", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const write = gate();
		disk.hooks.write = (p) => (p.metadata.id === "a" ? write.promise : undefined);
		edit(editor, "a: unsaved");
		await editor.project.loadProject({ id: "b" });
		const reopen = editor.project.loadProject({ id: "a" });
		await wait(10);
		expect(editor.project.getActive().metadata.id).toBe("b"); // waits for a's write
		write.open();
		await reopen;
		expect(editor.project.getActive().metadata.id).toBe("a");
		expect(mainName({ scenes: editor.scenes.getScenes() } as TProject)).toBe("a: unsaved");
	});

	test("A's write hangs across the switch: B opens and saves at once; A's later failure is retried from A's snapshot", async () => {
		const editor = await load(project("a", new Date(0)));
		(editor.save as any).retryDelaysMs = [5];
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const hung = gate();
		let aWrites = 0;
		disk.hooks.write = (p) => (p.metadata.id === "a" && ++aWrites === 1 ? hung.promise : undefined);
		edit(editor, "a: first");
		const firstSave = editor.save.flush();
		await wait(5);
		edit(editor, "a: second"); // after the hung write started
		const started = Date.now();
		await editor.project.loadProject({ id: "b" });
		expect(Date.now() - started).toBeLessThan(500);
		edit(editor, "b: edited");
		expect(await editor.save.flush()).toBe(true);
		expect(mainName(disk.files.get("b")!)).toBe("b: edited");
		// A's hung write fails now: it never counted as saved (b's clean state says nothing about a).
		hung.fail(new Error("EIO: i/o error"));
		expect(await firstSave).toBe(false);
		// Retried from the snapshot taken at the switch, which has a's second edit.
		expect(await editor.save.settleProject("a")).toBeNull();
		expect(mainName(disk.files.get("a")!)).toBe("a: second");
		expect(disk.writes.filter((w) => w.id === "a").every((w) => w.main?.startsWith("a:"))).toBe(true);
		expect(editor.save.getLastError("a")).toBeNull();
	});

	test("a retry due while another project is read writes the first project's full timeline", async () => {
		const editor = await load(project("a", new Date(0)));
		(editor.save as any).retryDelaysMs = [20];
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		let fail = true;
		disk.hooks.write = () => {
			if (fail) throw new Error("EBUSY: resource busy");
		};
		edit(editor, "a: edited");
		expect(await editor.save.flush()).toBe(false);
		const read = gate();
		disk.hooks.read = (id) => (id === "b" ? read.promise : undefined);
		fail = false;
		const loading = editor.project.loadProject({ id: "b" });
		await wait(60);
		// The retry ran while b was being read, from a's full timeline.
		expect(mainName(disk.files.get("a")!)).toBe("a: edited");
		expect(editor.save.hasUnsavedChangesOf("a")).toBe(false);
		read.open();
		await loading;
		expect(editor.project.getActive().metadata.id).toBe("b");
		expect(disk.writes.every((w) => w.scenes > 0)).toBe(true);
	});

	test("while a project loads, only forced edits count, and they are written once the load is done", async () => {
		const editor = await load(project("a", new Date(0)));
		(editor.save as any).debounceMs = 5;
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const media = gate();
		disk.hooks.media = (id) => (id === "b" ? media.promise : undefined);
		const loading = editor.project.loadProject({ id: "b" });
		await until(() => editor.project.getActiveOrNull()?.metadata.id === "b");
		editor.save.markDirty(); // e.g. scene notifications while opening: not an edit
		expect(editor.save.getIsDirty()).toBe(false);
		edit(editor, "forced edit");
		editor.save.markDirty({ force: true });
		await wait(20);
		expect(disk.writes.filter((w) => w.id === "b")).toEqual([]);
		media.open();
		await loading;
		await until(() => !editor.save.getIsDirty());
		expect(mainName(disk.files.get("b")!)).toBe("forced edit");
	});

	test("of two overlapping loads, the newest one wins and the older one finishing late changes nothing", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0)), project("c", new Date(0))]);
		const slowB = gate();
		disk.hooks.read = (id) => (id === "b" ? slowB.promise : undefined);
		const b = editor.project.loadProject({ id: "b" });
		await wait(5);
		await editor.project.loadProject({ id: "c" });
		slowB.open();
		await b;
		expect(editor.project.getActive().metadata.id).toBe("c");
		expect(editor.project.getIsLoading()).toBe(false);
		expect(editor.save.getCurrent()).toMatchObject({ projectId: "c" });
		expect(editor.save.getCurrent()?.isLoading()).toBe(false);
	});

	test("a project that cannot be read leaves the open one intact, and saving it goes on", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		disk.hooks.read = (id) => {
			if (id === "b") throw new Error("disk gone");
		};
		await expect(editor.project.loadProject({ id: "b" })).rejects.toThrow("disk gone");
		expect(editor.project.getActive().metadata.id).toBe("a");
		expect(editor.scenes.getScenes().length).toBe(1);
		edit(editor, "a: after");
		expect(await editor.save.flush()).toBe(true);
		expect(mainName(disk.files.get("a")!)).toBe("a: after");
	});

	test("closing a project writes its unsaved edit; deleting one drops it", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		edit(editor, "a: unsaved");
		editor.project.closeProject();
		expect(await editor.save.settleProject("a")).toBeNull();
		expect(mainName(disk.files.get("a")!)).toBe("a: unsaved");

		await editor.project.loadProject({ id: "a" });
		stub({ deleteProjectMedia: async () => {}, deleteProject: async () => {} });
		const writes = disk.writes.length;
		edit(editor, "a: deleted");
		await editor.project.deleteProjects({ ids: ["a"] });
		await wait(20);
		expect(disk.writes.length).toBe(writes);
		expect(editor.save.hasUnsavedChanges()).toBe(false);
	});
});

describe("staged media on disk", () => {
	test("staged media are saved marked, skipped by loads unless the timeline uses them, and promoted on commit", async () => {
		const realFetch = globalThis.fetch;
		const posted: Record<string, unknown>[] = [];
		const listed = [
			{ id: "kept", name: "kept", type: "image" },
			{ id: "draft", name: "draft", type: "image", staged: true },
			{ id: "used", name: "used", type: "image", staged: true },
		];
		globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
			const u = String(url);
			if (/\/media$/.test(u)) return new Response(JSON.stringify(listed));
			if (init?.method === "POST") {
				posted.push(JSON.parse(init.body ?? "{}"));
				return new Response("{}");
			}
			if (init?.method === "PUT") return new Response("{}");
			return new Response(new Blob(["x"]));
		}) as typeof fetch;
		try {
			const storage = new StorageService();
			await storage.saveMediaAsset({ projectId: "p", mediaAsset: asset("new"), staged: true });
			expect(posted.at(-1)).toMatchObject({ id: "new", staged: true });
			const loaded = await storage.loadAllMediaAssets({ projectId: "p", usedIds: new Set(["used"]) });
			expect(loaded.map((a) => a.id).sort()).toEqual(["kept", "used"]);
			await storage.promoteMediaAssets({ projectId: "p", ids: ["draft", "kept"] });
			const promoted = posted.at(-1) as Record<string, unknown>;
			expect(promoted.id).toBe("draft");
			expect("staged" in promoted).toBe(false);
			expect(posted.filter((m) => m.id === "kept")).toEqual([]);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});

describe("staged media through the storage route", () => {
	test("PUT, POST staged metadata, GET listing, then promotion keeps the file and clears the mark", async () => {
		const os = await import("node:os");
		const fs = (await import("node:fs")).promises;
		const path = await import("node:path");
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "staged-"));
		const previous = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = root;
		try {
			const route = await import("@/app/api/storage/[...slug]/route");
			const call = (method: string, slug: string[], init: RequestInit = {}) =>
				(route as any)[method](new Request(`http://localhost/api/storage/${slug.join("/")}`, { method, ...init }), { params: Promise.resolve({ slug }) }) as Promise<Response>;
			const meta = { id: "m1", name: "logo", type: "image", fileName: "logo.png", fileType: "image/png", size: 3, lastModified: 0 };
			expect((await call("PUT", ["projects", "p", "media", "m1"], { headers: { "x-media-metadata": encodeURIComponent(JSON.stringify({ id: "m1", fileName: "logo.png", fileType: "image/png" })) }, body: new Blob(["png"]) })).status).toBe(200);
			expect((await call("POST", ["projects", "p", "media", "m1"], { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...meta, staged: true }) })).status).toBe(200);
			const listed = await (await call("GET", ["projects", "p", "media"])).json();
			expect(listed).toMatchObject([{ id: "m1", staged: true }]);
			expect((await call("POST", ["projects", "p", "media", "m1"], { headers: { "Content-Type": "application/json" }, body: JSON.stringify(meta) })).status).toBe(200);
			const after = await (await call("GET", ["projects", "p", "media"])).json();
			expect(after[0].staged).toBeUndefined();
			expect((await call("GET", ["projects", "p", "media", "m1"])).status).toBe(200);
		} finally {
			if (previous === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = previous;
			await fs.rm(root, { recursive: true, force: true });
		}
	});
});

describe("save sessions: reads, renames, deletes and the page guard", () => {
	test("A→A where A is edited and saved while it is read: the stale read is not installed", async () => {
		const editor = await load(project("a", new Date(0)));
		(editor.save as any).debounceMs = 1;
		const disk = memoryDisk([project("a", new Date(0))]);
		const read = gate();
		let reads = 0;
		disk.hooks.read = () => (++reads === 1 ? read.promise : undefined);
		const reopen = editor.project.loadProject({ id: "a" });
		await wait(5);
		edit(editor, "a: edited during the read");
		await until(() => !editor.save.getIsDirty());
		expect(mainName(disk.files.get("a")!)).toBe("a: edited during the read");
		read.open(); // returns the copy from before the edit
		await reopen;
		expect(reads).toBe(2);
		expect(mainName({ scenes: editor.scenes.getScenes() } as TProject)).toBe("a: edited during the read");
		expect(mainName(disk.files.get("a")!)).toBe("a: edited during the read");
	});

	test("renaming a project closed a moment ago waits for its last write, and keeps both", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		const write = gate();
		let aWrites = 0;
		disk.hooks.write = () => (++aWrites === 1 ? write.promise : undefined);
		edit(editor, "a: unsaved");
		editor.project.closeProject();
		const rename = editor.project.renameProject({ id: "a", name: "renamed" });
		await wait(10);
		expect(disk.files.get("a")!.metadata.name).toBe("a");
		write.open();
		await rename;
		expect(disk.files.get("a")!.metadata.name).toBe("renamed");
		expect(mainName(disk.files.get("a")!)).toBe("a: unsaved");
	});

	test("renaming the open project renames it in the editor and saves it with its newer timeline", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		edit(editor, "a: unsaved");
		await editor.project.renameProject({ id: "a", name: "renamed" });
		expect(editor.project.getActive().metadata.name).toBe("renamed");
		expect(disk.files.get("a")!.metadata.name).toBe("renamed");
		expect(mainName(disk.files.get("a")!)).toBe("a: unsaved");
	});

	test("delete waits for a write in progress and nothing is written after it", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		const write = gate();
		disk.hooks.write = () => write.promise;
		let deletedAt = -1;
		stub({ deleteProjectMedia: async () => {}, deleteProject: async () => { deletedAt = disk.writes.length; } });
		edit(editor, "a: saving");
		void editor.save.flush();
		await wait(5);
		const deleting = editor.project.deleteProjects({ ids: ["a"] });
		await wait(10);
		expect(deletedAt).toBe(-1); // still waiting for the write
		edit(editor, "a: after the delete started");
		write.open();
		await deleting;
		expect(deletedAt).toBe(1);
		await wait(20);
		expect(disk.writes.length).toBe(1);
		expect(editor.save.hasUnsavedChanges()).toBe(false);
	});

	test("a delete that fails leaves the project saving as before", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		stub({ deleteProjectMedia: async () => {}, deleteProject: async () => { throw new Error("EBUSY"); } });
		edit(editor, "a: kept");
		await editor.project.deleteProjects({ ids: ["a"] });
		expect(editor.project.getActive().metadata.id).toBe("a");
		expect(editor.save.getIsDirty()).toBe(true);
		expect(await editor.save.flush()).toBe(true);
		expect(mainName(disk.files.get("a")!)).toBe("a: kept");
	});

	test("a write that hits a conflict after the project was deleted does not bring it back", async () => {
		const { DiskAdapter } = await import("@/services/storage/disk-adapter");
		const adapter = new DiskAdapter();
		(adapter as any).revisions.set("gone", "r1");
		const puts: string[] = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (_url: string, init?: { method?: string; headers?: Record<string, string> }) => {
			if (init?.method === "PUT") {
				puts.push(init.headers?.["If-Match"] ?? "");
				return new Response("conflict", { status: 409 });
			}
			return new Response("missing", { status: 404 });
		}) as typeof fetch;
		try {
			await expect(adapter.set({ key: "gone", value: project("gone", new Date(0)) as any })).rejects.toThrow("deleted");
			// The save session's retry: still not created again.
			await expect(adapter.set({ key: "gone", value: project("gone", new Date(0)) as any })).rejects.toThrow("deleted");
		} finally {
			globalThis.fetch = realFetch;
		}
		expect(puts).toEqual(["r1"]);
	});

	test("a deleted project that is back from its project file opens and saves again", async () => {
		const { DiskAdapter } = await import("@/services/storage/disk-adapter");
		const adapter = new DiskAdapter();
		let here = true;
		const puts: string[] = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (_url: string, init?: { method?: string }) => {
			if (init?.method === "DELETE") { here = false; return new Response(null, { status: 204 }); }
			if (init?.method === "PUT") { puts.push("put"); return new Response(null, { status: 204, headers: { ETag: "r2" } }); }
			return here ? Response.json(project("b", new Date(0)), { headers: { ETag: "r1" } }) : new Response("missing", { status: 404 });
		}) as typeof fetch;
		try {
			await adapter.get("b");
			await adapter.remove("b");
			await expect(adapter.set({ key: "b", value: project("b", new Date(0)) as any })).rejects.toThrow("deleted");
			expect(await adapter.get("b")).toBeNull();
			here = true;
			expect(await adapter.get("b")).not.toBeNull();
			await adapter.set({ key: "b", value: project("b", new Date(0)) as any });
			expect(puts).toEqual(["put"]);
			// A delete while it is read stands.
			const reading = adapter.get("b");
			(adapter as any).gone.add("b");
			await reading;
			await expect(adapter.set({ key: "b", value: project("b", new Date(0)) as any })).rejects.toThrow("deleted");
		} finally {
			globalThis.fetch = realFetch;
		}

		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		stub({ deleteProject: async ({ id }: { id: string }) => { disk.files.delete(id); }, deleteProjectMedia: async () => {} });
		await editor.project.deleteProjects({ ids: ["b"] });
		await expect(editor.project.loadProject({ id: "b" })).rejects.toThrow("not found");
		disk.files.set("b", project("b", new Date(0)) as any);
		await editor.project.loadProject({ id: "b" });
		expect(editor.project.getActive().metadata.id).toBe("b");
	});

	test("closing the editor while another project is read: it does not open after the close", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const read = gate();
		disk.hooks.read = (id) => (id === "b" ? read.promise : undefined);
		const loading = editor.project.loadProject({ id: "b" });
		await wait(5);
		editor.project.closeProject();
		read.open();
		await loading;
		expect(editor.project.getActiveOrNull()).toBeNull();
		expect(editor.project.getIsLoading()).toBe(false);
	});

	test("a load replaced while it loads media stops there: no thumbnail is rendered into the next project", async () => {
		const editor = await load(project("a", new Date(0)));
		const noThumbnail = { ...project("b", new Date(0)), metadata: { ...project("b", new Date(0)).metadata, thumbnail: undefined } } as TProject;
		const disk = memoryDisk([project("a", new Date(0)), noThumbnail, project("c", new Date(0))]);
		const media = gate();
		disk.hooks.media = (id) => (id === "b" ? media.promise : undefined);
		let renders = 0;
		(editor.project as any).updateThumbnailFromTimeline = async () => {
			renders++;
			return false;
		};
		const b = editor.project.loadProject({ id: "b" });
		await until(() => editor.project.getActiveOrNull()?.metadata.id === "b");
		await editor.project.loadProject({ id: "c" });
		media.open();
		await b;
		expect(renders).toBe(0);
		expect(editor.project.getActive().metadata.id).toBe("c");
		expect(disk.files.get("c")!.metadata.thumbnail).toBe("t");
	});

	test("a new project is not ready for the agent until its first write is done", async () => {
		const editor = EditorCore.getInstance();
		(editor.project as any).isLoading = false; // no load runs in this test: only the session decides
		const write = gate();
		stub({ saveProject: () => write.promise });
		const creating = editor.project.createNewProject({ name: "new" });
		await wait(5);
		expect(agentReadiness()).toMatchObject({ ready: false, mediaLoaded: true, pendingSave: false });
		write.open();
		await creating;
		expect(agentReadiness().ready).toBe(true);
	});

	test("settles that time out on a hung write leave no waiters behind", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		disk.hooks.write = () => new Promise(() => {});
		edit(editor, "a: hung");
		for (let i = 0; i < 3; i++) expect(await editor.save.settle({ timeoutMs: 5 })).toBe(false);
		const session = editor.save.getCurrent() as any;
		expect(session.savedWaiters.length).toBe(0);
		expect(session.failureWaiters.size).toBe(0);
	});

	test("the page asks before it is left while any project has unsaved changes, also after its editor closed", async () => {
		const listeners = new Set<(event: any) => void>();
		const previous = (globalThis as any).window;
		(globalThis as any).window = {
			addEventListener: (type: string, listener: (event: any) => void) => type === "beforeunload" && listeners.add(listener),
			removeEventListener: (type: string, listener: (event: any) => void) => type === "beforeunload" && listeners.delete(listener),
		};
		try {
			const editor = await load(project("a", new Date(0)));
			const disk = memoryDisk([project("a", new Date(0))]);
			const write = gate();
			disk.hooks.write = () => write.promise;
			expect(listeners.size).toBe(0);
			edit(editor, "a: unsaved");
			expect(listeners.size).toBe(1);
			editor.project.closeProject();
			let prevented = false;
			for (const listener of listeners) listener({ preventDefault: () => { prevented = true; } });
			expect(prevented).toBe(true);
			write.open();
			expect(await editor.save.settleProject("a")).toBeNull();
			expect(listeners.size).toBe(0);

			// Also in the middle of an edit: typing, a slider, a drag.
			await editor.project.loadProject({ id: "a" });
			const element = { id: "title", type: "text", name: "title", startTime: 0, duration: 120000, trimStart: 0, trimEnd: 0, params: {} };
			editor.timeline.updateTracks({ ...editor.scenes.getActiveScene().tracks, overlay: [{ id: "text", name: "Text", type: "text", hidden: false, elements: [element] } as never] });
			expect(await editor.save.flush()).toBe(true);
			expect(listeners.size).toBe(0);
			editor.timeline.previewElements({ updates: [{ trackId: "text", elementId: "title", updates: { name: "typed" } }] });
			expect(listeners.size).toBe(1);
			editor.timeline.discardPreview();
			expect(listeners.size).toBe(0);
			const release = beginTimelineGesture();
			expect(listeners.size).toBe(1);
			release();
			expect(listeners.size).toBe(0);
		} finally {
			EditorCore.reset();
			if (previous === undefined) delete (globalThis as any).window;
			else (globalThis as any).window = previous;
		}
	});

	test("the page also asks while an export runs or a file is still read for Media (#1629)", async () => {
		const listeners = new Set<(event: any) => void>();
		const previous = (globalThis as any).window;
		(globalThis as any).window = {
			addEventListener: (type: string, listener: (event: any) => void) => type === "beforeunload" && listeners.add(listener),
			removeEventListener: (type: string, listener: (event: any) => void) => type === "beforeunload" && listeners.delete(listener),
		};
		try {
			const editor = await load(project("a", new Date(0)));
			memoryDisk([project("a", new Date(0))]);
			expect(listeners.size).toBe(0);
			// A file being read, converted or saved (a long conversion or upload is lost with the page).
			const done = beginPageWork();
			try {
				expect(listeners.size).toBe(1);
				let prevented = false;
				for (const listener of listeners) listener({ preventDefault: () => { prevented = true; } });
				expect(prevented).toBe(true);
			} finally {
				done();
			}
			expect(listeners.size).toBe(0);
			// An export at 40 %.
			const project_ = editor.project as unknown as { exportState: unknown; notify: () => void };
			project_.exportState = { isExporting: true, progress: 0.4, result: null };
			project_.notify();
			expect(listeners.size).toBe(1);
			project_.exportState = { isExporting: false, progress: 0, result: null };
			project_.notify();
			expect(listeners.size).toBe(0);
		} finally {
			EditorCore.reset();
			if (previous === undefined) delete (globalThis as any).window;
			else (globalThis as any).window = previous;
		}
	});
});

describe("save sessions: leaving the page", () => {
	test("what is unsaved is written at once, in a request that can outlive the page", async () => {
		type Listener = (event: { preventDefault: () => void }) => void;
		const listeners = new Map<string, Set<Listener>>();
		const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			configurable: true, writable: true,
			value: {
				addEventListener: (type: string, listener: Listener) => listeners.set(type, new Set([...(listeners.get(type) ?? []), listener])),
				removeEventListener: (type: string, listener: Listener) => listeners.get(type)?.delete(listener),
			},
		});
		const fire = (type: string) => {
			for (const listener of [...(listeners.get(type) ?? [])]) listener({ preventDefault: () => {} });
		};
		try {
			const editor = await load(project("a", new Date(0)));
			const disk = memoryDisk([project("a", new Date(0))]);
			const written = storageService.saveProject.bind(storageService);
			const closing: boolean[] = [];
			stub({ saveProject: (args: Parameters<typeof written>[0]) => {
				closing.push(args.keepalive === true);
				return written(args);
			} });

			// The browser asks before the page is left: the edit is written first, not after the save delay.
			edit(editor, "a: before leaving");
			fire("beforeunload");
			await wait(0);
			expect(disk.writes.map((write) => write.main)).toEqual(["a: before leaving"]);
			expect(closing).toEqual([true]);
			expect(await editor.save.settle({ timeoutMs: 1000 })).toBe(true);

			// The page goes away without asking (pagehide only): written then.
			edit(editor, "a: hidden");
			fire("pagehide");
			await wait(0);
			expect(disk.writes.map((write) => write.main)).toEqual(["a: before leaving", "a: hidden"]);
			expect(closing).toEqual([true, true]);
			expect(await editor.save.settle({ timeoutMs: 1000 })).toBe(true);

			// Nothing unsaved: leaving writes nothing. Staying on, saves are ordinary requests.
			fire("beforeunload");
			fire("pagehide");
			await wait(0);
			expect(disk.writes).toHaveLength(2);
			edit(editor, "a: stayed");
			expect(await editor.save.flush()).toBe(true);
			expect(closing).toEqual([true, true, false]);
		} finally {
			EditorCore.reset();
			if (previous) Object.defineProperty(globalThis, "window", previous);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});
});

describe("save sessions: the tab is hidden", () => {
	test("what is unsaved is written at once, and edits made during a write follow right after it", async () => {
		const view = Object.assign(new EventTarget(), { visibilityState: "visible" });
		const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: view });
		const hide = () => { view.visibilityState = "hidden"; view.dispatchEvent(new Event("visibilitychange")); };
		try {
			const editor = await load(project("a", new Date(0)));
			(editor.save as any).debounceMs = 60_000;
			const disk = memoryDisk([project("a", new Date(0))]);
			const written = storageService.saveProject.bind(storageService);
			const outliving: boolean[] = [];
			stub({ saveProject: (args: Parameters<typeof written>[0]) => {
				outliving.push(args.keepalive === true);
				return written(args);
			} });
			edit(editor, "a: before hiding");
			hide();
			await wait(0);
			expect(disk.writes.map((write) => write.main)).toEqual(["a: before hiding"]);
			// In a request that outlives the page: a hidden tab can be closed without another event.
			expect(outliving).toEqual([true]);
			expect(await editor.save.settle({ timeoutMs: 1000 })).toBe(true);

			// A write is in flight when the tab hides with a newer edit: it is written once that write is done.
			const slow = gate();
			disk.hooks.write = () => slow.promise;
			view.visibilityState = "visible";
			edit(editor, "a: first");
			void editor.save.flush();
			await wait(0);
			edit(editor, "a: during the write");
			hide();
			disk.hooks.write = undefined;
			slow.open();
			await until(() => disk.writes.length === 3);
			expect(disk.writes.map((write) => write.main)).toEqual(["a: before hiding", "a: first", "a: during the write"]);
			// The write already running was an ordinary one; the edits after it outlive the page.
			expect(outliving).toEqual([true, false, true]);
		} finally {
			EditorCore.reset();
			if (previous) Object.defineProperty(globalThis, "document", previous);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});
});

describe("save sessions: concurrent deletes, renames and creates", () => {
	test("a batch delete where one project fails: the deleted one stays deleted, the other keeps its media and saving", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const mediaDeleted: string[] = [];
		stub({
			deleteProject: async ({ id }: { id: string }) => {
				if (id === "a") throw new Error("EBUSY");
				disk.files.delete(id);
			},
			deleteProjectMedia: async ({ projectId }: { projectId: string }) => {
				mediaDeleted.push(projectId);
			},
		});
		edit(editor, "a: kept");
		await editor.project.deleteProjects({ ids: ["a", "b"] });
		// The storage delete of a project removes its media too: nothing else is deleted.
		expect(mediaDeleted).toEqual([]);
		expect(disk.files.has("b")).toBe(false);
		expect(editor.project.getActive().metadata.id).toBe("a");
		expect(await editor.save.flush()).toBe(true);
		expect(mainName(disk.files.get("a")!)).toBe("a: kept");
		expect(disk.writes.some((w) => w.id === "b")).toBe(false);
	});

	test("a project read while it is deleted does not open afterwards", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		stub({ deleteProject: async ({ id }: { id: string }) => { disk.files.delete(id); }, deleteProjectMedia: async () => {} });
		const read = gate();
		disk.hooks.read = (id) => (id === "b" ? read.promise : undefined);
		const opening = editor.project.loadProject({ id: "b" });
		await wait(5);
		await editor.project.deleteProjects({ ids: ["b"] });
		read.open(); // returns the copy read before the delete
		await expect(opening).rejects.toThrow("not found");
		expect(editor.project.getActive().metadata.id).toBe("a");
		expect(disk.writes.some((w) => w.id === "b")).toBe(false);
	});

	test("deleting the open project does not cancel another project that is opening", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		stub({ deleteProject: async ({ id }: { id: string }) => { disk.files.delete(id); }, deleteProjectMedia: async () => {} });
		const read = gate();
		disk.hooks.read = (id) => (id === "b" ? read.promise : undefined);
		const opening = editor.project.loadProject({ id: "b" });
		await wait(5);
		await editor.project.deleteProjects({ ids: ["a"] });
		expect(editor.project.getActiveOrNull()).toBeNull();
		read.open();
		await opening;
		expect(editor.project.getActive().metadata.id).toBe("b");
		expect(editor.project.getIsLoading()).toBe(false);
	});

	test("a new project whose first write fails counts as unsaved (not ready) and is retried", async () => {
		const editor = EditorCore.getInstance();
		(editor.project as any).isLoading = false;
		(editor.save as any).retryDelaysMs = [5];
		let fail = true;
		let written = 0;
		stub({ saveProject: async () => {
			if (fail) throw new Error("EIO");
			written++;
		} });
		await expect(editor.project.createNewProject({ name: "new" })).rejects.toThrow("EIO");
		expect(agentReadiness()).toMatchObject({ ready: false, pendingSave: true });
		fail = false;
		await until(() => !editor.save.getIsDirty());
		expect(written).toBeGreaterThan(0);
		expect(agentReadiness().ready).toBe(true);
	});

	test("the rename of a stored project is applied to the copy on disk when it is written", async () => {
		const { DiskAdapter } = await import("@/services/storage/disk-adapter");
		const adapter = new DiskAdapter();
		const stored = (scenes: string) => ({ ...project("r", new Date(0)), scenes: [{ ...project("r", new Date(0)).scenes[0], name: scenes }] });
		let version = 1;
		const bodies: any[] = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (_url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
			if (init?.method === "PUT") {
				bodies.push(JSON.parse(init.body ?? "{}"));
				// Another write lands between the first read and the first write.
				if (init.headers?.["If-Match"] === "r1") {
					version = 2;
					return new Response("conflict", { status: 409 });
				}
				return new Response("{}", { status: 200, headers: { etag: "r3" } });
			}
			return new Response(JSON.stringify(stored(version === 1 ? "old timeline" : "newer timeline")), { status: 200, headers: { etag: `r${version}` } });
		}) as typeof fetch;
		try {
			const renamed = await adapter.update("r", (value) => ({ ...value, metadata: { ...value.metadata, name: "renamed" } }));
			expect(renamed?.metadata.name).toBe("renamed");
		} finally {
			globalThis.fetch = realFetch;
		}
		expect(bodies.length).toBe(2);
		expect(bodies[1].metadata.name).toBe("renamed");
		expect(bodies[1].scenes[0].name).toBe("newer timeline");
	});

	test("closing a project while its latest edit is being written reuses that write's project", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		const write = gate();
		disk.hooks.write = () => write.promise;
		edit(editor, "a: saving");
		void editor.save.flush();
		await wait(5);
		let snapshots = 0;
		const real = editor.project.snapshotActive.bind(editor.project);
		editor.project.snapshotActive = () => {
			snapshots++;
			return real();
		};
		editor.project.closeProject();
		expect(snapshots).toBe(0);
		write.open();
		expect(await editor.save.settleProject("a")).toBeNull();
		expect(mainName(disk.files.get("a")!)).toBe("a: saving");
	});
});

describe("save sessions: storage edge cases", () => {
	test("a rename writes with the revision of the copy it changed, even if the shared cache moved on", async () => {
		const { DiskAdapter } = await import("@/services/storage/disk-adapter");
		for (const moved of ["r2", null]) {
			const adapter = new DiskAdapter();
			const ifMatch: string[] = [];
			const realFetch = globalThis.fetch;
			globalThis.fetch = (async (_url: string, init?: { method?: string; headers?: Record<string, string> }) => {
				if (init?.method === "PUT") {
					ifMatch.push(init.headers?.["If-Match"] ?? "");
					return new Response("conflict", { status: 409 });
				}
				return new Response(JSON.stringify(project("r", new Date(0))), { status: 200, headers: { etag: "r1" } });
			}) as typeof fetch;
			try {
				await expect(adapter.update("r", (value) => {
					// Another read (an open, a duplicate) refreshed the cache, or saw the project gone.
					if (moved) (adapter as any).revisions.set("r", moved);
					else (adapter as any).revisions.delete("r");
					return { ...value, metadata: { ...value.metadata, name: "renamed" } };
				})).rejects.toThrow("kept changing");
			} finally {
				globalThis.fetch = realFetch;
			}
			expect(ifMatch.length).toBe(5);
			expect(ifMatch.every((revision) => revision === "r1")).toBe(true);
		}
	});

	test("the storage delete moves a project out in one step, then removes it", async () => {
		const os = await import("node:os");
		const fs = (await import("node:fs")).promises;
		const path = await import("node:path");
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "delete-"));
		const previous = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = root;
		try {
			const route = await import("@/app/api/storage/[...slug]/route");
			const call = (method: string, slug: string[], init: RequestInit = {}) =>
				(route as any)[method](new Request(`http://localhost/api/storage/${slug.join("/")}`, { method, ...init }), { params: Promise.resolve({ slug }) }) as Promise<Response>;
			const stored = { ...project("d", new Date(0)), metadata: { ...project("d", new Date(0)).metadata, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() } };
			expect((await call("PUT", ["projects", "d"], { headers: { "Content-Type": "application/json", "If-Match": "new" }, body: JSON.stringify(stored) })).status).toBe(200);
			await fs.mkdir(path.join(root, "projects", "d", "media"), { recursive: true });
			await fs.writeFile(path.join(root, "projects", "d", "media", "m.bin"), "x");
			expect((await call("DELETE", ["projects", "d"])).status).toBe(200);
			expect((await call("GET", ["projects", "d"])).status).toBe(404);
			expect(await fs.readdir(path.join(root, "projects"))).toEqual([]);
			expect(await fs.readdir(path.join(root, "trash"))).toEqual([]);
			// Deleting it again is fine, and project folders a failed cleanup left in the trash are removed
			// then. Anything else in that folder is not bopcut's and stays.
			await fs.mkdir(path.join(root, "trash", "left-1700000000000", "media"), { recursive: true });
			await fs.writeFile(path.join(root, "trash", "left-1700000000000", "media", "big.bin"), "x");
			await fs.mkdir(path.join(root, "trash", "photos-2024"), { recursive: true });
			await fs.writeFile(path.join(root, "trash", "photos-2024", "a.jpg"), "x");
			await fs.writeFile(path.join(root, "trash", "notes.txt"), "x");
			expect((await call("DELETE", ["projects", "d"])).status).toBe(200);
			expect((await fs.readdir(path.join(root, "trash"))).sort()).toEqual(["notes.txt", "photos-2024"]);
			expect(await fs.readFile(path.join(root, "trash", "photos-2024", "a.jpg"), "utf8")).toBe("x");
		} finally {
			if (previous === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = previous;
			await fs.rm(root, { recursive: true, force: true });
		}
	});

	test("opening a project while its rename is written waits for it, and keeps the new name", async () => {
		const editor = await load(project("b", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const rename = gate();
		disk.hooks.rename = () => rename.promise;
		const renaming = editor.project.renameProject({ id: "a", name: "renamed" });
		await wait(5);
		const opening = editor.project.loadProject({ id: "a" });
		await wait(10);
		expect(editor.project.getActive().metadata.id).toBe("b");
		rename.open();
		await Promise.all([renaming, opening]);
		expect(editor.project.getActive().metadata.name).toBe("renamed");
		edit(editor, "a: edited");
		editor.project.closeProject();
		expect(await editor.save.settleProject("a")).toBeNull();
		expect(disk.files.get("a")!.metadata.name).toBe("renamed");
	});

	test("opening a project while it is being deleted says so (not \"not found\", which would start a new project)", async () => {
		const editor = await load(project("b", new Date(0)));
		memoryDisk([project("a", new Date(0)), project("b", new Date(0))]);
		const deleting = gate();
		stub({ deleteProject: () => deleting.promise, deleteProjectMedia: async () => {} });
		const removal = editor.project.deleteProjects({ ids: ["a"] });
		await wait(5);
		await expect(editor.project.loadProject({ id: "a" })).rejects.toThrow("being deleted");
		deleting.fail(new Error("EBUSY"));
		await removal;
		// The delete failed: the project opens again.
		await editor.project.loadProject({ id: "a" });
		expect(editor.project.getActive().metadata.id).toBe("a");
	});

	test("leaving the editor does not wait for a save in progress", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		disk.hooks.write = () => new Promise(() => {});
		edit(editor, "a: saving");
		void editor.save.flush();
		await wait(5);
		const started = Date.now();
		await editor.project.prepareExit();
		editor.project.closeProject();
		expect(Date.now() - started).toBeLessThan(200);
		expect(editor.save.hasUnsavedChangesOf("a")).toBe(true);
	});
});

describe("opening with the timeline's media", () => {
	test("the project opens once the media it uses are in; agents wait for the rest of the bin", async () => {
		const editor = EditorCore.getInstance();
		let finish!: (assets: MediaAsset[]) => void;
		stub({
			ensureMigrations: async () => {},
			loadProject: async () => ({ project: structuredClone(project("p", new Date(0))) }),
			loadAllMediaAssets: ({ onFirstLoaded }: { onFirstLoaded?: (used: MediaAsset[]) => void }) => {
				onFirstLoaded?.([asset("on-timeline")]);
				return new Promise<MediaAsset[]>((resolve) => { finish = resolve; });
			},
			saveProject: async () => {},
		});
		await editor.project.loadProject({ id: "p" });
		expect(editor.project.getActive().metadata.id).toBe("p");
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["on-timeline"]);
		expect(agentReadiness()).toMatchObject({ ready: false, mediaLoaded: false });
		finish([asset("on-timeline"), asset("unused")]);
		await wait(0);
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["on-timeline", "unused"]);
		expect(agentReadiness()).toMatchObject({ mediaLoaded: true });
	});
});

describe("project settings", () => {
	test("a settings change is written at once; a preview and an edit wait for the usual delay", async () => {
		const a = project("a", new Date(0));
		const editor = await load(a);
		const disk = memoryDisk([a]);
		const stored = () => disk.files.get("a")!;
		// A color being dragged in the picker is a preview, not a history step.
		await editor.project.updateSettings({ settings: { background: { type: "color", color: "#123456" } }, pushHistory: false });
		edit(editor, "edited");
		await wait(50);
		expect(disk.writes).toHaveLength(0);
		// A new frame rate (or canvas size) is written well before the usual 800 ms, with what was pending.
		await editor.project.updateSettings({ settings: { fps: { numerator: 24, denominator: 1 } } });
		await until(() => stored().settings.fps.numerator === 24, 400);
		expect(stored().settings.background).toEqual({ type: "color", color: "#123456" });
		expect(mainName(stored())).toBe("edited");
		await until(() => !editor.save.hasUnsavedChanges(), 400);
	});
});

describe("ready for an agent while a project is opened again", () => {
	test("the open project is not ready until a load of it has finished, also before the load's read is done", async () => {
		const { whenAgentReady } = await import("@/agent/bridge-core");
		const stored = project("p", new Date(0));
		const editor = await load(stored);
		expect(agentReadiness().ready).toBe(true);
		// The editor page opens a project the home page just made (and made active) once more.
		const read = Promise.withResolvers<{ project: TProject }>();
		stub({ loadProject: () => read.promise });
		const opening = editor.project.loadProject({ id: "p" });
		expect(editor.project.isOpening()).toBe(true);
		expect(agentReadiness().ready).toBe(false);
		let resolved = false;
		const ready = whenAgentReady({ timeoutMs: 5000 }).then((value) => { resolved = true; return value; });
		await wait(10);
		expect(resolved).toBe(false);
		read.resolve({ project: structuredClone(stored) });
		await opening;
		expect(editor.project.isOpening()).toBe(false);
		expect(await ready).toBe(true);
		expect(agentReadiness().ready).toBe(true);
	});

	test("a load that fails ends the opening too", async () => {
		const editor = await load(project("p", new Date(0)));
		stub({ loadProject: async () => { throw new Error("read failed"); } });
		await expect(editor.project.loadProject({ id: "p" })).rejects.toThrow("read failed");
		expect(editor.project.isOpening()).toBe(false);
		expect(agentReadiness().ready).toBe(true);
	});
});

describe("stored files gone or back while the project is open", () => {
	test("a file removed from the project folder is listed missing, and is read again once it is back", async () => {
		const editor = await load(project("p", new Date(0)), { assets: [asset("a"), asset("b")] });
		expect(editor.media.getMissingMedia()).toEqual([]);
		stub({ storedMediaIds: async () => new Set(["a"]) });
		expect(await editor.media.checkStoredMedia({ projectId: "p" })).toEqual([{ id: "b", name: "b", error: "not in storage" }]);
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["a"]);
		expect(agentReadiness().missingMedia).toEqual([{ id: "b", name: "b", error: "not in storage" }]);
		// Put back: the next look reads it again.
		stub({ storedMediaIds: async () => new Set(["a", "b"]), loadMediaAsset: async ({ id }: { id: string }) => asset(id) });
		expect(await editor.media.checkStoredMedia({ projectId: "p" })).toEqual([]);
		expect(editor.media.getAssets().map(({ id }) => id).sort()).toEqual(["a", "b"]);
		// Gone again after the retry read it: still watched.
		stub({ storedMediaIds: async () => new Set(["a"]) });
		expect((await editor.media.checkStoredMedia({ projectId: "p" })).map(({ id }) => id)).toEqual(["b"]);
	});

	test("media still being written, media not read from disk, and an unknown listing are left alone", async () => {
		const editor = await load(project("p", new Date(0)), { assets: [asset("a")] });
		// Added in this session (not read from the folder): not looked for.
		editor.media.setAssets({ assets: [...editor.media.getAssets(), asset("new")] });
		// The server could not say: nothing changes.
		stub({ storedMediaIds: async () => null });
		expect(await editor.media.checkStoredMedia({ projectId: "p" })).toEqual([]);
		// A write of "a" under way (an Undo putting it back): not marked missing meanwhile.
		const write = Promise.withResolvers<void>();
		stub({ storedMediaIds: async () => new Set<string>(), saveMediaAsset: () => write.promise });
		const writing = editor.media.persistBinChange({ projectId: "p", id: "a", asset: editor.media.getAssets()[0] });
		expect(await editor.media.checkStoredMedia({ projectId: "p" })).toEqual([]);
		expect(editor.media.getAssets().map(({ id }) => id).sort()).toEqual(["a", "new"]);
		write.resolve();
		await writing;
		// Once written, a file still missing is reported.
		expect((await editor.media.checkStoredMedia({ projectId: "p" })).map(({ id }) => id)).toEqual(["a"]);
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["new"]);
	});

	test("media imported in this session, or published from a draft, are looked for too (#1067)", async () => {
		const editor = await load(project("p", new Date(0)));
		stub({ saveMediaAsset: async () => {} });
		const imported = await editor.media.addMediaAsset({ projectId: "p", asset: { name: "imported", type: "image", file: new File(["i"], "imported.png") } });
		const staged = await editor.media.stageMediaAsset({ projectId: "p", asset: { name: "drafted", type: "image", file: new File(["d"], "drafted.png") } });
		editor.media.publishStagedMediaAssets({ ids: [staged.id] });
		const ids = [imported!.id, staged.id].sort();
		expect(editor.media.getAssets().map(({ id }) => id).sort()).toEqual(ids);
		// Both files removed from the project folder while the tab stays open.
		stub({ storedMediaIds: async () => new Set<string>() });
		expect((await editor.media.checkStoredMedia({ projectId: "p" })).map(({ id }) => id).sort()).toEqual(ids);
		expect(editor.media.getAssets()).toEqual([]);
		// Put back: read again.
		stub({ storedMediaIds: async () => new Set(ids), loadMediaAsset: async ({ id }: { id: string }) => asset(id) });
		expect(await editor.media.checkStoredMedia({ projectId: "p" })).toEqual([]);
		expect(editor.media.getAssets().map(({ id }) => id).sort()).toEqual(ids);
	});

	test("looks run one at a time, and not at all when nothing was read from disk", async () => {
		const editor = await load(project("p", new Date(0)));
		let asked = 0;
		stub({ storedMediaIds: async () => { asked++; return new Set<string>(); } });
		expect(await editor.media.checkStoredMedia({ projectId: "p" })).toEqual([]);
		expect(asked).toBe(0);
		const withMedia = await load(project("q", new Date(0)), { assets: [asset("a")] });
		const listing = Promise.withResolvers<Set<string>>();
		stub({ storedMediaIds: () => { asked++; return listing.promise; } });
		const first = withMedia.media.checkStoredMedia({ projectId: "q" });
		const second = withMedia.media.checkStoredMedia({ projectId: "q" });
		listing.resolve(new Set(["a"]));
		expect(await first).toEqual([]);
		expect(await second).toEqual([]);
		expect(asked).toBe(1);
	});
});

describe("the open project changed elsewhere", () => {
	/** Opens `p` as stored at revision "first"; saves after that are recorded and need revision "renamed". */
	async function open() {
		const editor = EditorCore.getInstance();
		const attempts: { revision?: string; name: string; main: string | undefined }[] = [];
		stub({
			ensureMigrations: async () => {},
			loadProject: async () => ({ project: project("p", new Date(0)), storageRevision: "first" }),
			loadAllMediaAssets: async () => [],
			saveProject: async ({ project: written, saveRevision }: { project: TProject; saveRevision: { value?: string } }) => {
				attempts.push({ revision: saveRevision.value, name: written.metadata.name, main: mainName(written) });
				if (saveRevision.value !== "renamed") throw new ProjectSaveConflict("renamed");
			},
		});
		await editor.project.loadProject({ id: "p" });
		return { editor, attempts };
	}

	/** `p` as a draft applied by another editor left it on disk, at revision "renamed". */
	const stored = () => stub({ loadProject: async () => ({ project: { ...project("p", new Date(0)), metadata: { ...project("p", new Date(0)).metadata, name: "From a draft" } }, storageRevision: "renamed" }) });

	test("a copy saved without this tab is read again, and the next save goes on from it", async () => {
		const { editor, attempts } = await open();
		const had = editor.save.storedCopy("p")!;
		expect(had.revision).toBe("first");
		expect(editor.save.storedCopy("other")).toBeNull();
		// Where the person looks is saved on its own: it is no edit of the timeline.
		editor.save.markNavigationDirty();
		stored();
		// The very copy this tab has: nothing to read.
		expect(await editor.save.readAgain({ had, revision: "first" })).toBe(false);
		expect(editor.project.getActive().metadata.name).toBe("p");
		expect(await editor.save.readAgain({ had, revision: "renamed" })).toBe(true);
		expect(editor.project.getActive().metadata.name).toBe("From a draft");
		// What it had before says nothing about the copy it has now.
		expect(await editor.save.readAgain({ had, revision: "later" })).toBe(false);
		edit(editor, "after the draft");
		expect(await editor.save.flush()).toBe(true);
		expect(attempts).toEqual([{ revision: "renamed", name: "From a draft", main: "after the draft" }]);
	});

	test("edits made here, or a drag, keep this tab's copy", async () => {
		const { editor } = await open();
		const had = editor.save.storedCopy("p")!;
		stored();
		const end = beginTimelineGesture();
		expect(await editor.save.readAgain({ had, revision: "renamed" })).toBe(false);
		end();
		edit(editor, "mine");
		expect(await editor.save.readAgain({ had, revision: "renamed" })).toBe(false);
		expect(mainName(editor.project.snapshotActive()!)).toBe("mine");
	});

	test("a rename of the copy this tab saved shows here, and the next save goes on from the renamed copy", async () => {
		const { editor, attempts } = await open();
		editor.project.renamedElsewhere({ id: "p", name: "Renamed", was: "p", revision: "renamed", previous: "first", nameOnly: true });
		expect(editor.project.getActive().metadata.name).toBe("Renamed");
		expect(editor.save.getIsDirty()).toBe(false);
		edit(editor, "after the rename");
		expect(await editor.save.flush()).toBe(true);
		expect(attempts).toEqual([{ revision: "renamed", name: "Renamed", main: "after the rename" }]);
	});

	test("a mode set from the project list shows here, and the next save goes on from that copy", async () => {
		const { editor, attempts } = await open();
		const event = { id: "p", name: "p", was: "p", revision: "renamed", previous: "first", nameOnly: true };
		editor.project.renamedElsewhere({ ...event, mode: "creating", modeWas: null });
		expect([editor.project.getActive().metadata.mode, editor.save.getIsDirty()]).toEqual(["creating", false]);
		// Told late of an older change: the one this tab has stands.
		editor.project.renamedElsewhere({ ...event, mode: "editing", modeWas: null });
		expect(editor.project.getActive().metadata.mode).toBe("creating");
		edit(editor, "after the mode");
		expect(await editor.save.flush()).toBe(true);
		expect(attempts).toEqual([{ revision: "renamed", name: "p", main: "after the mode" }]);
	});

	test("a rename that changed more, or of another copy, shows the name but still meets the conflict", async () => {
		const notify = spyOn(toast, "error");
		try {
			for (const change of [{ nameOnly: false, previous: "first" }, { nameOnly: true, previous: "older" }]) {
				const { editor, attempts } = await open();
				editor.project.renamedElsewhere({ id: "p", name: "Elsewhere", was: "p", revision: "renamed", ...change });
				expect(editor.project.getActive().metadata.name).toBe("Elsewhere");
				edit(editor, "here");
				expect(await editor.save.flush()).toBe(false);
				expect(attempts).toEqual([{ revision: "first", name: "Elsewhere", main: "here" }]);
				EditorCore.reset();
			}
		} finally {
			notify.mockRestore();
		}
	});

	test("a rename this tab made itself, heard after it renamed again, does not take the newer name back", async () => {
		const { editor } = await open();
		stub({ saveProject: async () => {} });
		await editor.project.renameProject({ id: "p", name: "Second" });
		// The event of its first rename ("p" to "First") comes now.
		editor.project.renamedElsewhere({ id: "p", name: "First", was: "p", revision: "renamed", previous: "first", nameOnly: true });
		expect(editor.project.getActive().metadata.name).toBe("Second");
	});

	test("a save whose answer comes after the rename event goes on from the renamed copy", async () => {
		const { editor, attempts } = await open();
		let renameDuringSave = true;
		stub({
			saveProject: async ({ project: written, saveRevision }: { project: TProject; saveRevision: { value?: string } }) => {
				attempts.push({ revision: saveRevision.value, name: written.metadata.name, main: mainName(written) });
				if (!renameDuringSave) {
					if (saveRevision.value !== "renamed") throw new ProjectSaveConflict("renamed");
					return;
				}
				renameDuringSave = false;
				// This write lands ("saved"), the project list renames that copy, and its event arrives first.
				editor.project.renamedElsewhere({ id: "p", name: "Renamed", was: "p", revision: "renamed", previous: "saved", nameOnly: true });
				saveRevision.value = "saved";
			},
		});
		edit(editor, "first");
		expect(await editor.save.flush()).toBe(true);
		expect(editor.project.getActive().metadata.name).toBe("Renamed");
		edit(editor, "second");
		expect(await editor.save.flush()).toBe(true);
		expect(attempts.map(({ revision, name }) => ({ revision, name }))).toEqual([
			{ revision: "first", name: "p" },
			{ revision: "renamed", name: "Renamed" },
		]);
	});

	test("a delete drops what this tab has not saved and closes the project; another project is left alone", async () => {
		const editor = await load(project("a", new Date(0)));
		const disk = memoryDisk([project("a", new Date(0))]);
		edit(editor, "a: unsaved");
		disk.files.delete("a");
		expect(editor.project.deletedElsewhere("b")).toBe(false);
		expect(editor.project.deletedElsewhere("a")).toBe(true);
		await wait(20);
		expect(disk.writes).toEqual([]);
		expect(editor.save.hasUnsavedChanges()).toBe(false);
		expect(editor.project.getActiveOrNull()).toBeNull();
		await expect(editor.project.loadProject({ id: "a" })).rejects.toThrow();
	});
});

describe("changes the stored project already has (#1459)", () => {
	test("another tab's change put in through live sync saves nothing; this tab's next edit saves with it", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 5;
		const disk = memoryDisk([project("p", new Date(0))]);
		const status = () => saveStatusOf(editor.save.getCurrent());
		// Another tab added a scene; the server has it, and this tab puts it in.
		const added = { ...editor.scenes.getScenes()[0], id: "second", name: "Second", isMain: false };
		editor.save.applyStored(() => editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), added] }));
		expect(editor.scenes.getScenes()).toHaveLength(2);
		expect(status()).toBe("saved");
		await wait(30);
		expect(disk.writes).toEqual([]);
		// An edit of this tab's own still saves, and the project it writes has the other tab's scene.
		edit(editor, "mine");
		expect(status()).toBe("saving");
		await until(() => disk.writes.length === 1);
		expect(disk.writes.map(({ main, scenes }) => [main, scenes])).toEqual([["mine", 2]]);
	});

	test("live sync shows other tabs' changes and a stored timeline read again without saving them", async () => {
		const { showStoredScenes } = await import("@/sync/show-stored-scenes");
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 5;
		const disk = memoryDisk([project("p", new Date(0))]);
		showStoredScenes({ editor, scenes: editor.scenes.getScenes().map((scene) => ({ ...scene, name: "theirs" })) });
		expect(editor.scenes.getScenes().map(({ name }) => name)).toEqual(["theirs"]);
		expect(saveStatusOf(editor.save.getCurrent())).toBe("saved");
		await wait(30);
		expect(disk.writes).toEqual([]);
		const source = await Bun.file(new URL("../../sync/use-project-sync.ts", import.meta.url)).text();
		expect(source.match(/showStoredScenes\(\{ editor, scenes(: stored)? \}\);/g)).toHaveLength(2);
	});

	test("an edit made while a write runs goes out within the longest wait of it, not after the full delay", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 60_000;
		const disk = memoryDisk([project("p", new Date(0))]);
		const writing = gate();
		disk.hooks.write = () => (disk.writes.length === 1 ? writing.promise : undefined);
		const realNow = Date.now;
		let later = 0;
		Date.now = () => realNow() + later;
		try {
			edit(editor, "first");
			void editor.save.flush();
			await wait(5);
			edit(editor, "while it is written");
			later = MAX_SAVE_WAIT_MS;
			writing.open();
			await until(() => disk.writes.length === 2);
			expect(disk.writes.map(({ main }) => main)).toEqual(["first", "while it is written"]);
		} finally {
			Date.now = realNow;
		}
	});

	test("edits made while a failed save waits for its retry wait with it", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 5;
		(editor.save as any).retryDelaysMs = [60_000];
		const disk = memoryDisk([project("p", new Date(0))]);
		let calls = 0;
		disk.hooks.write = () => {
			calls++;
			throw new Error("EIO");
		};
		try {
			edit(editor, "first");
			await until(() => calls === 1);
			await wait(5);
			edit(editor, "after it failed");
			edit(editor, "and more");
			await wait(30);
			expect(calls).toBe(1);
		} finally {
			editor.save.getCurrent()?.discard();
		}
	});

	test("after a save failed for good, the next edit waits the usual delay", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 60_000;
		(editor.save as any).retryDelaysMs = [];
		const disk = memoryDisk([project("p", new Date(0))]);
		const writing = gate();
		let calls = 0;
		disk.hooks.write = async () => {
			calls++;
			await writing.promise;
			throw new Error("EIO");
		};
		const realNow = Date.now;
		let later = 0;
		Date.now = () => realNow() + later;
		try {
			edit(editor, "first");
			void editor.save.flush();
			await until(() => calls === 1);
			edit(editor, "while it is written");
			writing.open();
			await wait(5);
			// Past the longest wait of the edit made during the failed write: the next edit waits as usual.
			later = MAX_SAVE_WAIT_MS;
			edit(editor, "after it failed");
			await wait(20);
			expect(calls).toBe(1);
		} finally {
			Date.now = realNow;
			editor.save.getCurrent()?.discard();
		}
	});

	test("a save that failed waits its own retry delay, also when edits came while it was written", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 5;
		(editor.save as any).retryDelaysMs = [MAX_SAVE_WAIT_MS * 3];
		const disk = memoryDisk([project("p", new Date(0))]);
		const writing = gate();
		let calls = 0;
		disk.hooks.write = async () => {
			calls++;
			await writing.promise;
			throw new Error("EIO");
		};
		const timers = spyOn(globalThis, "setTimeout");
		try {
			edit(editor, "first");
			await until(() => calls === 1);
			edit(editor, "while it is written");
			timers.mockClear();
			writing.open();
			await until(() => timers.mock.calls.some(([, ms]) => Number(ms) >= MAX_SAVE_WAIT_MS));
			expect(timers.mock.calls.map(([, ms]) => ms).filter((ms) => Number(ms) >= MAX_SAVE_WAIT_MS)).toEqual([MAX_SAVE_WAIT_MS * 3]);
		} finally {
			timers.mockRestore();
			editor.save.getCurrent()?.discard();
		}
	});

	test("a save waiting behind another write of its project is based on the live-sync event of its snapshot", async () => {
		const { DiskAdapter } = await import("@/services/storage/disk-adapter");
		const { setSyncSaveHook } = await import("@/sync/save-hook");
		const adapter = new DiskAdapter();
		(adapter as any).revisions.set("s", "r1");
		let base = 4;
		setSyncSaveHook({ headers: () => ({ "x-sync-base": String(base) }), saved: () => {}, reload: () => {} });
		const first = gate();
		const bases: string[] = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (_url: string, init?: { method?: string; headers?: Record<string, string> }) => {
			bases.push(init?.headers?.["x-sync-base"] ?? "");
			if (bases.length === 1) await first.promise;
			return new Response("{}", { status: 200, headers: { etag: `r${bases.length + 1}` } });
		}) as typeof fetch;
		try {
			const renaming = adapter.set({ key: "s", value: project("s", new Date(0)) as any });
			await wait(5);
			// Taken now, behind the first write; event 5 is applied to the editor before that write is done.
			const saving = adapter.set({ key: "s", value: project("s", new Date(0)) as any });
			base = 5;
			first.open();
			await Promise.all([renaming, saving]);
		} finally {
			globalThis.fetch = realFetch;
			setSyncSaveHook(null);
		}
		expect(bases).toEqual(["4", "4"]);
	});

	test("a live-sync save whose base the server no longer knows reads the project again, not a conflict (#1457)", async () => {
		const { DiskAdapter, SYNC_RELOAD } = await import("@/services/storage/disk-adapter");
		const { setSyncSaveHook } = await import("@/sync/save-hook");
		const adapter = new DiskAdapter();
		(adapter as any).revisions.set("s", "r1");
		const reloads: string[] = [];
		setSyncSaveHook({ headers: () => ({ "x-sync-base": "4", "x-sync-tab": "t" }), saved: () => {}, reload: (id) => { reloads.push(id); } });
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async () => Response.json({ error: "Project changed" }, { status: 409, headers: { "x-sync-reload": "1", etag: "r2" } })) as unknown as typeof fetch;
		try {
			await expect(adapter.set({ key: "s", value: project("s", new Date(0)) as any })).rejects.toThrow(SYNC_RELOAD);
		} finally {
			globalThis.fetch = realFetch;
			setSyncSaveHook(null);
		}
		expect(reloads).toEqual(["s"]);
	});

	test("edits whose save waits for live sync to read the project again are written after that, with no error shown (#1457)", async () => {
		const { SYNC_RELOAD } = await import("@/services/storage/disk-adapter");
		const { setSyncSaveHook } = await import("@/sync/save-hook");
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 5;
		const disk = memoryDisk([project("p", new Date(0))]);
		let reloading = false;
		setSyncSaveHook({ headers: () => null, saved: () => {}, reload: () => {}, reloading: (id) => id === "p" && reloading });
		// The first save is answered "read again", and live sync starts reading the project.
		disk.hooks.write = () => {
			if (disk.writes.length > 1) return;
			reloading = true;
			throw new Error(SYNC_RELOAD);
		};
		const notify = spyOn(toast, "error");
		try {
			edit(editor, "unsaved");
			await until(() => disk.writes.length === 1);
			// The next one waits while the project is read.
			await wait(30);
			expect(disk.writes).toHaveLength(1);
			expect(editor.save.getIsDirty()).toBe(true);
			reloading = false;
			await until(() => !editor.save.getIsDirty());
			expect(disk.writes.map(({ main }) => main)).toEqual(["unsaved", "unsaved"]);
			expect(mainName(disk.files.get("p")!)).toBe("unsaved");
			expect(notify).not.toHaveBeenCalled();
			expect(editor.save.getLastError()).toBeNull();
		} finally {
			notify.mockRestore();
			setSyncSaveHook(null);
		}
	});

	test("edits that keep coming still save within the longest wait of the first; the next ones wait from scratch", async () => {
		const editor = await load(project("p", new Date(0)));
		(editor.save as any).debounceMs = 60_000;
		const disk = memoryDisk([project("p", new Date(0))]);
		const realNow = Date.now;
		let later = 0;
		Date.now = () => realNow() + later;
		try {
			edit(editor, "first");
			await wait(20);
			expect(disk.writes).toEqual([]);
			// Edits kept coming for the longest wait: the next one does not push the write back again.
			later = MAX_SAVE_WAIT_MS;
			edit(editor, "still typing");
			await until(() => disk.writes.length === 1);
			expect(disk.writes.map(({ main }) => main)).toEqual(["still typing"]);
			edit(editor, "after it");
			await wait(20);
			expect(disk.writes).toHaveLength(1);
		} finally {
			Date.now = realNow;
		}
	});
});
