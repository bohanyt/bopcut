import { isPageWorkActive } from "@/core/page-work";
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";

// Stub the GPU modules (unused here) before EditorCore pulls them in; see scene-history.test.ts.
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { StorageService, storageService } = await import("./service");
const mediaProcessing = await import("@/media/processing");
const urlRelease = await import("@/media/url-release");
const { RemoteMediaFile, mediaReadLimits } = await import("@/media/media-file");
const { mediaFileVersion } = await import("./media-file-version");

const metadata = (n: number) => ({ id: `m${n}`, name: `m${n}`, type: "image", fileName: `m${n}.png`, fileType: "image/png", size: 1, lastModified: 0 });

/** Fake storage API: `count` media; counts list requests and concurrent file reads. */
function fakeApi(count: number, { fileDelayMs = 2, failing = new Set<string>() } = {}) {
	const stats = { lists: 0, files: 0, inFlight: 0, maxInFlight: 0 };
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { signal?: AbortSignal }) => {
		const path = String(url);
		if (/\/media$/.test(path)) {
			stats.lists++;
			return new Response(JSON.stringify(Array.from({ length: count }, (_, n) => metadata(n))));
		}
		const id = decodeURIComponent(path.split("/").pop() ?? "");
		stats.files++;
		stats.inFlight++;
		stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
		try {
			await new Promise((resolve) => setTimeout(resolve, fileDelayMs));
			init?.signal?.throwIfAborted();
			return failing.has(id) ? new Response(null, { status: 404 }) : new Response(new Blob([id]));
		} finally {
			stats.inFlight--;
		}
	}) as unknown as typeof fetch;
	return { stats, restore: () => { globalThis.fetch = realFetch; } };
}

let restore = () => {};
afterEach(() => {
	restore();
	restore = () => {};
	for (const key of ["loadAllMediaAssets", "saveMediaAsset"]) delete (storageService as any)[key];
	EditorCore.reset();
});

describe("loading project media", () => {
	test("600 assets: one metadata request, bounded concurrency, list order kept, unreadable files skipped", async () => {
		const api = fakeApi(600, { failing: new Set(["m7"]) });
		restore = api.restore;
		const progress: number[] = [];
		const assets = await new StorageService().loadAllMediaAssets({ projectId: "p", concurrency: 6, onProgress: ({ loaded }) => progress.push(loaded) });
		// The old loader requested the whole list once per asset (601 list requests here).
		expect(api.stats.lists).toBe(1);
		expect(api.stats.files).toBe(600);
		expect(api.stats.maxInFlight).toBeLessThanOrEqual(6);
		expect(assets.length).toBe(599);
		expect(assets.slice(0, 8).map((a) => a.id)).toEqual(["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m8"]);
		expect(progress.at(-1)).toBe(600);
	});

	test("one asset after a full load reads its metadata from the cache", async () => {
		const api = fakeApi(10);
		restore = api.restore;
		const service = new StorageService();
		await service.loadAllMediaAssets({ projectId: "p" });
		expect((await service.loadMediaAsset({ projectId: "p", id: "m3" }))?.id).toBe("m3");
		expect(api.stats.lists).toBe(1);
	});

	test("the media asked for first are read first and handed over before the rest, which keep the list's order", async () => {
		const api = fakeApi(12, { fileDelayMs: 3 });
		restore = api.restore;
		const reads: string[] = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			if (!/\/media$/.test(String(url))) reads.push(decodeURIComponent(String(url).split("/").pop() ?? ""));
			return realFetch(url, init);
		}) as typeof fetch;
		let handed: { ids: string[]; readsSoFar: number } | null = null;
		const assets = await new StorageService().loadAllMediaAssets({
			projectId: "p", concurrency: 2, first: new Set(["m9", "m3"]),
			onFirstLoaded: (used) => { handed = { ids: used.map(({ id }) => id), readsSoFar: reads.length }; },
		});
		expect(reads.slice(0, 2).sort()).toEqual(["m3", "m9"]);
		// Handed over in the list's order, before most of the others were read.
		expect(handed!.ids).toEqual(["m3", "m9"]);
		expect(handed!.readsSoFar).toBeLessThan(6);
		expect(assets.map(({ id }) => id)).toEqual(Array.from({ length: 12 }, (_, n) => `m${n}`));
	});

	test("nothing asked for first is handed over at once", async () => {
		const api = fakeApi(3);
		restore = api.restore;
		const handed: string[][] = [];
		await new StorageService().loadAllMediaAssets({ projectId: "p", first: new Set(), onFirstLoaded: (used) => handed.push(used.map(({ id }) => id)) });
		expect(handed).toEqual([[]]);
	});

	test("aborting stops starting new file reads", async () => {
		const api = fakeApi(200, { fileDelayMs: 5 });
		restore = api.restore;
		const controller = new AbortController();
		const load = new StorageService().loadAllMediaAssets({ projectId: "p", concurrency: 4, signal: controller.signal });
		setTimeout(() => controller.abort(), 12);
		await expect(load).rejects.toBeDefined();
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(api.stats.files).toBeLessThan(40);
	});

	test("saved files are not read on open: a one-byte read tells each one's size, also of images", async () => {
		const list = [
			{ ...metadata(0), type: "video", fileName: "take.mp4", fileType: "video/mp4", size: 5, lastModified: 3 },
			{ ...metadata(1), type: "audio", fileName: "song.m4a", fileType: "audio/mp4", size: 9, lastModified: 4 },
			metadata(2),
			// A server that ignores ranges sends the whole file, which is then kept as it is.
			{ ...metadata(3), type: "video", fileName: "plain.mp4", fileType: "video/mp4", size: 5, lastModified: 5 },
		];
		const asked: { id: string; range: string | null; cache?: RequestCache }[] = [];
		const realFetch = globalThis.fetch;
		restore = () => { globalThis.fetch = realFetch; };
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			if (/\/media$/.test(String(url))) return new Response(JSON.stringify(list));
			const id = decodeURIComponent(String(url).split("/").pop() ?? "");
			const range = new Headers(init?.headers).get("Range");
			asked.push({ id, range, cache: init?.cache });
			const size = { m0: 5, m1: 9, m2: 4 }[id];
			if (!range || !size) return new Response(id, { headers: { "X-Media-Revision": `rev-${id}` } });
			return new Response(id[0], { status: 206, headers: {
				"Content-Range": `bytes 0-0/${size}`, "X-File-Size": String(size), "X-Media-Revision": `rev-${id}`,
			} });
		}) as unknown as typeof fetch;
		const [video, sound, image, plain] = await new StorageService().loadAllMediaAssets({ projectId: "p", concurrency: 1 });
		expect(asked).toEqual([
			{ id: "m0", range: "bytes=0-0", cache: "no-store" },
			{ id: "m1", range: "bytes=0-0", cache: "no-store" },
			{ id: "m2", range: "bytes=0-0", cache: "no-store" },
			{ id: "m3", range: "bytes=0-0", cache: "no-store" },
		]);
		expect(video.file).toBeInstanceOf(RemoteMediaFile);
		expect({ ...video.file }).toEqual({ name: "take.mp4", type: "video/mp4", size: 5, lastModified: 3, url: video.url ?? "", revision: "rev-m0" });
		expect(video.url).toEndWith("/p/media/m0");
		expect(mediaFileVersion(video.file)).toBe("rev-m0");
		expect(sound.file).toMatchObject({ name: "song.m4a", type: "audio/mp4", size: 9, revision: "rev-m1" });
		expect(sound.file).toBeInstanceOf(RemoteMediaFile);
		// The preview draws an image from its URL; its bytes are read when something needs them.
		expect(image.file).toBeInstanceOf(RemoteMediaFile);
		expect(image.file).toMatchObject({ name: "m2.png", type: "image/png", size: 4, revision: "rev-m2" });
		expect(image.url).toEndWith("/p/media/m2");
		expect(plain.file).toBeInstanceOf(File);
		expect(await (plain.file as File).text()).toBe(plain.id);
		expect(mediaFileVersion(plain.file)).toBe(`rev-${plain.id}`);
	});

	test("an empty saved file opens as an empty file, though it has no first byte to send", async () => {
		const realFetch = globalThis.fetch;
		restore = () => { globalThis.fetch = realFetch; };
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			if (/\/media$/.test(String(url))) return new Response(JSON.stringify([{ ...metadata(0), size: 0 }, metadata(1)]));
			const id = decodeURIComponent(String(url).split("/").pop() ?? "");
			expect(new Headers(init?.headers).get("Range")).toBe("bytes=0-0");
			// As the server answers a range of an empty file, and of one past a file's end.
			return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${id === "m0" ? 0 : 4}` } });
		}) as unknown as typeof fetch;
		const failed: string[] = [];
		const logged = spyOn(console, "error").mockImplementation(() => {});
		let assets: MediaAsset[];
		try {
			assets = await new StorageService().loadAllMediaAssets({ projectId: "p", onFailed: ({ id }) => failed.push(id) });
		} finally {
			logged.mockRestore();
		}
		expect(assets.map(({ id }) => id)).toEqual(["m0"]);
		expect(assets[0].file).toBeInstanceOf(File);
		expect(assets[0].file).toMatchObject({ name: "m0.png", type: "image/png", size: 0 });
		// Any other refused range is still a file that cannot be read.
		expect(failed).toEqual(["m1"]);
	});

	test("a saved video the server does not have is reported", async () => {
		const realFetch = globalThis.fetch;
		restore = () => { globalThis.fetch = realFetch; };
		globalThis.fetch = (async (url: string) => /\/media$/.test(String(url))
			? new Response(JSON.stringify([{ ...metadata(0), type: "video", fileType: "video/mp4" }]))
			: new Response(null, { status: 404 })) as unknown as typeof fetch;
		const failed: string[] = [];
		const logged = spyOn(console, "error").mockImplementation(() => {});
		try {
			expect(await new StorageService().loadAllMediaAssets({ projectId: "p", onFailed: ({ id }) => failed.push(id) })).toEqual([]);
		} finally {
			logged.mockRestore();
		}
		expect(failed).toEqual(["m0"]);
	});
});

const asset = (id: string) => ({ id, name: id, type: "image", file: new File([id], `${id}.png`) }) as MediaAsset;
function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => { resolve = r; });
	return { promise, resolve };
}

describe("copying thumbnails only for media history or duplication", () => {
	const id = "m1";
	const currentUrl = `/api/storage/projects/p/media/${id}/thumbnail`;
	const url = `${currentUrl}/${"a".repeat(64)}`;
	const revisedUrl = `${currentUrl}/${"b".repeat(64)}`;
	const inline = "data:image/jpeg;base64,/9j/2Q==";

	function stubFetch(fetcher: (url: string, init?: RequestInit) => Promise<Response>) {
		const original = globalThis.fetch;
		restore = () => { globalThis.fetch = original; };
		globalThis.fetch = fetcher as typeof fetch;
	}

	test("a metadata-only update does not echo a cached thumbnail", async () => {
		stubFetch(async (_path, init) => {
			if (init?.method === "POST") {
				expect(JSON.parse(String(init.body))).not.toHaveProperty("thumbnailUrl");
				return Response.json({ ok: true });
			}
			return Response.json([{ ...metadata(1), thumbnailUrl: inline }]);
		});
		await new StorageService().setMediaWords({ projectId: "p", id, words: undefined });
	});

	test("choosing an audio track stores it and drops the words and beats heard on the track before", async () => {
		const written: Record<string, unknown>[] = [];
		let stored: Record<string, unknown> = { ...metadata(1), type: "video", audioTrack: 2, audioTracks: 3, words: [{ text: "hi", start: 0, end: 1 }], beats: { at: [1], bar: 0 } };
		stubFetch(async (_path, init) => {
			if (init?.method === "POST") {
				stored = JSON.parse(String(init.body));
				written.push(stored);
				return Response.json({ ok: true });
			}
			return Response.json([stored]);
		});
		const service = new StorageService();
		await service.setMediaAudioTrack({ projectId: "p", id, track: 1, tracks: 3 });
		await service.setMediaAudioTrack({ projectId: "p", id, track: 0, tracks: 3 });
		expect(written.map(({ audioTrack, audioTracks, words, beats }) => [audioTrack, audioTracks, words, beats])).toEqual([[1, 3, undefined, undefined], [undefined, 3, undefined, undefined]]);
	});

	test("beats are kept with the file and read back; ones that are damaged are left out", async () => {
		let stored: Record<string, unknown> = metadata(1);
		stubFetch(async (_path, init) => {
			if (init?.method === "POST") {
				stored = JSON.parse(String(init.body));
				return Response.json({ ok: true });
			}
			return Response.json([stored]);
		});
		const beats = { at: [0.5, 1], bar: 1 };
		await new StorageService().setMediaBeats({ projectId: "p", id, beats });
		expect(stored.beats).toEqual(beats);
		const load = async () => (await new StorageService().loadMediaAsset({ projectId: "p", id }))?.beats;
		expect(await load()).toEqual(beats);
		stored = { ...stored, beats: { at: "none" } };
		expect(await load()).toBeUndefined();
	});

	test("the editor shows a chosen audio track at once, without the old words and beats", () => {
		const { media } = EditorCore.getInstance();
		media.setAssets({ assets: [{ ...asset(id), type: "video", words: [{ text: "hi", start: 0, end: 1 }], beats: { at: [1], bar: 0 } } as MediaAsset] });
		let notified = 0;
		const stop = media.subscribe(() => notified++);
		media.setMediaAudioTrack({ id, track: 2, tracks: 3 });
		media.setMediaAudioTrack({ id: "missing", track: 1, tracks: 2 });
		stop();
		expect(media.getAssets()[0]).toMatchObject({ audioTrack: 2, audioTracks: 3 });
		expect(media.getAssets()[0]).not.toHaveProperty("words");
		expect(media.getAssets()[0]).not.toHaveProperty("beats");
		expect(notified).toBe(1);
	});

	test.each([true, false])("a duplicate reads the current thumbnail even with a stale reference (%s)", async (available) => {
		const calls: string[] = [];
		let copied: string | undefined;
		stubFetch(async (path, init) => {
			calls.push(init?.method ?? "GET");
			if (path === currentUrl) return available
				? new Response(inline, { headers: { "Content-Type": "text/plain" } })
				: new Response(null, { status: 404 });
			expect(path).toBe(`/api/storage/projects/copy/media/${id}`);
			if (init?.method === "POST") copied = JSON.parse(String(init.body)).thumbnailUrl;
			return Response.json({ ok: true });
		});
		await new StorageService().saveMediaAsset({ projectId: "copy", mediaAsset: { ...asset(id), thumbnailUrl: url } });
		expect(calls).toEqual(["GET", "PUT", "POST"]);
		expect(copied).toBe(available ? inline : undefined);
	});

	test.each([true, false])("undo waits for the thumbnail capture and for the delete's reply (%s)", async (available) => {
		const calls: string[] = [];
		let restored: string | undefined;
		const capturing = deferred<Response>();
		const deleting = deferred<Response>();
		const stored = { ...asset(id), thumbnailUrl: url };
		stubFetch(async (path, init) => {
			calls.push(init?.method ?? "GET");
			if (path === currentUrl) return capturing.promise;
			if (init?.method === "DELETE") return deleting.promise;
			if (init?.method === "POST") restored = JSON.parse(String(init.body)).thumbnailUrl;
			return Response.json({ ok: true }, {
				headers: init?.method === "POST" && available ? { "X-Media-Thumbnail": revisedUrl } : undefined,
			});
		});
		const { media } = EditorCore.getInstance();
		const removal = media.persistBinChange({ projectId: "p", id, asset: null, removedAsset: stored });
		const restoredAsset = { ...stored };
		media.setAssets({ assets: [restoredAsset] });
		const undo = media.persistBinChange({ projectId: "p", id, asset: restoredAsset });
		expect(calls).toEqual(["GET"]);
		capturing.resolve(available ? new Response(inline) : new Response(null, { status: 404 }));
		// The Undo's request must not reach the server before the delete: it waits for the reply.
		for (let tick = 0; tick < 20 && calls.length < 2; tick++) await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(calls).toEqual(["GET", "DELETE"]);
		deleting.resolve(Response.json({ ok: true }));
		await undo;
		expect(calls).toEqual(["GET", "DELETE", "PUT", "POST"]);
		expect(restored).toBe(available ? inline : undefined);
		expect(media.getAssets()[0].thumbnailUrl).toBe(available ? revisedUrl : undefined);
		await removal;
	});

	test("redo between an undo's file PUT and metadata POST keeps the thumbnail for the next undo", async () => {
		const firstPut = deferred<Response>();
		const putStarted = deferred<void>();
		const posted: (string | undefined)[] = [];
		let reads = 0;
		let puts = 0;
		stubFetch(async (path, init) => {
			if (path === currentUrl) {
				return ++reads === 1 ? new Response(inline) : new Response(null, { status: 404 });
			}
			if (init?.method === "PUT" && ++puts === 1) {
				putStarted.resolve();
				return firstPut.promise;
			}
			if (init?.method === "POST") posted.push(JSON.parse(String(init.body)).thumbnailUrl);
			return Response.json({ ok: true });
		});
		const { media } = EditorCore.getInstance();
		const stored = { ...asset(id), thumbnailUrl: url };
		await media.persistBinChange({ projectId: "p", id, asset: null, removedAsset: stored });
		const restoring = { ...stored };
		const undo = media.persistBinChange({ projectId: "p", id, asset: restoring });
		await putStarted.promise;
		try {
			const redo = media.persistBinChange({ projectId: "p", id, asset: null, removedAsset: restoring });
			const nextUndo = media.persistBinChange({ projectId: "p", id, asset: { ...restoring } });
			expect(posted).toEqual([]);
			firstPut.resolve(Response.json({ ok: true }));
			await Promise.all([undo, redo, nextUndo]);
			expect(posted).toEqual([inline, inline]);
		} finally {
			firstPut.resolve(Response.json({ ok: true }));
			await undo;
		}
	});
});

describe("media manager loads", () => {
	test("assets added while loading are merged, not overwritten", async () => {
		const media = EditorCore.getInstance().media;
		const stored = deferred<MediaAsset[]>();
		(storageService as any).loadAllMediaAssets = () => stored.promise;
		const load = media.loadProjectMedia({ projectId: "p" });
		expect(media.isProjectMediaLoaded({ projectId: "p" })).toBe(false);
		// e.g. an agent adding four logos during the load
		media.setAssets({ assets: [...media.getAssets(), asset("logo-1"), asset("logo-2")] });
		stored.resolve([asset("a"), asset("b"), asset("logo-1")]);
		await load;
		expect(media.getAssets().map((a) => a.id)).toEqual(["a", "b", "logo-1", "logo-2"]);
		expect(media.isProjectMediaLoaded({ projectId: "p" })).toBe(true);
	});

	test("the timeline's media are published before the rest of the bin, which counts as loaded only at the end", async () => {
		const editor = EditorCore.getInstance();
		const { media } = editor;
		const rest = deferred<MediaAsset[]>();
		(storageService as any).loadAllMediaAssets = ({ onFirstLoaded }: { onFirstLoaded?: (used: MediaAsset[]) => void }) => {
			onFirstLoaded?.([asset("used")]);
			return rest.promise;
		};
		let usedLoaded = false;
		const load = media.loadProjectMedia({ projectId: "p", onUsedLoaded: () => { usedLoaded = true; } });
		await Promise.resolve();
		expect(usedLoaded).toBe(true);
		expect(media.getAssets().map(({ id }) => id)).toEqual(["used"]);
		expect(media.isProjectMediaLoaded({ projectId: "p" })).toBe(false);
		expect(media.isLoadingMedia()).toBe(true);
		const used = media.getAssets()[0];
		rest.resolve([asset("early"), asset("used"), asset("late")]);
		await load;
		expect(media.getAssets().map(({ id }) => id)).toEqual(["early", "used", "late"]);
		// The published asset stays the same object.
		expect(media.getAssets()[1]).toBe(used);
		expect(media.isProjectMediaLoaded({ projectId: "p" })).toBe(true);
	});

	test("a stale load never overwrites a newer one or a cleared project", async () => {
		const media = EditorCore.getInstance().media;
		const first = deferred<MediaAsset[]>();
		const second = deferred<MediaAsset[]>();
		const signals: AbortSignal[] = [];
		const queue = [first, second];
		(storageService as any).loadAllMediaAssets = ({ signal }: { signal: AbortSignal }) => {
			signals.push(signal);
			return queue.shift()!.promise;
		};
		const a = media.loadProjectMedia({ projectId: "p1" });
		const b = media.loadProjectMedia({ projectId: "p2" });
		expect(signals[0].aborted).toBe(true);
		second.resolve([asset("p2-media")]);
		await b;
		first.resolve([asset("p1-media")]);
		await a;
		expect(media.getAssets().map((x) => x.id)).toEqual(["p2-media"]);
		expect(media.isProjectMediaLoaded({ projectId: "p2" })).toBe(true);
		expect(media.isLoadingMedia()).toBe(false);

		const third = deferred<MediaAsset[]>();
		(storageService as any).loadAllMediaAssets = () => third.promise;
		const c = media.loadProjectMedia({ projectId: "p3" });
		media.clearAllAssets();
		third.resolve([asset("p3-media")]);
		await c;
		expect(media.getAssets()).toEqual([]);
		expect(media.isProjectMediaLoaded({ projectId: "p3" })).toBe(false);
	});
});

describe("importing several files into Media", () => {
	/** Large files unless `small`: few are read ahead near a large one (see readAheadFor). */
	const setup = ({ small = false, count = 4 }: { small?: boolean; count?: number } = {}) => {
		const editor = EditorCore.getInstance();
		editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p" }, scenes: [], settings: { fps: { numerator: 30, denominator: 1 } } } as unknown as TProject });
		const files = "abcdefghij".slice(0, count).split("").map((name, index) => {
			const file = new File([name], `${name}.png`, { type: "image/png", lastModified: 1_700_000_000_000 + index });
			if (!small) Object.defineProperty(file, "size", { value: 300 * 1024 * 1024 });
			return file;
		});
		const reads: string[] = [];
		const process = spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => {
			reads.push(file.name);
			return { name: file.name, type: "image", file, url: `blob:${file.name}`, width: 1, height: 1 };
		});
		const saving = deferred<void>();
		const saves: string[] = [];
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ mediaAsset, onUpload }) => {
			saves.push(mediaAsset.name);
			onUpload?.(mediaAsset.file.size, mediaAsset.file.size * 2);
			if (saves.length === 1) await saving.promise;
		});
		const release = spyOn(urlRelease, "releaseMediaAssetUrls");
		restore = () => { process.mockRestore(); save.mockRestore(); release.mockRestore(); };
		const session = editor.media.startImport()!;
		return { editor, files, reads, saves, saving, release, session, process };
	};
	const until = async (done: () => boolean) => {
		for (let tries = 0; !done(); tries++) {
			if (tries > 200) throw new Error("timed out");
			await new Promise((resolve) => setTimeout(resolve, 1));
		}
	};

	test("the next files are read while one is saved, and they land in Media in file order", async () => {
		const { editor, files, reads, saves, saving, session } = setup();
		const reported: [number, string | undefined, boolean][] = [];
		const importing = editor.media.importFiles({ session, files: [...files, files[1]], onFile: ({ index, asset, reused }) => reported.push([index, asset?.name, reused]) });
		await until(() => saves.length === 1);
		await new Promise((resolve) => setTimeout(resolve, 5));
		// "a" is being saved; "b" and "c" are read meanwhile, "d" waits.
		expect(reads).toEqual(["a.png", "b.png", "c.png"]);
		saving.resolve();
		await importing;
		expect(reads).toEqual(["a.png", "b.png", "c.png", "d.png"]);
		expect(saves).toEqual(["a.png", "b.png", "c.png", "d.png"]);
		expect(editor.media.getAssets().map((asset) => asset.name)).toEqual(["a.png", "b.png", "c.png", "d.png"]);
		// The same file chosen twice is added once.
		expect(reported).toEqual([[0, "a.png", false], [1, "b.png", false], [2, "c.png", false], [3, "d.png", false], [4, "b.png", true]]);
	});

	test("a batch reads its files quietly and reports why each failed one was refused (#1630)", async () => {
		const { editor, files, saving, session, process } = setup();
		saving.resolve();
		process.mockImplementation(async ({ file, onFailure }) => {
			if (file.name !== "b.png") return { name: file.name, type: "image", file, url: `blob:${file.name}`, width: 1, height: 1 };
			onFailure?.("The file type is not supported");
			return null;
		});
		const reported: { index: number; name?: string; reason?: string }[] = [];
		await editor.media.importFiles({ session, files: files.slice(0, 3), onFile: ({ index, asset, reason }) => reported.push({ index, name: asset?.name, reason }) });
		expect(reported).toEqual([
			{ index: 0, name: "a.png", reason: undefined },
			{ index: 1, name: undefined, reason: "The file type is not supported" },
			{ index: 2, name: "c.png", reason: undefined },
		]);
		// No toast per file: the batch's toast sums the failures up.
		expect(process.mock.calls.every(([options]) => options.quiet === true)).toBe(true);
		// One file shows its own error, as before.
		await editor.media.importFiles({ session, files: [new File(["e"], "e.png", { type: "image/png" })] });
		expect(process.mock.calls.at(-1)?.[0].quiet).toBe(false);
	});

	test("while a file is still saved into Media, closing the tab asks first (#1629)", async () => {
		const { editor, files, saves, saving, session } = setup();
		const importing = editor.media.importFiles({ session, files: files.slice(0, 1) });
		await until(() => saves.length === 1);
		// The file is read (processMediaFile is stubbed here); its save, an upload of the whole file, still runs.
		expect(isPageWorkActive()).toBe(true);
		saving.resolve();
		await importing;
		expect(isPageWorkActive()).toBe(false);
	});

	test("a batch of small files reads six ahead while one is saved (#1637)", async () => {
		const { editor, files, reads, saves, saving, session } = setup({ small: true, count: 9 });
		const importing = editor.media.importFiles({ session, files });
		await until(() => saves.length === 1);
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(reads).toEqual(["a.png", "b.png", "c.png", "d.png", "e.png", "f.png", "g.png"]);
		saving.resolve();
		await importing;
		expect(saves).toEqual(files.map(({ name }) => name));
	});

	test("each file's upload is reported with its place in the import; a file reused is not uploaded (#1431)", async () => {
		const { editor, files, saving, session } = setup({ small: true });
		saving.resolve();
		const uploads: [number, number, number][] = [];
		await editor.media.importFiles({ session, files: [...files, files[1]], onFileUpload: ({ index, sent, total }) => uploads.push([index, sent, total]) });
		expect(uploads).toEqual([[0, 1, 2], [1, 1, 2], [2, 1, 2], [3, 1, 2]]);
	});

	test("Cancel while a file is sent leaves it out, without an error and with its URL given back (#1638)", async () => {
		const { editor, files, reads, saves, release, session } = setup();
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(({ mediaAsset, cancel }) => {
			saves.push(mediaAsset.file.name);
			return new Promise((_, reject) => cancel!.addEventListener("abort", () => reject(cancel!.reason)));
		});
		const error = spyOn(toast, "error");
		try {
			const cancel = new AbortController();
			const reported: number[] = [];
			const importing = editor.media.importFiles({ session, files, cancel: cancel.signal, onFile: ({ index }) => reported.push(index) });
			await until(() => saves.length === 1 && reads.length === 3);
			cancel.abort();
			await importing;
			expect(saves).toEqual(["a.png"]);
			expect(reported).toEqual([]);
			expect(editor.media.getAssets()).toEqual([]);
			expect(error).not.toHaveBeenCalled();
			await until(() => release.mock.calls.length >= 3);
			expect(release.mock.calls.map(([asset]) => asset.url).sort()).toEqual(["blob:a.png", "blob:b.png", "blob:c.png"]);
		} finally {
			save.mockRestore();
			error.mockRestore();
		}
	});

	test("Cancel once a file is sent whole finishes it, leaves the rest out and gives back what was read ahead (#1431)", async () => {
		const { editor, files, reads, saves, saving, release, session } = setup();
		const cancel = new AbortController();
		const started: number[] = [];
		const reported: [number, string | undefined][] = [];
		const importing = editor.media.importFiles({
			session, files, cancel: cancel.signal,
			onFileStart: ({ index }) => started.push(index),
			onFile: ({ index, asset }) => reported.push([index, asset?.name]),
		});
		await until(() => saves.length === 1 && reads.length === 3);
		cancel.abort();
		saving.resolve();
		await importing;
		expect(saves).toEqual(["a.png"]);
		expect(started).toEqual([0]);
		expect(reported).toEqual([[0, "a.png"]]);
		expect(editor.media.getAssets().map((asset) => asset.name)).toEqual(["a.png"]);
		await until(() => release.mock.calls.length >= 2);
		expect(release.mock.calls.map(([asset]) => asset.url).sort()).toEqual(["blob:b.png", "blob:c.png"]);
	});

	test("Cancel while a file is read leaves it out without reporting it as failed (#1431)", async () => {
		const { editor, files, saves, session, process } = setup();
		const reading = deferred<void>();
		const signals: AbortSignal[] = [];
		process.mockImplementation(async ({ signal }) => {
			signals.push(signal);
			await reading.promise;
			return null;
		});
		const cancel = new AbortController();
		const reported: number[] = [];
		const importing = editor.media.importFiles({ session, files, cancel: cancel.signal, onFile: ({ index }) => reported.push(index) });
		await until(() => signals.length > 0);
		cancel.abort();
		// The reads see the cancel through their signal.
		expect(signals.every((signal) => signal.aborted)).toBe(true);
		reading.resolve();
		await importing;
		expect(reported).toEqual([]);
		expect(saves).toEqual([]);
	});

	test("files read ahead give back their URLs when the project closes during the import", async () => {
		const { editor, files, reads, saves, saving, release, session } = setup();
		const importing = editor.media.importFiles({ session, files });
		await until(() => saves.length === 1 && reads.length === 3);
		editor.project.closeProject();
		saving.resolve();
		await importing;
		await until(() => release.mock.calls.length >= 3);
		expect(reads).toEqual(["a.png", "b.png", "c.png"]);
		expect(saves).toEqual(["a.png"]);
		expect(release.mock.calls.map(([asset]) => asset.url).sort()).toEqual(["blob:a.png", "blob:b.png", "blob:c.png"]);
	});
});

describe("frame rate on import", () => {
	const setup = () => {
		const editor = EditorCore.getInstance();
		editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p" }, scenes: [], settings: { fps: { numerator: 30, denominator: 1 } } } as unknown as TProject });
		(storageService as any).saveMediaAsset = async () => {};
		return editor;
	};
	const footage = { name: "f", type: "video", file: new File(["x"], "f.mp4"), fps: 50 } as Omit<MediaAsset, "id">;

	test("agent imports (ratchetFps: false) keep the project frame rate", async () => {
		const editor = setup();
		await editor.media.addMediaAsset({ projectId: "p", asset: footage, ratchetFps: false });
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30, denominator: 1 });
	});

	test("manual imports still raise it, as upstream", async () => {
		const editor = setup();
		await editor.media.addMediaAsset({ projectId: "p", asset: footage });
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 50, denominator: 1 });
	});

	test.each([[32.1, 32], [32, 32.1]])("successful sequential imports at %f and %f choose the highest normalized rate", async (a, b) => {
		const editor = setup();
		for (const fps of [a, b]) {
			expect(await editor.media.addMediaAsset({ projectId: "p", asset: { ...footage, fps } })).not.toBeNull();
		}
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 32, denominator: 1 });
	});

	test.each([false, true])("a failed upload preserves the rate from successful imports (overlap: %s)", async (overlap) => {
		const editor = setup();
		editor.media.setAssets({ assets: [{ ...footage, id: "old", fps: 48 }] });
		const saving = deferred<void>();
		const write = spyOn(storageService, "saveMediaAsset").mockImplementationOnce(async () => {
			await saving.promise;
			throw new Error("save failed");
		});
		try {
			const failed = editor.media.addMediaAsset({ projectId: "p", asset: { ...footage, fps: 60_000 / 1_001 } });
			if (overlap) {
				await editor.media.addMediaAsset({ projectId: "p", asset: { ...footage, fps: 59.7 } });
			}
			saving.resolve();
			expect(await failed).toBeNull();
			expect(editor.project.getActive().settings.fps).toEqual(overlap
				? { numerator: 60_000, denominator: 1_001 }
				: { numerator: 30, denominator: 1 });
		} finally {
			saving.resolve();
			write.mockRestore();
		}
	});
});

describe("a saved file that stops arriving while the project opens (#1304)", () => {
	const realFetch = globalThis.fetch;
	const limit = mediaReadLimits.stalledMs;
	// Also after a test that timed out, so later tests get the real fetch.
	afterEach(() => {
		globalThis.fetch = realFetch;
		mediaReadLimits.stalledMs = limit;
	});
	/** Runs the project's media load with reads given up after 150 ms without a byte: the ids reported missing, and the media read. */
	async function loadWhileServing(listed: object, answer: (signal?: AbortSignal) => Promise<Response>, signal?: AbortSignal) {
		mediaReadLimits.stalledMs = 150;
		const asked: string[] = [];
		globalThis.fetch = (async (url: string, init?: { signal?: AbortSignal }) => {
			if (/\/media$/.test(String(url))) return new Response(JSON.stringify([listed]));
			asked.push(String(url));
			return answer(init?.signal);
		}) as unknown as typeof fetch;
		const failed: string[] = [];
		const assets = await new StorageService().loadAllMediaAssets({ projectId: "p", onFailed: ({ id }) => failed.push(id), signal });
		return { failed, asked, assets };
	}
	/** A request that never answers, until it is stopped, as fetch does. */
	const never = (signal?: AbortSignal) => new Promise<Response>((_, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
	});

	test("an image whose reply starts and then stops is given up, asked again twice, and the load ends with it missing", async () => {
		const { failed, asked } = await loadWhileServing(
			{ id: "m0", name: "still", type: "image", fileName: "still.png", fileType: "image/png", size: 4, lastModified: 0 },
			async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2)); } })),
		);
		expect(failed).toEqual(["m0"]);
		expect(asked).toHaveLength(3);
	}, 15_000);

	test("a video whose one-byte check never answers is given up, and the load ends with it missing", async () => {
		const { failed, asked } = await loadWhileServing(
			{ id: "m1", name: "take", type: "video", fileName: "take.mp4", fileType: "video/mp4", size: 16, lastModified: 0 },
			never,
		);
		expect(failed).toEqual(["m1"]);
		expect(asked).toHaveLength(3);
	}, 15_000);

	test("a check that answers on the second try opens the file", async () => {
		let tries = 0;
		const { failed, assets } = await loadWhileServing(
			{ id: "m2", name: "take", type: "video", fileName: "take.mp4", fileType: "video/mp4", size: 16, lastModified: 0 },
			async (signal) => (++tries === 1 ? never(signal) : new Response(new Uint8Array(1), { status: 206, headers: { "Content-Range": "bytes 0-0/16" } })),
		);
		expect(failed).toEqual([]);
		expect(tries).toBe(2);
		expect(assets.map(({ id, file }) => [id, file.size])).toEqual([["m2", 16]]);
	}, 15_000);

	test("an image a server sends whole keeps the type the server gave it when the project did not record one", async () => {
		const { assets } = await loadWhileServing(
			{ id: "m3", name: "still", type: "image", fileName: "still.png", size: 4, lastModified: 0 },
			async () => new Response(new Uint8Array(4), { headers: { "Content-Type": "image/png" } }),
		);
		expect(assets.map(({ file }) => file.type)).toEqual(["image/png"]);
	});

	test("a project switch while a stalled check waits to be asked again ends the load at once, asking no more", async () => {
		const stop = new AbortController();
		const asked: string[] = [];
		const loading = loadWhileServing(
			{ id: "m4", name: "take", type: "video", fileName: "take.mp4", fileType: "video/mp4", size: 16, lastModified: 0 },
			(signal) => {
				asked.push("check");
				return never(signal);
			},
			stop.signal,
		);
		// The first check is given up at 150 ms and asked again 500 ms later: the switch comes between.
		setTimeout(() => stop.abort(), 250);
		const started = Date.now();
		await expect(loading).rejects.toBeDefined();
		expect(Date.now() - started).toBeLessThan(550);
		expect(asked).toEqual(["check"]);
	}, 15_000);
});
