import { afterEach, beforeEach, describe, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement, VideoElement } from "@/timeline";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import * as mediaProcessing from "@/media/processing";
import * as audioTrackChoice from "@/media/audio-track-choice";
import { EncodedPacket, EncodedPacketSink, Input, InputAudioTrack, InputVideoTrack, VideoSample, VideoSampleSink } from "mediabunny";
import { toast } from "sonner";
import { BUNDLE_REV_HEADER } from "./inbox-types";

// Stub the GPU modules (unused here) before EditorCore pulls them in; see scene-history.test.ts.
mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
// Asset processing needs browser media APIs: an image is 400×200 whatever its bytes.
let restoreProcessing = () => {};
beforeEach(() => {
	const process = spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file, signal }) => {
		if (signal.aborted) return null;
		return file.name.endsWith(".mp4")
			? { name: file.name, type: "video", file, width: 400, height: 200, duration: 10, fps: 120 }
			: { name: file.name, type: "image", file, width: 400, height: 200 };
	});
	restoreProcessing = () => process.mockRestore();
});
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("./draft");
const { agentSnapshot, applyDraft, pollDraft, pollChanges } = await import("./bridge");
const { snapshotHistory } = await import("./history");
const { importAgentBundle } = await import("./importer");
const { storageService } = await import("@/services/storage/service");
const { RemoteMediaFile } = await import("@/media/media-file");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const el = (type: string, id: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, type, name: id, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(0), params: {}, ...extra }) as unknown as TimelineElement;
const scene = (id: string, tracks: SceneTracks): TScene => ({ id, name: id, isMain: true, tracks, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) });
const asset = (id: string, extra: Partial<MediaAsset> = {}) => ({ id, name: id, type: "image", file: new File(["x"], `${id}.png`, { type: "image/png" }), width: 400, height: 200, ...extra }) as MediaAsset;

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [scene("main", {
		overlay: [{ id: "t-g", name: "Shapes", type: "graphic", hidden: false, elements: [el("graphic", "box", 0, 4, { agentId: "box", definitionId: "line", params: { drawProgress: 1 } })] as any }],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [el("image", "old", 0, 2, { agentId: "old", mediaId: "m-old" })] as VideoElement[] },
		audio: [],
	})];
	editor.project.setActiveProject({
		project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [asset("m-old"), asset("m-new")] });
	return editor;
}
const all = (s: TScene) => [...s.tracks.overlay, s.tracks.main, ...s.tracks.audio].flatMap((track): TimelineElement[] => track.elements);
const elements = (editor: ReturnType<typeof setup>) => editor.scenes.getScenes().flatMap(all);
const draft = (ops: unknown[], extra: Record<string, unknown> = {}) => ({ schema: "opencut-agent-draft-1", rev: `r${Math.random()}`, ops, ...extra }) as Parameters<typeof applyDraft>[0];
const image = (path: string, agent_id: string) => ({ agent_id, name: agent_id, asset: { path, type: "image", name: agent_id }, start: 0, duration: 1 });
const gate = () => {
	let open!: () => void;
	let fail!: (error: Error) => void;
	const promise = new Promise<void>((resolve, reject) => { open = resolve; fail = reject; });
	return { promise, open, fail };
};

/**
 * Fake agent file API and storage. `slow` paths wait for their gate, `missing` paths 404.
 * Storage records saved and deleted media ids; `failSave`/`failDelete` make those calls throw.
 */
function fakeBackend({ slow = new Map<string, Promise<void>>(), missing = new Set<string>(), failSave = new Set<string>(), failDelete = false, slowDelete = Promise.resolve() } = {}) {
	const state = { saved: [] as string[], deleted: [] as string[], promoted: [] as string[], results: [] as any[], fileNames: new Map<string, string>() };
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		const u = String(url);
		if (u.startsWith("/api/agent/file")) {
			const path = decodeURIComponent(u.split("p=")[1]);
			await slow.get(path);
			return missing.has(path) ? new Response(null, { status: 404 }) : new Response(new Blob(["png"], { type: "image/png" }));
		}
		if (u === "/api/agent/applied") state.results.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as typeof fetch;
	const stubs = {
		promoteMediaAssets: async ({ ids }: { ids: string[] }) => {
			state.promoted.push(...ids);
		},
		saveMediaAsset: async ({ mediaAsset }: { mediaAsset: MediaAsset }) => {
			state.saved.push(mediaAsset.id);
			state.fileNames.set(mediaAsset.id, mediaAsset.file.name);
			// e.g. the file PUT succeeded, the metadata POST hit EPERM
			if (failSave.has(mediaAsset.file.name)) throw new Error("EPERM: operation not permitted, rename");
		},
		deleteMediaAsset: async ({ id }: { id: string }) => {
			await slowDelete;
			if (failDelete) throw new Error("EBUSY: resource busy");
			state.deleted.push(id);
		},
	};
	Object.assign(storageService, stubs);
	return {
		state,
		restore: () => {
			globalThis.fetch = realFetch;
			for (const key of Object.keys(stubs)) delete (storageService as any)[key];
		},
	};
}

/**
 * Project writes to storage: records each write's project id and agent ids; `fail` returns an error to
 * throw for a project, `wait` a promise the write waits for (or that rejects).
 */
function projectWrites({ fail, wait }: { fail?: (id: string) => string | null; wait?: (id: string) => Promise<void> | undefined } = {}) {
	const writes: { id: string; agentIds: string[] }[] = [];
	(storageService as any).saveProject = async ({ project }: { project: TProject }) => {
		const id = project.metadata.id;
		writes.push({ id, agentIds: project.scenes.flatMap(all).flatMap((e) => (e.agentId ? [e.agentId] : [])) });
		await wait?.(id);
		const error = fail?.(id);
		if (error) throw new Error(error);
	};
	return { writes, restore: () => delete (storageService as any).saveProject };
}

let restore = () => {};
afterEach(() => {
	restoreProcessing();
	restore();
	restore = () => {};
	EditorCore.reset();
});

describe("draft imports stay private until commit", () => {
	test("corrupt video bytes cannot reach the draft's bin or timeline", async () => {
		const editor = setup();
		restoreProcessing();
		restoreProcessing = () => {};
		const backend = fakeBackend();
		const fetchBackend = fetch;
		globalThis.fetch = (async (url, init) =>
			String(url).startsWith("/api/agent/file")
				? new Response(new Blob(["broken video"], { type: "video/mp4" }))
				: fetchBackend(url, init)) as typeof fetch;
		const storage = spyOn(storageService, "canStoreFile")
			.mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" });
		restore = () => { storage.mockRestore(); backend.restore(); };
		await applyDraft(draft([{
			op: "add", track: { name: "Main" },
			element: { agent_id: "broken", name: "Broken", asset: { path: "broken.mp4", type: "video" }, start: 3 },
		}]));
		expect(backend.state.results.at(-1)).toMatchObject({ applied: false, results: [{ ok: false, error: expect.stringContaining("broken.mp4") }] });
		expect(backend.state.saved).toEqual([]);
		expect(backend.state.promoted).toEqual([]);
		expect(elements(editor).some(({ agentId }) => agentId === "broken")).toBe(false);
	});

	test("a bundle keeps the video when its audio codec is unsupported", async () => {
		const editor = setup();
		const before = editor.project.getActive();
		restoreProcessing();
		restoreProcessing = () => {};
		const backend = fakeBackend();
		const save = spyOn(storageService, "saveProject").mockResolvedValue();
		const upload = spyOn(storageService, "saveMediaAsset");
		const close = mock(() => {});
		const warn = spyOn(toast, "warning");
		const videoTrack: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
			canDecode: { value: async () => true }, computeDuration: { value: async () => 2 },
			getFirstTimestamp: { value: async () => 0 },
			displayWidth: { value: 16 }, displayHeight: { value: 16 },
		});
		const audioTrack: InputAudioTrack = Object.create(InputAudioTrack.prototype, {
			canDecode: { value: async () => false },
		});
		const stubs = [
			warn,
			spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" }),
			spyOn(Input.prototype, "computeDuration").mockResolvedValue(2),
			spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(videoTrack),
			spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(audioTrack),
			spyOn(EncodedPacketSink.prototype, "getPacket").mockResolvedValue(new EncodedPacket(Uint8Array.of(1), "key", 0, 2)),
			spyOn(EncodedPacketSink.prototype, "getNextPacket").mockResolvedValue(null),
			// The frame rate estimate: 30 packets a second.
			spyOn(EncodedPacketSink.prototype, "getFirstPacket").mockResolvedValue(new EncodedPacket(Uint8Array.of(1), "key", 0, 1 / 30)),
			spyOn(EncodedPacketSink.prototype, "packets").mockImplementation(async function* () {
				for (let index = 0; index < 60; index++) yield new EncodedPacket(Uint8Array.of(1), index ? "delta" : "key", index / 30, 1 / 30);
			}),
			spyOn(VideoSampleSink.prototype, "samples").mockImplementation(async function* () {
				yield Object.create(VideoSample.prototype, { close: { value: close } });
			}),
		];
		const fetchBackend = fetch;
		const recorded: unknown[] = [];
		globalThis.fetch = (async (url, init) => {
			if (String(url) === "/api/agent/bundle") return Response.json({
				name: "Bundle", width: 16, height: 16, fps: 25, mode: "creating",
				assets: [{ key: "clip", name: "Clip", path: "clip.mp4", type: "video" }],
				main: [{ agent_id: "picture", name: "Picture", asset: "clip", start: 0, sourceAudio: true }],
			}, { headers: { [BUNDLE_REV_HEADER]: "b".repeat(64) } });
			if (String(url) === "/api/agent/bundle-imported") {
				recorded.push(JSON.parse(String(init?.body)));
				return Response.json({ ok: true });
			}
			if (String(url).startsWith("/api/agent/file")) return new Response(new Blob(["video"], { type: "video/mp4" }));
			return fetchBackend(url, init);
		}) as typeof fetch;
		restore = () => { for (const stub of stubs) stub.mockRestore(); upload.mockRestore(); save.mockRestore(); backend.restore(); };
		const id = await importAgentBundle({ onStatus: () => {} });
		expect(editor.project.getActive()).toBe(before);
		expect(save).toHaveBeenCalledTimes(1);
		expect(upload).toHaveBeenCalledTimes(1);
		const [{ project }] = save.mock.calls[0];
		const [{ projectId, mediaAsset }] = upload.mock.calls[0];
		expect(id).toBe(projectId);
		// The home page stops offering the version of the bundle that became this project.
		expect(recorded).toEqual([{ rev: "b".repeat(64), projectId: id }]);
		expect(project.metadata).toMatchObject({ id, duration: T(2), mode: "creating" });
		expect(project.settings).toMatchObject({ canvasSize: { width: 16, height: 16 }, fps: { numerator: 25, denominator: 1 } });
		expect(mediaAsset).toMatchObject({ name: "Clip", type: "video", hasAudio: false, duration: 2 });
		expect(backend.state.saved).toEqual([mediaAsset.id]);
		expect(project.scenes[0].tracks.main.elements).toMatchObject([{ type: "video", mediaId: mediaAsset.id, duration: T(2) }]);
		expect(warn).toHaveBeenCalledWith("Audio unavailable in clip.mp4", expect.anything());
		expect(close).toHaveBeenCalledTimes(1);
	});

	test.each(["missing file", "invalid timeline", "failed save"] as const)("bundle import rolls back after %s without replacing the open project", async (failure) => {
		const editor = setup();
		const before = editor.project.getActive();
		const backend = fakeBackend({ missing: new Set(["bad.png"]) });
		const persisted = new Map<string, TProject>();
		const save = spyOn(storageService, "saveProject").mockImplementation(async ({ project }) => {
			if (failure === "failed save" && project.scenes.flatMap(all).length) throw new Error("Disk full");
			persisted.set(project.metadata.id, project);
		});
		const remove = spyOn(storageService, "deleteProject").mockImplementation(async ({ id }) => {
			persisted.delete(id);
		});
		const flush = spyOn(editor.project, "saveCurrentProject").mockResolvedValue(false);
		const fetchBackend = fetch;
		let recorded = 0;
		globalThis.fetch = (async (url, init) => {
			if (String(url) === "/api/agent/bundle-imported") recorded++;
			if (String(url) !== "/api/agent/bundle") return fetchBackend(url, init);
			const assets = [{ key: "ok", name: "OK", path: "ok.png", type: "image" }];
			if (failure === "missing file") assets.push({ key: "bad", name: "Bad", path: "bad.png", type: "image" });
			return Response.json({
				name: "Bundle", width: 16, height: 16, assets,
				main: [{ agent_id: "picture", name: "Picture", asset: failure === "invalid timeline" ? "bad" : "ok", start: 0, duration: 1 }],
			}, { headers: { [BUNDLE_REV_HEADER]: "c".repeat(64) } });
		}) as typeof fetch;
		restore = () => { save.mockRestore(); remove.mockRestore(); flush.mockRestore(); backend.restore(); };
		const status = mock((_text: string) => {});
		const error = { "missing file": "Cannot read asset", "invalid timeline": "Asset missing", "failed save": "Disk full" }[failure];
		await expect(importAgentBundle({ onStatus: status })).rejects.toThrow(error);
		expect(recorded).toBe(0);
		expect(editor.project.getActive()).toBe(before);
		expect(backend.state.saved).toHaveLength(1);
		expect(remove).toHaveBeenCalledTimes(1);
		const projectId = remove.mock.calls[0][0].id;
		expect(projectId).not.toBe(before.metadata.id);
		expect(persisted.size).toBe(0);
		expect(status.mock.calls.some(([message]) => message.startsWith("Done"))).toBe(false);
	});

	test("a failing draft's rollback never deletes media another edit already uses", async () => {
		const editor = setup();
		const slowBad = gate();
		const backend = fakeBackend({ slow: new Map([["bad.png", slowBad.promise]]), missing: new Set(["bad.png"]) });
		restore = backend.restore;
		// Draft A imports ok.png, then waits on bad.png (which will fail).
		const a = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("ok.png", "a-ok") }, { op: "add", track: { name: "Logos" }, element: image("bad.png", "a-bad") }]));
		while (backend.state.saved.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
		const importedId = backend.state.saved[0];
		// Meanwhile someone (a human, or a direct applyDraft call) uses that media.
		const visible = editor.media.getAssets().some((m) => m.id === importedId);
		const b = applyDraft(draft([{ op: "add", track: { name: "Clips" }, element: { agent_id: "b", name: "B", mediaId: importedId, start: 3, duration: 1 } }]));
		await new Promise((resolve) => setTimeout(resolve, 5));
		slowBad.open();
		await Promise.all([a, b]);

		expect(visible).toBe(false);
		expect(backend.state.deleted).toEqual([importedId]);
		// No clip anywhere points at media that was deleted or is not in the project.
		const known = new Set(editor.media.getAssets().map((m) => m.id));
		for (const e of elements(editor) as any[]) if (e.mediaId) {
			expect(backend.state.deleted).not.toContain(e.mediaId);
			expect(known.has(e.mediaId)).toBe(true);
		}
		const [resultA, resultB] = backend.state.results;
		expect(resultA).toMatchObject({ applied: false, rolledBack: true, cleanup: { removed: [importedId], failed: [] } });
		expect(resultB.applied).toBe(false);
		expect(resultB.results[0].error).toContain(importedId);
	});

	test("drafts run one at a time, also when applyDraft is called directly", async () => {
		const editor = setup();
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		restore = backend.restore;
		const order: string[] = [];
		const a = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "first") }])).then(() => order.push("first"));
		const b = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: { ...image("fast.png", "second"), start: 1 } }])).then(() => order.push("second"));
		await new Promise((resolve) => setTimeout(resolve, 10));
		// The second draft has not even started importing while the first one waits.
		expect(backend.state.saved.length).toBe(0);
		slow.open();
		await Promise.all([a, b]);
		expect(order).toEqual(["first", "second"]);
		expect(elements(editor).filter((e) => e.agentId === "first" || e.agentId === "second").length).toBe(2);
	});

	test("committed imports are published; ones only used by failed ops are removed", async () => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(draft([
			{ op: "add", track: { name: "Logos" }, element: image("used.png", "used") },
			{ op: "add", track: { name: "Logos" }, element: { ...image("unused.png", "unused"), text: undefined, effect: undefined, model3d: {} } },
		]));
		const result = backend.state.results.at(-1);
		expect(result.results.map((r: any) => r.ok)).toEqual([true, false]);
		const used = (elements(editor).find((e) => e.agentId === "used") as any).mediaId;
		expect(editor.media.getAssets().some((m) => m.id === used)).toBe(true);
		const unusedId = backend.state.saved.find((id) => id !== used)!;
		expect(backend.state.deleted).toEqual([unusedId]);
		expect(editor.media.getAssets().some((m) => m.id === unusedId)).toBe(false);
		// Published media is never deleted by a discard.
		expect(await editor.media.discardStagedMediaAssets({ ids: [used] })).toEqual({ removed: [], failed: [{ id: used, error: "published; kept" }] });
	});
});

describe("failed imports are cleaned up and reported", () => {
	test("a video the browser cannot decode names the reason in the bundle error and the draft result", async () => {
		const editor = setup();
		const before = editor.project.getActive();
		restoreProcessing();
		restoreProcessing = () => {};
		const backend = fakeBackend();
		const h264: InputVideoTrack = Object.create(InputVideoTrack.prototype, { codec: { value: "avc" }, canDecode: { value: async () => false } });
		const stubs = [
			spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" }),
			spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(h264),
			spyOn(storageService, "saveProject").mockResolvedValue(),
			spyOn(storageService, "deleteProject").mockResolvedValue(),
		];
		const fetchBackend = fetch;
		globalThis.fetch = (async (url, init) => {
			if (String(url) === "/api/agent/bundle") return Response.json({
				name: "Bundle", width: 16, height: 16,
				assets: [{ key: "clip", name: "Clip", path: "hunt/clip.mp4", type: "video" }],
				main: [{ agent_id: "picture", name: "Picture", asset: "clip", start: 0 }],
			}, { headers: { [BUNDLE_REV_HEADER]: "d".repeat(64) } });
			if (String(url).startsWith("/api/agent/file")) return new Response(new Blob(["mp4"], { type: "video/mp4" }));
			return fetchBackend(url, init);
		}) as typeof fetch;
		restore = () => { for (const stub of stubs) stub.mockRestore(); backend.restore(); };
		const reason = "H.264 cannot be decoded in this browser. Open the editor in Chrome, Edge or Safari, or convert the file to VP9 WebM.";
		await expect(importAgentBundle({ onStatus: () => {} })).rejects.toThrow(`Failed to save asset: hunt/clip.mp4: ${reason}`);
		expect(editor.project.getActive()).toBe(before);
		await applyDraft(draft([{ op: "add", track: { name: "Main" }, element: { agent_id: "clip", name: "Clip", asset: { path: "hunt/clip.mp4", type: "video" }, start: 3 } }]));
		expect(backend.state.results.at(-1)).toMatchObject({ applied: false, results: [{ ok: false, error: expect.stringContaining(`Failed to save asset: hunt/clip.mp4: ${reason}`),
			// No WebCodecs here: the editor's server was not asked whether it could convert.
			undecodable: [{ path: "hunt/clip.mp4", codec: "H.264", hasAlpha: false, target: "vp9-webm", ffmpegAvailable: null }] }] });
		expect(backend.state.saved).toEqual([]);
	});

	test("a draft result gives an undecodable alpha video's codec, target and missing FFmpeg as data (#1645)", async () => {
		setup();
		restoreProcessing();
		restoreProcessing = () => {};
		const backend = fakeBackend();
		const shq7: InputVideoTrack = Object.create(InputVideoTrack.prototype, {
			codec: { value: null }, internalCodecId: { value: "shq7" }, canDecode: { value: async () => false }, canBeTransparent: { value: async () => false },
		});
		const stubs = [
			spyOn(storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: null, reason: "estimate-unavailable" }),
			spyOn(Input.prototype, "getPrimaryVideoTrack").mockResolvedValue(shq7),
		];
		// A browser with WebCodecs asks the editor's server, which has no FFmpeg.
		const hadDecoder = "VideoDecoder" in globalThis;
		const decoder = (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
		(globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {};
		const fetchBackend = fetch;
		globalThis.fetch = (async (url, init) => {
			if (String(url).startsWith("/api/agent/file")) return new Response(new Blob(["shq"], { type: "video/mp4" }));
			if (String(url) === "/api/agent/video-convert") return Response.json({ error: "ffprobe was not found. Install it or set BOPENCUT_FFMPEG." }, { status: 503 });
			return fetchBackend(url, init);
		}) as typeof fetch;
		restore = () => {
			for (const stub of stubs) stub.mockRestore();
			backend.restore();
			if (hadDecoder) (globalThis as { VideoDecoder?: unknown }).VideoDecoder = decoder;
			else delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
		};
		await applyDraft(draft([
			{ op: "add", track: { name: "Main" }, element: { agent_id: "arti", name: "Arti", asset: { path: "ndi/arti.mp4", type: "video" }, start: 0 } },
			{ op: "add", track: { name: "Main" }, element: { agent_id: "arti-again", name: "Arti again", asset: { path: "ndi/arti.mp4", type: "video" }, start: 20 } },
		]));
		const video = { path: "ndi/arti.mp4", codec: "SHQ7", hasAlpha: true, target: "vp9-webm-alpha", ffmpegAvailable: false };
		expect(backend.state.results.at(-1)).toMatchObject({ applied: false, results: [
			{ ok: false, error: expect.stringContaining(`Failed to save asset: ndi/arti.mp4: ${mediaProcessing.FFMPEG_NEEDED}`), undecodable: [video] },
			// Each op that places it says so; the file was read once.
			{ ok: false, undecodable: [video] },
		] });
		expect(backend.state.saved).toEqual([]);

		// A server with FFmpeg that fails on the file: FFmpeg is there.
		const convertFailed = "The video could not be converted: ffmpeg failed: Invalid data found when processing input";
		globalThis.fetch = (async (url, init) => {
			if (String(url).startsWith("/api/agent/file")) return new Response(new Blob(["shq"], { type: "video/mp4" }));
			if (String(url) === "/api/agent/video-convert") {
				return init?.method === "POST" ? Response.json({ error: convertFailed }, { status: 422 }) : Response.json({ ok: true });
			}
			return fetchBackend(url, init);
		}) as typeof fetch;
		await applyDraft(draft([{ op: "add", track: { name: "Main" }, element: { agent_id: "arti", name: "Arti", asset: { path: "ndi/arti.mp4", type: "video" }, start: 0 } }]));
		expect(backend.state.results.at(-1)).toMatchObject({ applied: false, results: [
			{ ok: false, error: expect.stringContaining(`Failed to save asset: ndi/arti.mp4: ${convertFailed}`), undecodable: [{ ...video, ffmpegAvailable: true }] },
		] });
	});

	test("a save that fails after writing the file (metadata EPERM) deletes the partial file", async () => {
		const editor = setup();
		const before = JSON.stringify(editor.scenes.getScenes());
		const backend = fakeBackend({ failSave: new Set(["half.png"]) });
		restore = backend.restore;
		await applyDraft(draft([{ op: "delete", match: { agentId: "old" } }, { op: "add", track: { name: "Logos" }, element: image("half.png", "half") }]));
		const result = backend.state.results.at(-1);
		expect(backend.state.saved.length).toBe(1);
		expect(backend.state.deleted).toEqual(backend.state.saved);
		expect(result).toMatchObject({ applied: false, rolledBack: true });
		expect(result.results[1].error).toContain("EPERM");
		expect(JSON.stringify(editor.scenes.getScenes())).toBe(before);
	});

	test("cleanup failures are reported instead of claiming a full rollback", async () => {
		setup();
		const backend = fakeBackend({ missing: new Set(["gone.png"]), failDelete: true });
		restore = backend.restore;
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("ok.png", "ok") }, { op: "add", track: { name: "Logos" }, element: image("gone.png", "gone") }]));
		const result = backend.state.results.at(-1);
		expect(result.applied).toBe(false);
		expect(result.rolledBack).toBe(false);
		expect(result.cleanup.failed).toEqual([{ id: backend.state.saved[0], error: "EBUSY: resource busy" }]);
		expect(result.error).toContain("1 imported file could not be removed");
	});
});

describe("replace with direct media", () => {
	test("replace by mediaId uses the preloaded media", async () => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(draft([{ op: "replace", match: { agentId: "old" }, element: { mediaId: "m-new" } }]));
		const result = backend.state.results.at(-1);
		expect(result.results[0].ok).toBe(true);
		const replaced = elements(editor).find((e) => e.agentId === "old") as any;
		expect(replaced.mediaId).toBe("m-new");
		expect(replaced.id).not.toBe("old");
	});

	test("replace by asset uses the imported media", async () => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(draft([{ op: "replace", match: { agentId: "old" }, element: { asset: { path: "logo.png", type: "image", name: "Logo" }, duration: 3 } }]));
		const result = backend.state.results.at(-1);
		expect(result.results[0].ok).toBe(true);
		const replaced = elements(editor).find((e) => e.agentId === "old") as any;
		expect(replaced.mediaId).toBe(backend.state.saved[0]);
		expect(replaced.duration).toBe(T(3));
		expect(editor.media.getAssets().some((m) => m.id === backend.state.saved[0])).toBe(true);
	});
});

describe("project media whose saved file can no longer be read (#157)", () => {
	/** A saved video of the project, read from the server in parts (4 bytes, as opened). */
	const saved = (id: string) => asset(id, { type: "video", duration: 10, file: new RemoteMediaFile({ name: `${id}.mp4`, type: "video/mp4", size: 4, lastModified: 7, url: `/api/projects/p/media/${id}` }) as never });
	/** The editor with that video in its bin, and the server answering its reads with `answer`; the URLs asked. */
	function serving(answer: () => Response) {
		const editor = setup();
		editor.media.setAssets({ assets: [asset("m-old"), saved("m-vid")] });
		const backend = fakeBackend();
		const files = globalThis.fetch;
		const asked: string[] = [];
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			if (String(url).startsWith("/api/projects/p/media/")) {
				asked.push(`${url} ${new Headers(init?.headers).get("Range")}`);
				return answer();
			}
			return files(url, init);
		}) as typeof fetch;
		restore = backend.restore;
		return { editor, backend, asked };
	}
	const twoClips = [
		{ op: "add", track: { name: "Clips" }, element: { agent_id: "a", name: "a", mediaId: "m-vid", start: 3, duration: 1 } },
		{ op: "add", track: { name: "Clips" }, element: { agent_id: "b", name: "b", mediaId: "m-vid", start: 5, duration: 1 } },
	];

	test("a file the server still has is asked for once, for one byte, and the draft applies", async () => {
		const { editor, backend, asked } = serving(() => new Response(new Uint8Array([1]), { status: 206, headers: { "Content-Range": "bytes 0-0/4" } }));
		await applyDraft(draft(twoClips));
		expect(backend.state.results[0]).toMatchObject({ applied: true });
		expect(asked).toEqual(["/api/projects/p/media/m-vid bytes=0-0"]);
		expect(elements(editor).filter((e) => e.agentId === "a" || e.agentId === "b").map((e) => (e as VideoElement).mediaId)).toEqual(["m-vid", "m-vid"]);
	});

	test("a file removed from the server since the project opened is refused before the timeline changes", async () => {
		const { editor, backend } = serving(() => new Response(null, { status: 404 }));
		const before = editor.scenes.getScenes();
		await applyDraft(draft([...twoClips, { op: "set", match: { agentId: "box" }, start: 1 }]));
		const result = backend.state.results[0];
		expect(result).toMatchObject({ ok: false, applied: false });
		expect(result.error).toContain("Media m-vid (m-vid) cannot be used: Media m-vid.mp4 cannot be read (404)");
		expect(editor.scenes.getScenes()).toBe(before);
	});

	test("a file changed on the server since the project opened is refused, also as the new file of replace-media", async () => {
		const { editor, backend } = serving(() => new Response(new Uint8Array([1]), { status: 206, headers: { "Content-Range": "bytes 0-0/9" } }));
		editor.media.setAssets({ assets: [asset("m-old"), saved("m-vid"), saved("m-clip")] });
		editor.scenes.setScenes({ scenes: [scene("main", { ...editor.scenes.getActiveScene().tracks, main: { ...editor.scenes.getActiveScene().tracks.main, elements: [el("video", "cam", 0, 2, { agentId: "cam", mediaId: "m-clip" })] as VideoElement[] } })], activeSceneId: "main" });
		const before = editor.scenes.getScenes();
		await applyDraft(draft([{ op: "replace-media", match: { agentId: "cam" }, toMediaId: "m-vid" }]));
		const result = backend.state.results[0];
		expect(result).toMatchObject({ ok: false, applied: false });
		expect(result.error).toContain("changed on the server since the project was opened");
		expect(editor.scenes.getScenes()).toBe(before);
	});

	test("media the project opened without names why it could not be read", async () => {
		const { editor, backend } = serving(() => new Response(null, { status: 404 }));
		(editor.media as unknown as { missing: unknown[] }).missing = [{ id: "m-lost", name: "Interview", error: "not in storage" }];
		await applyDraft(draft([{ op: "add", track: { name: "Clips" }, element: { agent_id: "c", name: "c", mediaId: "m-lost", start: 3, duration: 1 } }]));
		expect(backend.state.results[0].error).toContain("Media Interview (m-lost) could not be read when the project opened: not in storage");
	});

	/** The bin's m-vid was imported from the agent's clips/intro.mp4, which the agent file API still serves unchanged. */
	function namedAgain(editor: ReturnType<typeof setup>) {
		const from = { name: "clips/intro.mp4", size: 3, lastModified: 1_700_000_000_000 };
		editor.media.setAssets({ assets: [asset("m-old"), { ...saved("m-vid"), importedFrom: from }] });
		const served = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: RequestInit) => String(url).startsWith("/api/agent/file")
			? new Response(new Blob(["mp4"], { type: "video/mp4" }), { headers: { "X-File-Size": "3", "X-File-Modified": String(from.lastModified) } })
			: served(url, init)) as typeof fetch;
	}
	const intro = { op: "add", track: { name: "Clips" }, element: { agent_id: "v", name: "v", asset: { path: "clips/intro.mp4", type: "video", name: "intro" }, start: 3, duration: 1 } };
	const introId = (editor: ReturnType<typeof setup>) => (elements(editor).find((e) => e.agentId === "v") as VideoElement | undefined)?.mediaId;

	test("a file the agent names again reuses its media while the saved copy can be read", async () => {
		const { editor, backend, asked } = serving(() => new Response(new Uint8Array([1]), { status: 206, headers: { "Content-Range": "bytes 0-0/4" } }));
		namedAgain(editor);
		await applyDraft(draft([intro]));
		expect(backend.state.results[0]).toMatchObject({ applied: true });
		expect(asked).toEqual(["/api/projects/p/media/m-vid bytes=0-0"]);
		expect(backend.state.saved).toEqual([]);
		expect(introId(editor)).toBe("m-vid");
	});

	test("a file the agent names again is imported anew when the saved copy is gone from the server", async () => {
		const { editor, backend } = serving(() => new Response(null, { status: 404 }));
		namedAgain(editor);
		await applyDraft(draft([intro]));
		expect(backend.state.results[0]).toMatchObject({ applied: true });
		expect(backend.state.saved).toHaveLength(1);
		expect(introId(editor)).toBe(backend.state.saved[0]);
	});

	test("a file named again whose media is removed from the bin while the draft loads stops the draft", async () => {
		const editor = setup();
		const from = { name: "shots/logo.png", size: 3, lastModified: 1_700_000_000_000 };
		editor.media.setAssets({ assets: [asset("m-old"), asset("m-logo", { importedFrom: from })] });
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		const files = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: RequestInit) => String(url) === "/api/agent/file?p=shots%2Flogo.png"
			? new Response(new Blob(["png"], { type: "image/png" }), { headers: { "X-File-Size": "3", "X-File-Modified": String(from.lastModified) } })
			: files(url, init)) as typeof fetch;
		restore = backend.restore;
		const run = applyDraft(draft([
			{ op: "add", track: { name: "Logos" }, element: image("shots/logo.png", "reuse") },
			{ op: "add", track: { name: "Logos" }, element: image("slow.png", "slow") },
		]));
		await new Promise((resolve) => setTimeout(resolve, 10));
		editor.media.setAssets({ assets: [asset("m-old")] });
		slow.open();
		await run;
		expect(backend.state.results[0]).toMatchObject({ applied: false });
		expect(backend.state.results[0].error).toContain("media no longer in the project: m-logo");
		expect(elements(editor).some((e) => e.agentId === "reuse" || e.agentId === "slow")).toBe(false);
		expect(backend.state.deleted).toEqual(backend.state.saved);
	});
});

describe("a file named again in a later draft", () => {
	/** The agent file API with each file's size and modification time, as the server sends them (no Content-Length). */
	function filesWithTimes(backend: ReturnType<typeof fakeBackend>, modified: Map<string, number>) {
		const fetchBackend = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			if (!String(url).startsWith("/api/agent/file")) return fetchBackend(url, init);
			const path = decodeURIComponent(String(url).split("p=")[1]);
			return new Response(new Blob(["png"], { type: "image/png" }), {
				headers: { "X-File-Size": "3", "X-File-Modified": String(modified.get(path) ?? 1_700_000_000_000) },
			});
		}) as typeof fetch;
		return backend;
	}

	test("reuses the media the first draft imported instead of storing the file again", async () => {
		const editor = setup();
		const modified = new Map([["shots/logo.png", 1_700_000_000_000]]);
		const backend = filesWithTimes(fakeBackend(), modified);
		restore = backend.restore;
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("shots/logo.png", "first") }]));
		expect(backend.state.saved).toHaveLength(1);
		const [imported] = backend.state.saved;
		expect(editor.media.getAssets().find((m) => m.id === imported)?.importedFrom).toEqual({ name: "shots/logo.png", size: 3, lastModified: 1_700_000_000_000 });

		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: { ...image("shots/logo.png", "second"), start: 2 } }]));
		expect(backend.state.results.at(-1)).toMatchObject({ applied: true });
		expect(backend.state.saved).toEqual([imported]);
		const byAgent = (agentId: string) => elements(editor).find((e) => e.agentId === agentId) as { mediaId?: string } | undefined;
		expect(byAgent("second")?.mediaId).toBe(imported);

		// The file changed on disk since: a new import.
		modified.set("shots/logo.png", 1_700_000_005_000);
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: { ...image("shots/logo.png", "third"), start: 4 } }]));
		expect(backend.state.saved).toHaveLength(2);
		expect(byAgent("third")?.mediaId).toBe(backend.state.saved[1]);
	});

	test("the person importing a draft's still-staged file keeps it: it is promoted, not stored again", async () => {
		const editor = setup();
		const backend = filesWithTimes(fakeBackend(), new Map([["shots/logo.png", 1_700_000_000_000]]));
		restore = backend.restore;
		// Saving is off (setup): the draft's import stays staged on disk.
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("shots/logo.png", "first") }]));
		const [imported] = backend.state.saved;
		expect(backend.state.promoted).toEqual([]);
		const session = editor.media.startImport();
		if (!session) throw new Error("Expected an import session");
		const results: { asset: MediaAsset | null; reused: boolean }[] = [];
		await editor.media.importFiles({
			session, files: [new File(["png"], "logo.png", { type: "image/png", lastModified: 1_700_000_000_000 })],
			onFile: ({ asset, reused }) => results.push({ asset, reused }),
		});
		expect(results).toEqual([{ asset: expect.objectContaining({ id: imported }), reused: true }]);
		expect(backend.state.saved).toEqual([imported]);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(backend.state.promoted).toEqual([imported]);
	});

	test("imports the file again when the draft gives it other words", async () => {
		const editor = setup();
		const backend = filesWithTimes(fakeBackend(), new Map());
		restore = backend.restore;
		const voice = (agent_id: string, words: unknown) => ({ ...image("voice.png", agent_id), asset: { path: "voice.png", type: "image", name: agent_id, words } });
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: voice("first", [{ text: "halo", start: 0, end: 0.4 }]) }]));
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: { ...voice("same", [{ text: "halo", start: 0, end: 0.4 }]), start: 2 } }]));
		expect(backend.state.saved).toHaveLength(1);
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: { ...voice("other", [{ text: "hai", start: 0, end: 0.3 }]), start: 4 } }]));
		expect(backend.state.saved).toHaveLength(2);
		expect(editor.media.getAssets().find((m) => m.id === backend.state.saved[1])?.words).toEqual([{ text: "hai", start: 0, end: 0.3 }]);
	});
});

describe("draft errors name the element", () => {
	const graphicScenes = () => [scene("main", {
		overlay: [{ id: "t-g", name: "Shapes", type: "graphic", hidden: false, elements: [el("graphic", "box", 0, 4, { agentId: "box", definitionId: "line", params: { drawProgress: 1 } })] as any }],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		audio: [],
	})];
	const run = (ops: Parameters<typeof computeAgentDraft>[0]["ops"]) =>
		computeAgentDraft({
			scenes: structuredClone(graphicScenes()),
			rootSceneId: "main",
			ops,
			mediaFor: () => undefined,
			canvas: { width: 1920, height: 1080 },
			fps: { numerator: 30, denominator: 1 },
			ripple: false,
		});

	test("three representative errors name the element", () => {
		const tag = "(box)";
		expect(run([{ op: "set", match: { agentId: "box" }, keyframes: [{ path: "opacity", time: 0, value: "bad" }] }]).results[0].error).toContain(tag);
		expect(run([{ op: "set", match: { agentId: "box" }, keyframes: [{ path: "", time: 0, value: 1 }] }]).results[0].error).toContain(tag);
		expect(run([{ op: "set", match: { agentId: "box" }, caption: { text: "hi" } }]).results[0].error).toContain(tag);
	});
});

describe("draft timing", () => {
	test.each([
		{ op: { op: "add", track: { name: "Titles" }, element: { agent_id: "title", name: "Title", text: "Hi", start: -2, duration: 1 } }, field: "start" },
		{ op: { op: "set", match: { agentId: "box" }, start: -3 }, field: "start" },
		{ op: { op: "set", match: { agentId: "old" }, trimStart: -2 }, field: "trimStart" },
	] satisfies { op: Parameters<typeof computeAgentDraft>[0]["ops"][number]; field: string }[])(
		"refuses negative $field in $op.op operations",
		({ op, field }) => {
			const scenes = setup().scenes.getScenes();
			const original = structuredClone(scenes);
			const out = computeAgentDraft({
				scenes,
				rootSceneId: "main",
				ops: [op],
				mediaFor: () => undefined,
				canvas: { width: 1920, height: 1080 },
				fps: { numerator: 30, denominator: 1 },
				ripple: false,
			});
			expect(out.results[0].ok).toBe(false);
			expect(out.results[0].error).toContain(field);
			expect(out.scenes).toEqual(original);
		},
	);
});

describe("keyframe values", () => {
	const keys = (editor: ReturnType<typeof setup>) => (elements(editor).find((e) => e.agentId === "box")?.animations as any)?.opacity?.keys?.length ?? 0;
	test("replace with an invalid value fails the op and keeps the existing keyframes", async () => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(draft([{ op: "set", match: { agentId: "box" }, keyframes: [{ path: "opacity", time: 0, value: 0 }, { path: "opacity", time: 1, value: 1 }] }]));
		expect(keys(editor)).toBe(2);
		for (const extra of [{}, { atomic: true }]) {
			await applyDraft(draft([{ op: "set", match: { agentId: "box" }, keyframesMode: "replace", keyframes: [{ path: "opacity", time: 0, value: "not a number" }] }], extra));
			const result = backend.state.results.at(-1);
			expect(result.results[0].ok).toBe(false);
			expect(result.results[0].error).toContain("invalid value for opacity");
			expect(keys(editor)).toBe(2);
		}
	});
});

describe("drafts belong to the project session they were queued in", () => {
	const otherProject = (editor: ReturnType<typeof setup>) => {
		const scenes = [scene("main-q", { overlay: [], main: { id: "t-q", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [] })];
		editor.project.setActiveProject({
			project: { metadata: { id: "q", name: "q", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main-q", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as unknown as TProject,
		});
		editor.scenes.setScenes({ scenes, activeSceneId: "main-q" });
	};

	test("opening another project while a draft loads or waits: nothing applies there, imports are removed", async () => {
		const editor = setup();
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		restore = backend.restore;
		const first = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "first") }]));
		const second = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("fast.png", "second") }]));
		await new Promise((resolve) => setTimeout(resolve, 10));
		otherProject(editor);
		slow.open();
		await Promise.all([first, second]);
		expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual([]);
		const [a, b] = backend.state.results;
		expect(a).toMatchObject({ projectId: "p", applied: false, rolledBack: true });
		expect(a.error).toContain("another project");
		expect(backend.state.deleted).toEqual(backend.state.saved);
		expect(b).toMatchObject({ projectId: "p", applied: false });
		expect(b.error).toContain("another project");
		// Neither the stale fetch nor the queued draft may start a new storage write.
		expect(backend.state.saved).toEqual([]);
	});

	test("a draft for another projectId is refused", async () => {
		setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("a.png", "a") }], { projectId: "zzz" }));
		expect(backend.state.results[0]).toMatchObject({ applied: false });
		expect(backend.state.results[0].error).toContain("not the open one");
		expect(backend.state.saved).toEqual([]);
	});

	test("reused media deleted while assets load stop the draft", async () => {
		const editor = setup();
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		restore = backend.restore;
		const run = applyDraft(draft([
			{ op: "add", track: { name: "Logos" }, element: { agent_id: "reuse", name: "reuse", mediaId: "m-new", start: 0, duration: 1 } },
			{ op: "add", track: { name: "Logos" }, element: image("slow.png", "slow") },
		]));
		await new Promise((resolve) => setTimeout(resolve, 10));
		editor.media.setAssets({ assets: [asset("m-old")] });
		slow.open();
		await run;
		expect(backend.state.results[0]).toMatchObject({ applied: false });
		expect(backend.state.results[0].error).toContain("m-new");
		expect(elements(editor).some((e) => e.agentId === "reuse" || e.agentId === "slow")).toBe(false);
		expect(backend.state.deleted).toEqual(backend.state.saved);
	});

	test("committed imports are promoted on disk once a write containing them is saved, also a later one", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const disk = projectWrites();
		restore = () => {
			backend.restore();
			disk.restore();
		};
		// Saving is off (setup): the commit is not on disk, so nothing is promoted.
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("first.png", "first") }]));
		expect(backend.state.results[0]).toMatchObject({ applied: true, saved: false, saveError: "saving is off" });
		expect(backend.state.promoted).toEqual([]);
		// Saving works: the next write contains both drafts, so both imports are promoted.
		editor.save.start();
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: { ...image("second.png", "second"), start: 1 } }]));
		expect(backend.state.results[1]).toMatchObject({ applied: true, saved: true });
		expect([...backend.state.promoted].sort()).toEqual([...backend.state.saved].sort());
	});

	test("the draft's write fails, another project opens, the background retry lands: its imports are promoted then", async () => {
		const editor = setup();
		(editor.save as any).retryDelaysMs = [10];
		const backend = fakeBackend();
		const disk = projectWrites({ fail: (id) => (id === "p" && failing ? "EIO: i/o error" : null) });
		let failing = true;
		restore = () => {
			backend.restore();
			disk.restore();
		};
		editor.save.start();
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("first.png", "first") }]));
		expect(backend.state.results[0]).toMatchObject({ applied: true, saved: false, saveError: "EIO: i/o error" });
		expect(backend.state.promoted).toEqual([]);
		failing = false;
		otherProject(editor);
		expect(await editor.save.settleProject("p")).toBeNull();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(backend.state.promoted).toEqual(backend.state.saved);
		// p was written from its own timeline (with the draft's clip), never q's.
		expect(disk.writes.filter((w) => w.id === "p").at(-1)?.agentIds).toContain("first");
		expect(disk.writes.filter((w) => w.id === "q").every((w) => !w.agentIds.includes("first"))).toBe(true);
	});

	test("a draft undone before its first successful write: the retry saves without it, and its import stays staged", async () => {
		const editor = setup();
		(editor.save as any).retryDelaysMs = [10];
		let failing = true;
		const backend = fakeBackend();
		const disk = projectWrites({ fail: (id) => (id === "p" && failing ? "EIO: i/o error" : null) });
		restore = () => {
			backend.restore();
			disk.restore();
		};
		editor.save.start();
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("first.png", "first") }]));
		expect(backend.state.results[0]).toMatchObject({ applied: true, saved: false });
		editor.command.undo();
		expect(elements(editor).some((e) => e.agentId === "first")).toBe(false);
		failing = false;
		expect(await editor.save.settle()).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(disk.writes.at(-1)?.agentIds).not.toContain("first");
		expect(backend.state.promoted).toEqual([]);
	});

	test("a write that lands while the draft's unused imports are still being removed still promotes the used ones", async () => {
		const editor = setup();
		const removal = gate();
		const backend = fakeBackend({ slowDelete: removal.promise });
		const disk = projectWrites();
		restore = () => {
			backend.restore();
			disk.restore();
		};
		editor.save.start();
		const run = applyDraft(draft([
			{ op: "add", track: { name: "Logos" }, element: image("used.png", "used") },
			// Fails after its asset was imported: that import is unused and removed (slowly).
			{ op: "replace", match: { agentId: "nope" }, element: image("unused.png", "unused") },
		]));
		await new Promise((resolve) => setTimeout(resolve, 20));
		// The project closes while the removal runs: its background write has the draft.
		otherProject(editor);
		expect(await editor.save.settleProject("p")).toBeNull();
		removal.open();
		await run;
		await new Promise((resolve) => setTimeout(resolve, 5));
		const used = backend.state.fileNames;
		const usedId = [...used.entries()].find(([, name]) => name.includes("used") && !name.includes("unused"))?.[0];
		expect(usedId).toBeDefined();
		expect(backend.state.results[0]).toMatchObject({ applied: true, saved: true });
		expect(backend.state.promoted).toEqual([usedId as string]);
	});

	test("the draft's write hangs while another project opens and saves: the draft is not reported saved", async () => {
		const editor = setup();
		(editor.save as any).retryDelaysMs = [10];
		const backend = fakeBackend();
		const hung = gate();
		let pWrites = 0;
		const disk = projectWrites({ wait: (id) => (id === "p" && ++pWrites === 1 ? hung.promise : undefined) });
		restore = () => {
			backend.restore();
			disk.restore();
		};
		editor.save.start();
		const run = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("first.png", "first") }]));
		await new Promise((resolve) => setTimeout(resolve, 10));
		otherProject(editor);
		// q saves at once and is clean: that says nothing about p.
		expect(await editor.save.flush()).toBe(true);
		hung.fail(new Error("EIO: i/o error"));
		await run;
		expect(backend.state.results[0]).toMatchObject({ applied: true, saved: false, saveError: "EIO: i/o error" });
		expect(backend.state.promoted).toEqual([]);
		// The retry from p's snapshot lands, and the import is promoted then.
		expect(await editor.save.settleProject("p")).toBeNull();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(backend.state.promoted).toEqual(backend.state.saved);
	});

	// #145: once a project is closed, its draft has only that project's work left (an upload to finish, the
	// rollback, the result). Drafts for other projects stop waiting for it; drafts for the same project do not.
	const textDraft = (agentId: string, extra: Record<string, unknown> = {}) =>
		draft([{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: agentId, name: agentId, text: agentId, start: 0, duration: 1 } }], extra);
	const within = (run: Promise<void>, ms: number) => Promise.race([run.then(() => true), Bun.sleep(ms).then(() => false)]);
	/** Records the project of every removal; `started` opens at the first one. */
	const watchDeletes = () => {
		const projects: string[] = [];
		const started = gate();
		const original = storageService.deleteMediaAsset.bind(storageService);
		const spy = spyOn(storageService, "deleteMediaAsset").mockImplementation(async (args) => {
			projects.push(args.projectId);
			started.open();
			return original(args);
		});
		return { projects, started, restore: () => spy.mockRestore() };
	};

	test("a draft for the new project finishes while the previous project's staged upload is held; the upload is removed from its own project after its write", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const uploading = gate();
		const release = gate();
		const original = storageService.saveMediaAsset.bind(storageService);
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async (args) => {
			await original(args);
			uploading.open();
			await release.promise;
		});
		const deletes = watchDeletes();
		restore = () => { save.mockRestore(); deletes.restore(); backend.restore(); };
		const first = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "first") }]));
		await uploading.promise;
		otherProject(editor);
		const second = applyDraft(textDraft("second"));
		try {
			expect(await within(second, 100)).toBe(true);
			// Nothing is removed while the upload is still being written.
			expect(backend.state.deleted).toEqual([]);
		} finally {
			release.open();
			await Promise.all([first, second]);
		}
		expect(backend.state.results.map((r) => [r.projectId, r.applied])).toEqual([["q", true], ["p", false]]);
		expect(backend.state.results[1].error).toContain("another project");
		expect(backend.state.deleted).toEqual(backend.state.saved);
		expect(deletes.projects).toEqual(["p"]);
		expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual(["second"]);
	});

	test("a draft for the new project finishes while a failed draft's rollback is still running; the rollback stays in its project and runs once", async () => {
		const editor = setup();
		const removal = gate();
		const backend = fakeBackend({ slowDelete: removal.promise, missing: new Set(["gone.png"]) });
		const deletes = watchDeletes();
		restore = () => { deletes.restore(); backend.restore(); };
		const first = applyDraft(draft([
			{ op: "add", track: { name: "Logos" }, element: image("ok.png", "ok") },
			{ op: "add", track: { name: "Logos" }, element: image("gone.png", "gone") },
		]));
		await deletes.started.promise;
		otherProject(editor);
		const second = applyDraft(textDraft("second"));
		try {
			expect(await within(second, 100)).toBe(true);
		} finally {
			removal.open();
			await Promise.all([first, second]);
		}
		expect(backend.state.results.map((r) => [r.projectId, r.applied])).toEqual([["q", true], ["p", false]]);
		expect(backend.state.results[1]).toMatchObject({ rolledBack: true });
		expect(deletes.projects).toEqual(["p"]);
		expect(backend.state.deleted).toEqual(backend.state.saved);
	});

	test("a draft in a project opened again waits for that project's earlier draft to finish its rollback", async () => {
		const editor = setup();
		const backend = fakeBackend({ missing: new Set(["gone.png"]) });
		const restoring = gate();
		const restoreStarted = gate();
		const writes: unknown[] = [];
		const words = spyOn(storageService, "setMediaWords").mockImplementation(async ({ projectId, id, words }) => {
			writes.push([projectId, id, words?.map((word) => word.text) ?? null]);
			// The second write is the first draft putting the old words back.
			if (writes.length === 2) {
				restoreStarted.open();
				await restoring.promise;
			}
		});
		restore = () => { words.mockRestore(); backend.restore(); };
		const first = applyDraft(draft([
			{ op: "words", mediaId: "m-old", words: [{ text: "first", start: 0, end: 1 }] },
			{ op: "add", track: { name: "Logos" }, element: image("gone.png", "gone") },
		]));
		await restoreStarted.promise;
		const p = editor.project.getActive();
		otherProject(editor);
		editor.project.setActiveProject({ project: p });
		editor.scenes.setScenes({ scenes: p.scenes, activeSceneId: "main" });
		const second = applyDraft(draft([{ op: "words", mediaId: "m-old", words: [{ text: "second", start: 0, end: 1 }] }]));
		try {
			expect(await within(second, 50)).toBe(false);
		} finally {
			restoring.open();
			await Promise.all([first, second]);
		}
		expect(writes).toEqual([["p", "m-old", ["first"]], ["p", "m-old", null], ["p", "m-old", ["second"]]]);
	});

	test("the poller in another project reads and applies its draft while the previous project's draft still loads", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		const realFetch = globalThis.fetch;
		const drafts: Record<string, unknown> = {
			p: draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "first") }], { rev: "for-p", projectId: "p" }),
			q: textDraft("second", { rev: "for-q", projectId: "q" }),
		};
		globalThis.fetch = (async (url: string, init?: unknown) => String(url).startsWith("/api/agent/draft?")
			? new Response(JSON.stringify(drafts[editor.project.getActive().metadata.id]))
			: realFetch(url as never, init as never)) as typeof fetch;
		const ready = () => {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
		};
		let first: Promise<void> = Promise.resolve();
		try {
			ready();
			first = pollDraft();
			await Bun.sleep(10);
			otherProject(editor);
			ready();
			expect(await within(pollDraft(), 100)).toBe(true);
			expect(backend.state.results.map((r) => [r.rev, r.applied])).toEqual([["for-q", true]]);
		} finally {
			slow.open();
			await first;
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(backend.state.results.map((r) => [r.rev, r.projectId, r.applied])).toEqual([["for-q", "q", true], ["for-p", "p", false]]);
	});

	test("every result says when its draft was queued, so a late one does not replace a later draft's", async () => {
		setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(textDraft("one"));
		const [result] = backend.state.results;
		expect(typeof result.startedAt).toBe("string");
		expect(result.startedAt <= result.appliedAt).toBe(true);
	});

	test("drafts queued in the same millisecond still get strictly later queue times", async () => {
		setup();
		const backend = fakeBackend();
		restore = () => { setSystemTime(); backend.restore(); };
		setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
		await Promise.all([applyDraft(textDraft("one")), applyDraft(textDraft("two"))]);
		const [one, two] = backend.state.results;
		expect(one.startedAt < two.startedAt).toBe(true);
	});

	test("a draft without a projectId, still finishing in the closed project, is not applied again in the next one", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		const realFetch = globalThis.fetch;
		// Like the server: draft.json keeps the draft until a result for its rev is posted.
		const unscoped = draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "first") }], { rev: "unscoped" });
		globalThis.fetch = (async (url: string, init?: unknown) => String(url).startsWith("/api/agent/draft?")
			? new Response(JSON.stringify(backend.state.results.length ? null : unscoped))
			: realFetch(url as never, init as never)) as typeof fetch;
		const ready = () => {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
		};
		let first: Promise<void> = Promise.resolve();
		try {
			ready();
			first = pollDraft();
			await Bun.sleep(10);
			otherProject(editor);
			ready();
			await pollDraft();
			expect(backend.state.results).toEqual([]);
		} finally {
			slow.open();
			await first;
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual([]);
		expect(backend.state.results.map((r) => [r.rev, r.projectId, r.applied])).toEqual([["unscoped", "p", false]]);
	});

	test("a draft for a session that is already closed is refused at once, without holding up the open project's drafts", async () => {
		const editor = setup();
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		restore = backend.restore;
		const closed = { projectId: "p", session: editor.project.getSession() };
		const first = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "first") }]));
		await Bun.sleep(10);
		otherProject(editor);
		const stale = applyDraft(textDraft("stale"), { session: closed });
		const second = applyDraft(textDraft("second"));
		try {
			expect(await within(Promise.all([stale, second]).then(() => {}), 100)).toBe(true);
		} finally {
			slow.open();
			await first;
		}
		expect(backend.state.results.map((r) => [r.projectId, r.applied])).toEqual([["p", false], ["q", true], ["p", false]]);
		expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual(["second"]);
	});

	test("words put back by a failed draft reach the project when it was opened again meanwhile, also while its media load", async () => {
		const editor = setup();
		const project = editor.project.getActive();
		const backend = fakeBackend({ missing: new Set(["gone.png"]) });
		const restoring = gate();
		const restoreStarted = gate();
		const loadRead = gate();
		const loadFinish = gate();
		let calls = 0;
		const words = spyOn(storageService, "setMediaWords").mockImplementation(async () => {
			if (++calls === 2) {
				restoreStarted.open();
				await restoring.promise;
			}
		});
		// The reopened project's load read the draft's words from disk, before they were put back.
		const load = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () => {
			loadRead.open();
			await loadFinish.promise;
			return [asset("m-old", { words: [{ text: "temporary", start: 0, end: 1 }] }), asset("m-new")];
		});
		restore = () => { words.mockRestore(); load.mockRestore(); backend.restore(); };
		const run = applyDraft(draft([
			{ op: "words", mediaId: "m-old", words: [{ text: "temporary", start: 0, end: 1 }] },
			{ op: "add", track: { name: "Logos" }, element: image("gone.png", "gone") },
		]));
		await restoreStarted.promise;
		editor.project.closeProject();
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
		let reopening = editor.media.loadProjectMedia({ projectId: "p" });
		await loadRead.promise;
		restoring.open();
		await run;
		loadFinish.open();
		await reopening;
		expect(editor.media.getAssets().find(({ id }) => id === "m-old")?.words).toBeUndefined();
		// Words written after the put-back, while a load runs, are the ones the load ends with.
		const reloadRead = gate();
		const reloadFinish = gate();
		load.mockImplementation(async () => {
			reloadRead.open();
			await reloadFinish.promise;
			return [asset("m-old", { words: [{ text: "temporary", start: 0, end: 1 }] }), asset("m-new")];
		});
		reopening = editor.media.loadProjectMedia({ projectId: "p" });
		await reloadRead.promise;
		editor.media.storedMediaWords({ projectId: "p", id: "m-old", words: undefined });
		editor.media.setMediaWords({ id: "m-old", words: [{ text: "newer", start: 0, end: 1 }] });
		reloadFinish.open();
		await reopening;
		expect(editor.media.getAssets().find(({ id }) => id === "m-old")?.words?.map(({ text }) => text)).toEqual(["newer"]);
		// Once loaded, words put back later reach the open project directly.
		editor.media.storedMediaWords({ projectId: "p", id: "m-old", words: [{ text: "back", start: 0, end: 1 }] });
		editor.media.storedMediaWords({ projectId: "other", id: "m-old", words: [] });
		expect(editor.media.getAssets().find(({ id }) => id === "m-old")?.words?.map(({ text }) => text)).toEqual(["back"]);
	});

	test("a poll that read a draft before it finished in a closed project does not apply it in the next one", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		const realFetch = globalThis.fetch;
		const unscoped = draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "first") }], { rev: "unscoped" });
		const qRead = gate();
		const qReading = gate();
		globalThis.fetch = (async (url: string, init?: unknown) => {
			if (!String(url).startsWith("/api/agent/draft?")) return realFetch(url as never, init as never);
			if (editor.project.getActive().metadata.id === "q") {
				// Read while p still applied it (draft.json still had it); the answer arrives after p finished.
				qReading.open();
				await qRead.promise;
				return new Response(JSON.stringify(unscoped));
			}
			return new Response(JSON.stringify(backend.state.results.length ? null : unscoped));
		}) as typeof fetch;
		const ready = () => {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
		};
		try {
			ready();
			const first = pollDraft();
			await Bun.sleep(10);
			otherProject(editor);
			ready();
			const late = pollDraft();
			await qReading.promise;
			slow.open();
			await first;
			expect(backend.state.results.map((r) => [r.rev, r.projectId, r.applied])).toEqual([["unscoped", "p", false]]);
			qRead.open();
			await late;
		} finally {
			slow.open();
			qRead.open();
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(backend.state.results.map((r) => [r.rev, r.projectId, r.applied])).toEqual([["unscoped", "p", false]]);
		expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual([]);
	});

	test("a result the server keeps refusing does not stop the next drafts", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		const queue = [textDraft("one", { rev: "one" }), textDraft("two", { rev: "two" })];
		let refused = 0;
		let refusing = true;
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url).startsWith("/api/agent/draft?")) return new Response(JSON.stringify(queue[0] ?? null));
			if (String(url) === "/api/agent/applied") {
				const { rev } = JSON.parse(init?.body ?? "{}");
				if (rev === "one" && refusing) { refused++; return new Response("{}", { status: 500 }); }
				queue.shift();
			}
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		const ready = () => {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
		};
		try {
			ready();
			await pollDraft();
			// draft.json still holds "one" (its result never landed). The next project still reads it, and
			// does not apply it; the next draft the agent writes applies.
			otherProject(editor);
			ready();
			await pollDraft();
			expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual([]);
			queue.shift();
			await pollDraft();
			expect(refused).toBe(3);
			expect(backend.state.results.map((r) => r.rev)).toEqual(["two"]);
			expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual(["two"]);
			// The server stores it at last: posted then.
			refusing = false;
			await pollDraft();
			expect(backend.state.results.map((r) => r.rev)).toEqual(["two", "one"]);
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
	});

	test("a draft that waits behind another applies right after it, without a new wake-up", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend(), disk = projectWrites();
		const realFetch = globalThis.fetch;
		const queue = ["first", "second"].map((name, start) => draft([{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: name, name, text: name, start, duration: 1 } }], { rev: name }));
		const asked: URLSearchParams[] = [];
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url).startsWith("/api/agent/draft?")) {
				asked.push(new URL(String(url), "http://localhost").searchParams);
				return new Response(JSON.stringify(queue[0] ?? null), { headers: queue.length > 1 ? { "x-bopcut-more-drafts": "1" } : {} });
			}
			if (String(url) === "/api/agent/applied") queue.shift();
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		try {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
			editor.save.start();
			await pollDraft();
			for (let i = 0; i < 50 && backend.state.results.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 20));
			expect(backend.state.results.map((r) => [r.rev, r.applied, r.error])).toEqual([["first", true, undefined], ["second", true, undefined]]);
			expect(elements(editor).map((e) => e.agentId).filter((id) => id === "first" || id === "second").sort()).toEqual(["first", "second"]);
			// It names its project, and the drafts it answered already; nothing more was asked once none waited.
			expect(asked.map((query) => [query.get("projectId"), query.getAll("skip").includes("first")])).toEqual([
				[editor.project.getActive().metadata.id, false], [editor.project.getActive().metadata.id, true],
			]);
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			disk.restore();
			(globalThis as any).localStorage = previousStorage;
		}
	});

	test("a result too large to store is posted again without the op results, not dropped", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		const queue = [textDraft("big", { rev: "big" })];
		const posted: any[] = [];
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url).startsWith("/api/agent/draft?")) return new Response(JSON.stringify(queue[0] ?? null));
			if (String(url) === "/api/agent/applied") {
				const body = JSON.parse(init?.body ?? "{}");
				posted.push(body);
				// The server takes the outcome only once the op results are left out.
				if (body.results?.length) return new Response("{}", { status: 413 });
				queue.shift();
			}
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		try {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
			await pollDraft();
			expect(posted.map((body) => [body.rev, body.results.length, body.resultsTooLarge])).toEqual([["big", 1, undefined], ["big", 0, 1]]);
			expect(backend.state.results.map((r) => [r.rev, r.applied, r.resultsTooLarge])).toEqual([["big", true, 1]]);
			// Posted, so not posted again by later polls.
			await pollDraft();
			expect(posted.length).toBe(2);
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
	});

	test("a draft another editor took is left alone; once it is free here it applies", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		const claims: { rev: string; tab: string }[] = [];
		let takenElsewhere = true;
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url).startsWith("/api/agent/draft?")) return new Response(JSON.stringify(textDraft("one", { rev: "one" })));
			if (String(url) === "/api/agent/draft-claim") {
				claims.push(JSON.parse(init?.body ?? "{}"));
				return Response.json({ claimed: !takenElsewhere });
			}
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		try {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
			const before = elements(editor).map((e) => e.agentId).filter(Boolean);
			// A hidden editor (another browser) took it: this tab neither applies nor answers it.
			await pollDraft();
			expect(claims.map((claim) => claim.rev)).toEqual(["one"]);
			expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual(before);
			expect(backend.state.results).toEqual([]);
			// Given to this tab, it applies as usual.
			takenElsewhere = false;
			await pollDraft();
			expect(elements(editor).map((e) => e.agentId).filter(Boolean).sort()).toEqual([...before, "one"].sort());
			expect(backend.state.results.map((r) => r.rev)).toEqual(["one"]);
			expect(new Set(claims.map((claim) => claim.tab)).size).toBe(1);
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
	});

	test("a result posted on a retry keeps its draft from applying through a read that started before", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		const unscoped = textDraft("first", { rev: "unscoped" });
		let down = true;
		const held = gate();
		const holding = gate();
		let qReads = 0;
		globalThis.fetch = (async (url: string, init?: unknown) => {
			if (String(url) === "/api/agent/applied" && down) return new Response("{}", { status: 503 });
			if (!String(url).startsWith("/api/agent/draft?")) return realFetch(url as never, init as never);
			if (editor.project.getActive().metadata.id === "q" && ++qReads === 1) {
				// Read while the result was not posted yet (draft.json still had it); answered after it was.
				holding.open();
				await held.promise;
				return new Response(JSON.stringify(unscoped));
			}
			return new Response(JSON.stringify(backend.state.results.length ? null : unscoped));
		}) as typeof fetch;
		const ready = () => {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
		};
		try {
			ready();
			await pollDraft();
			otherProject(editor);
			ready();
			const late = pollDraft();
			await holding.promise;
			down = false;
			await pollDraft(); // posts the result again: it lands
			expect(backend.state.results.map((r) => [r.rev, r.projectId])).toEqual([["unscoped", "p"]]);
			held.open();
			await late;
		} finally {
			held.open();
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(backend.state.results.map((r) => [r.rev, r.projectId])).toEqual([["unscoped", "p"]]);
		expect(elements(editor).map((e) => e.agentId).filter(Boolean)).toEqual([]);
	});

	test("each unposted result is posted again on its own: one the server keeps refusing does not hold up the others", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		const drafts: Record<string, unknown> = { p: textDraft("a", { rev: "a", projectId: "p" }), q: textDraft("b", { rev: "b", projectId: "q" }) };
		let refusingA = true;
		let bTries = 0;
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url).startsWith("/api/agent/draft?")) return new Response(JSON.stringify(drafts[editor.project.getActive().metadata.id]));
			if (String(url) === "/api/agent/applied") {
				const { rev } = JSON.parse(init?.body ?? "{}");
				if ((rev === "a" && refusingA) || (rev === "b" && ++bTries === 1)) return new Response("{}", { status: 503 });
			}
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		const ready = () => {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
		};
		try {
			ready();
			await pollDraft();
			otherProject(editor);
			ready();
			await pollDraft();
			await pollDraft(); // "a" is refused again, "b" lands
			expect(backend.state.results.map((r) => r.rev)).toEqual(["b"]);
			refusingA = false;
			await pollDraft();
			expect(backend.state.results.map((r) => r.rev)).toEqual(["b", "a"]);
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
	});

	test("words put back during one load do not reach a later load, also not through another project's word update", async () => {
		const editor = setup();
		const projectP = editor.project.getActive();
		const scenesP = editor.scenes.getScenes();
		// A project switch empties the media: each load's own storage read decides the words.
		editor.media.setAssets({ assets: [] });
		const reads = [gate(), gate(), gate()];
		const finishes = [gate(), gate(), gate()];
		let loads = 0;
		const load = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () => {
			const i = loads++;
			reads[i].open();
			await finishes[i].promise;
			return [asset("m-old", { words: [{ text: `stored-${i}`, start: 0, end: 1 }] })];
		});
		restore = () => load.mockRestore();
		const first = editor.media.loadProjectMedia({ projectId: "p" });
		await reads[0].promise;
		editor.media.storedMediaWords({ projectId: "p", id: "m-old", words: [{ text: "put back", start: 0, end: 1 }] });
		otherProject(editor);
		const second = editor.media.loadProjectMedia({ projectId: "q" });
		await reads[1].promise;
		// A project made by duplicating "p" has the same media ids.
		editor.media.setMediaWords({ id: "m-old", words: [{ text: "from q", start: 0, end: 1 }] });
		editor.project.setActiveProject({ project: projectP });
		editor.scenes.setScenes({ scenes: scenesP, activeSceneId: "main" });
		const third = editor.media.loadProjectMedia({ projectId: "p" });
		await reads[2].promise;
		for (const finish of finishes) finish.open();
		await Promise.all([first, second, third]);
		expect(editor.media.getAssets().find(({ id }) => id === "m-old")?.words?.map(({ text }) => text)).toEqual(["stored-2"]);
	});
	test("a result the server could not store (an error status) is posted again before the next draft is read", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		let posts = 0;
		globalThis.fetch = (async (url: string, init?: unknown) => {
			if (String(url).startsWith("/api/agent/draft?")) return new Response(JSON.stringify(backend.state.results.length ? null : textDraft("once", { rev: "once" })));
			if (String(url) === "/api/agent/applied" && ++posts === 1) return new Response("{}", { status: 503 });
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		(editor.project as any).isLoading = false;
		(editor.media as any).loadedProjectId = "p";
		(editor.media as any).isLoading = false;
		try {
			await pollDraft();
			expect(backend.state.results).toEqual([]);
			await pollDraft();
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(posts).toBe(2);
		expect(backend.state.results.map((r) => [r.rev, r.applied])).toEqual([["once", true]]);
	});
});

describe("malformed element trees", () => {
	test("a null element inside a compound fails its op before anything is imported, and a result is written", async () => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(draft([
			{ op: "add", track: { name: "Logos" }, element: image("ok.png", "ok") },
			{ op: "compound", name: "Broken", elements: [null] },
		]));
		const [result] = backend.state.results;
		expect(result).toMatchObject({ applied: false, rolledBack: true });
		expect(result.results[1].error).toContain("not an object");
		expect(backend.state.deleted).toEqual(backend.state.saved);
		expect(elements(editor).some((e) => e.agentId === "ok")).toBe(false);
	});
});

describe("the draft poller", () => {
	test("a project opened while draft.json is read: the draft is left for the next poll, not applied or refused", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: unknown) => {
			if (String(url).startsWith("/api/agent/draft?")) {
				// The human opens another project while the poll waits for the file.
				const scenes = [scene("main-q", { overlay: [], main: { id: "t-q", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [] })];
				editor.project.setActiveProject({ project: { metadata: { id: "q", name: "q", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main-q", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as unknown as TProject });
				editor.scenes.setScenes({ scenes, activeSceneId: "main-q" });
				return new Response(JSON.stringify(draft([{ op: "delete", match: { agentId: "old" } }])));
			}
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		// The open project is ready: loaded, its media loaded, nothing to save.
		(editor.project as any).isLoading = false;
		(editor.media as any).loadedProjectId = "p";
		(editor.media as any).isLoading = false;
		try {
			const { agentReadiness } = await import("./bridge");
			expect(agentReadiness().ready).toBe(true);
			await pollDraft();
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(backend.state.results).toEqual([]);
		expect([...store.keys()]).toEqual([]);
		expect(editor.project.getActive().metadata.id).toBe("q");
	});

	test("a rev that was applied before another one is not applied again", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		const drafts = ["r1", "r2", "r1"].map((rev) => draft([{ op: "words", mediaId: "nope", words: [] }], { rev }));
		globalThis.fetch = (async (url: string, init?: unknown) =>
			String(url).startsWith("/api/agent/draft?") ? new Response(JSON.stringify(drafts.shift())) : realFetch(url as never, init as never)) as typeof fetch;
		(editor.project as any).isLoading = false;
		(editor.media as any).loadedProjectId = "p";
		(editor.media as any).isLoading = false;
		try {
			for (let i = 0; i < 3; i++) await pollDraft();
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(backend.state.results.map(({ rev }) => rev)).toEqual(["r1", "r2"]);
	});

	test("a result that did not reach the server is posted again, and its draft is not applied again meanwhile, in any project", async () => {
		const editor = setup();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const backend = fakeBackend();
		const realFetch = globalThis.fetch;
		const project = editor.project.getActive();
		const sent = draft([{ op: "delete", match: { agentId: "box" } }], { rev: "once" });
		let down = true;
		const reads: string[] = [];
		globalThis.fetch = (async (url: string, init?: unknown) => {
			if (String(url).startsWith("/api/agent/draft?")) {
				reads.push(down ? "down" : "up");
				// The server moves a draft aside once its result is posted.
				return new Response(JSON.stringify(backend.state.results.length ? null : sent));
			}
			if (down && String(url) === "/api/agent/applied") throw new TypeError("server is restarting");
			return realFetch(url as never, init as never);
		}) as typeof fetch;
		const ready = () => {
			(editor.project as any).isLoading = false;
			(editor.media as any).loadedProjectId = editor.project.getActive().metadata.id;
			(editor.media as any).isLoading = false;
		};
		try {
			ready();
			await pollDraft();
			expect(elements(editor).some((e) => e.agentId === "box")).toBe(false);
			editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "q" } } });
			editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
			ready();
			// Still down: the next project reads the draft (draft.json keeps it), but does not apply it.
			await pollDraft();
			expect(reads).toEqual(["down", "down"]);
			expect(elements(editor).some((e) => e.agentId === "box")).toBe(true);
			down = false;
			await pollDraft();
		} finally {
			globalThis.fetch = realFetch;
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		}
		expect(backend.state.results).toMatchObject([{ rev: "once", projectId: "p", applied: true }]);
		expect(elements(editor).some((e) => e.agentId === "box")).toBe(true);
	});
});

describe("basedOn is checked before anything is imported", () => {
	const addOtherRoot = (editor: ReturnType<typeof setup>) => {
		const main = editor.scenes.getActiveScene().tracks.main;
		const other = scene("other", { overlay: [], main: { ...main, id: "t-other", elements: main.elements.map((element) => ({ ...element, id: "other-clip" })) }, audio: [] });
		editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), { ...other, isMain: false }], activeSceneId: "main" });
	};

	test.each(["root", "project"])("rejects a cut based on another %s before staging assets", async (context) => {
		const editor = setup();
		addOtherRoot(editor);
		const backend = fakeBackend();
		restore = backend.restore;
		const basedOn = `before-switch-${context}`;
		snapshotHistory.record(basedOn, editor.scenes.getScenes(), { projectId: "p", rootSceneId: "main" });
		if (context === "root") {
			await editor.scenes.switchToScene({ sceneId: "other" });
		} else {
			const project = editor.project.getActive();
			editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "other-project" } } });
		}
		const before = editor.scenes.getScenes();
		await applyDraft(draft([
			{ op: "cut", start: 0.5, end: 1 },
			{ op: "add", track: { name: "Logos" }, element: image("a.png", "a") },
		], { basedOn }));
		expect(editor.scenes.getScenes()).toBe(before);
		expect(backend.state.saved).toEqual([]);
		expect(backend.state.results[0]).toMatchObject({ applied: false, stale: true, sceneId: context === "root" ? "other" : "main" });
		expect(backend.state.results[0].error).toContain("basedOn belongs to a different project or root scene");
	});

	test("a draft queued on one root cannot cut another root before it starts", async () => {
		const editor = setup();
		addOtherRoot(editor);
		const backend = fakeBackend();
		restore = backend.restore;
		const run = applyDraft(draft([{ op: "cut", start: 0.5, end: 1 }]));
		const switched = editor.scenes.switchToScene({ sceneId: "other" });
		await switched;
		await run;
		expect(editor.scenes.getActiveScene().tracks.main.elements[0]?.duration).toBe(T(2));
		expect(backend.state.results[0]).toMatchObject({ applied: false, sceneId: "other" });
		expect(backend.state.results[0].error).toContain("another scene");
	});

	test("the poller refuses a root switch while reading a draft even if the editor becomes unready", async () => {
		const editor = setup();
		addOtherRoot(editor);
		const backend = fakeBackend();
		const pending = gate();
		const getIsLoading = spyOn(editor.project, "getIsLoading").mockReturnValue(false);
		const mediaLoaded = spyOn(editor.media, "isProjectMediaLoaded").mockReturnValue(true);
		const stored = new Map<string, string>();
		const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
		});
		restore = () => {
			backend.restore();
			getIsLoading.mockRestore();
			mediaLoaded.mockRestore();
			if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
			else Reflect.deleteProperty(globalThis, "localStorage");
		};
		const read = globalThis.fetch;
		globalThis.fetch = (async (url, init) => {
			if (!String(url).startsWith("/api/agent/draft?")) return read(url, init);
			await pending.promise;
			return Response.json(draft([{ op: "cut", start: 0.5, end: 1 }]));
		}) as typeof fetch;
		const running = pollDraft();
		try {
			await editor.scenes.switchToScene({ sceneId: "other" });
			getIsLoading.mockReturnValue(true);
		} finally {
			pending.open();
			await running;
		}
		expect(editor.scenes.getActiveScene().tracks.main.elements[0]?.duration).toBe(T(2));
		expect(backend.state.results[0]).toMatchObject({ applied: false, sceneId: "other", error: expect.stringContaining("another scene") });
	});

	test("snapshots of different roots have distinct references in the same millisecond", async () => {
		const editor = setup();
		addOtherRoot(editor);
		setSystemTime(new Date());
		try {
			const a = agentSnapshot();
			await editor.scenes.switchToScene({ sceneId: "other" });
			const b = agentSnapshot();
			expect(a?.sceneId).toBe("main");
			expect(b?.sceneId).toBe("other");
			expect(a?.syncedAt).not.toBe(b?.syncedAt);
			// No mode yet: the agent is told so, not left to guess.
			expect(a?.projectMode).toBeNull();
			const project = editor.project.getActive();
			editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, mode: "editing" } } });
			expect(agentSnapshot()?.projectMode).toBe("editing");
		} finally {
			setSystemTime();
		}
	});

	test("an unknown or malformed basedOn refuses the draft without importing", async () => {
		setup();
		const backend = fakeBackend();
		restore = backend.restore;
		await applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("a.png", "a") }], { basedOn: "2000-01-01T00:00:00.000Z" }));
		await applyDraft(draft([{ op: "set", match: { agentId: "old" }, params: { opacity: 0.5 } }], { basedOn: 42 }));
		const [unknown, malformed] = backend.state.results;
		expect(unknown).toMatchObject({ applied: false, stale: true });
		expect(malformed).toMatchObject({ applied: false, stale: true });
		expect(malformed.results[0]).toMatchObject({ match: { agentId: "old" }, stale: true });
		expect(malformed.error).toContain("syncedAt");
		expect(backend.state.saved).toEqual([]);
	});

	test("a draft whose every op is stale is not applied and not saved", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const disk = projectWrites();
		restore = () => {
			backend.restore();
			disk.restore();
		};
		editor.save.start();
		snapshotHistory.record("before-the-user-edit", editor.scenes.getScenes(), { projectId: "p", rootSceneId: "main" });
		// The user moves "old" after the agent read the snapshot.
		const scenes = editor.scenes.getScenes().map((scene) => ({
			...scene,
			tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: scene.tracks.main.elements.map((e) => ({ ...e, startTime: T(1) })) } },
		})) as TScene[];
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		await editor.save.settle();
		const writes = disk.writes.length;
		await applyDraft(draft([{ op: "set", match: { agentId: "old" }, start: 3 }], { basedOn: "before-the-user-edit" }));
		expect(backend.state.results[0]).toMatchObject({ applied: false, stale: true });
		expect(backend.state.results[0].results[0]).toMatchObject({ ok: false, stale: true, fields: ["start"] });
		expect(disk.writes.length).toBe(writes);
		expect(editor.save.getIsDirty()).toBe(false);
	});

	test("a drag started while the draft's assets load is not cancelled: the draft waits for the release", async () => {
		const editor = setup();
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		restore = backend.restore;
		const run = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "late") }]));
		await new Promise((resolve) => setTimeout(resolve, 5));
		// The user starts dragging a clip.
		(editor.timeline as any).previewOverlay.set("t-main:old", { startTime: T(1) });
		slow.open();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(backend.state.results).toEqual([]);
		expect(editor.timeline.isPreviewActive()).toBe(true);
		editor.timeline.discardPreview();
		await run;
		expect(backend.state.results[0]).toMatchObject({ applied: true });
		expect(elements(editor).some((e) => e.agentId === "late")).toBe(true);
	});

	test("a clip move started while the draft's assets load is not cut off: the draft waits for the release", async () => {
		const editor = setup();
		const { beginTimelineGesture } = await import("@/timeline/gesture-state");
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		restore = backend.restore;
		const run = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "late") }]));
		await new Promise((resolve) => setTimeout(resolve, 5));
		const release = beginTimelineGesture(); // the user grabs a clip
		slow.open();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(backend.state.results).toEqual([]);
		release();
		await run;
		expect(backend.state.results[0]).toMatchObject({ applied: true });
	});

	for (const transition of ["switch", "initialize"] as const) {
		test(`a draft waiting for a preview wakes on scene ${transition}`, async () => {
			const editor = setup();
			addOtherRoot(editor);
			const destination = editor.scenes.getScenes().find(({ id }) => id === "other")!;
			const slow = gate();
			const waiting = gate();
			const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
			restore = backend.restore;
			const subscribe = editor.timeline.subscribe.bind(editor.timeline);
			const subscription = spyOn(editor.timeline, "subscribe").mockImplementation((listener) => {
				const unsubscribe = subscribe(listener);
				waiting.open();
				return unsubscribe;
			});
			const run = applyDraft(draft([
				{ op: "add", track: { name: "Logos" }, element: image("slow.png", "late") },
			]));
			try {
				// Let the draft start importing, then stage a user edit while the file is in flight.
				await Bun.sleep(5);
				editor.timeline.previewElements({
					updates: [{ trackId: "t-main", elementId: "old", updates: { startTime: T(1) } }],
				});
				slow.open();
				await Promise.race([waiting.promise, run]);
				expect(backend.state.results).toEqual([]);

				if (transition === "switch") {
					await editor.scenes.switchToScene({ sceneId: destination.id });
				} else {
					editor.scenes.initializeScenes({ scenes: editor.scenes.getScenes(), currentSceneId: destination.id });
				}
				expect(editor.timeline.isPreviewActive()).toBe(false);
				const finished = await Promise.race([run.then(() => true), Bun.sleep(200).then(() => false)]);
				expect(finished).toBe(true);
				expect(backend.state.results[0]).toMatchObject({
					applied: false, error: expect.stringContaining("another scene"),
				});
				expect(editor.scenes.getActiveScene().tracks).toBe(destination.tracks);
			} finally {
				subscription.mockRestore();
				slow.open();
				editor.timeline.discardPreview();
				await run;
			}
		});
	}

	test("another root scene opened while the draft loads: nothing applies to it", async () => {
		const editor = setup();
		const other = scene("other", { overlay: [], main: { id: "t-other", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [] });
		editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), { ...other, isMain: false }], activeSceneId: "main" });
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		restore = backend.restore;
		const run = applyDraft(draft([{ op: "add", track: { name: "Logos" }, element: image("slow.png", "late") }]));
		await new Promise((resolve) => setTimeout(resolve, 5));
		await editor.scenes.switchToScene({ sceneId: "other" });
		slow.open();
		await run;
		expect(backend.state.results[0]).toMatchObject({ applied: false });
		expect(backend.state.results[0].error).toContain("another scene");
		expect(elements(editor).some((e) => e.agentId === "late")).toBe(false);
		expect(backend.state.deleted).toEqual(backend.state.saved);
	});

	test("a changes request for an applied draft lists what the draft changed and what the user changed after it", async () => {
		const editor = setup();
		(editor.project as any).isLoading = false;
		const backend = fakeBackend();
		const store = new Map<string, string>();
		const previousStorage = (globalThis as any).localStorage;
		(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
		const answered: any[] = [];
		const inner = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url) === "/api/agent/changes-request") return new Response(JSON.stringify({ rev: "changes-1", draft: "d-applied" }));
			if (String(url) === "/api/agent/changes-result") {
				answered.push(JSON.parse(init?.body ?? "{}"));
				return new Response("{}");
			}
			return inner(url as never, init as never);
		}) as typeof fetch;
		restore = () => {
			backend.restore();
			(globalThis as any).localStorage = previousStorage;
		};
		await applyDraft({ ...draft([{ op: "set", match: { agentId: "old" }, duration: 3 }]), rev: "d-applied" });
		// The user then trims the same clip.
		const scenes = editor.scenes.getScenes().map((scene) => ({
			...scene,
			tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: scene.tracks.main.elements.map((e) => ({ ...e, trimStart: T(0.5) })) } },
		})) as TScene[];
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		await pollChanges();
		await pollChanges(); // answered once per rev
		expect(answered.length).toBe(1);
		expect(answered[0]).toMatchObject({ rev: "changes-1", projectId: "p", draft: "d-applied" });
		expect(answered[0].draftChanges.map((c: any) => [c.agentId, c.field, c.from, c.to])).toEqual([["old", "duration", 2, 3]]);
		expect(answered[0].changes.map((c: any) => [c.agentId, c.field, c.from, c.to])).toEqual([["old", "trimStart", 0, 0.5]]);
		expect(typeof answered[0].syncedAt).toBe("string");
	});

	test("a words op keeps the words with the media once the draft commits; unknown media fail the draft", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const stored: { id: string; words: unknown }[] = [];
		(storageService as any).setMediaWords = async ({ id, words }: { id: string; words: unknown }) => { stored.push({ id, words }); };
		restore = () => {
			backend.restore();
			delete (storageService as any).setMediaWords;
		};
		const words = [{ text: "hi", start: 0.2, end: 0.5 }];
		await applyDraft(draft([{ op: "words", mediaId: "m-old", words }]));
		expect(backend.state.results[0]).toMatchObject({ applied: true, results: [{ ok: true, mediaId: "m-old", words: 1 }] });
		expect(stored).toEqual([{ id: "m-old", words }]);
		expect(editor.media.getAssets().find((a) => a.id === "m-old")?.words).toEqual(words);
		await applyDraft(draft([{ op: "words", mediaId: "nope", words }]));
		expect(backend.state.results[1]).toMatchObject({ applied: false });
		expect(stored.length).toBe(1);
	});

	test("words are stored before the timeline changes, and put back when the draft does not apply", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const calls: { id: string; words: unknown }[] = [];
		(storageService as any).setMediaWords = async ({ id, words }: { id: string; words: unknown }) => { calls.push({ id, words }); };
		restore = () => {
			backend.restore();
			delete (storageService as any).setMediaWords;
		};
		const words = [{ text: "hi", start: 0.2, end: 0.5 }];
		await applyDraft(draft([{ op: "words", mediaId: "m-old", words }, { op: "set", match: { agentId: "missing" }, start: 1 }], { atomic: true }));
		expect(backend.state.results[0]).toMatchObject({ applied: false });
		expect(calls).toEqual([{ id: "m-old", words }, { id: "m-old", words: undefined }]);
		expect(editor.media.getAssets().find((a) => a.id === "m-old")?.words).toBeUndefined();
	});

	test("an audio-track op chooses the heard track once the draft commits; its words go, and later ops do not cut by them", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const stored: unknown[] = [];
		const words = [{ text: "hi", start: 0.2, end: 0.5 }];
		editor.media.setAssets({ assets: [...editor.media.getAssets(), asset("rec", { type: "video", duration: 10, words } as never)] });
		(storageService as any).setMediaAudioTrack = async ({ id, track, tracks }: Record<string, unknown>) => { stored.push({ id, track, tracks }); };
		const count = spyOn(audioTrackChoice, "countAudioTracks").mockResolvedValue(3);
		restore = () => {
			backend.restore();
			count.mockRestore();
			delete (storageService as any).setMediaAudioTrack;
		};
		await applyDraft(draft([
			{ op: "audio-track", mediaId: "rec", track: 2 },
			{ op: "add", track: { name: "Clips", type: "video" }, element: { agent_id: "c", name: "c", mediaId: "rec", start: 20, duration: 1, cut: "words" } },
		]));
		expect(backend.state.results[0]).toMatchObject({ applied: true, results: [{ ok: true, mediaId: "rec", track: 2, tracks: 3 }, { ok: false }] });
		expect(backend.state.results[0].results[1].error).toContain("needs the media's words");
		expect(stored).toEqual([{ id: "rec", track: 2, tracks: 3 }]);
		const shown = editor.media.getAssets().find((a) => a.id === "rec");
		expect(shown).toMatchObject({ audioTrack: 2, audioTracks: 3 });
		expect(shown?.words).toBeUndefined();
		// A track the file does not have, a malformed track, or media not in the project fail the draft.
		for (const op of [{ mediaId: "rec", track: 3 }, { mediaId: "rec", track: 1.5 }, { mediaId: "nope", track: 0 }]) {
			await applyDraft(draft([{ op: "audio-track", ...op }]));
		}
		expect(backend.state.results.slice(1).map((result: { applied: boolean }) => result.applied)).toEqual([false, false, false]);
		expect(JSON.stringify(backend.state.results[1])).toContain("has 3 audio tracks (track 3 asked; the first is 0)");
		expect(stored.length).toBe(1);
	});

	test("an audio-track op is put back, with the words it removed, when the draft does not apply", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const calls: unknown[] = [];
		const words = [{ text: "hi", start: 0.2, end: 0.5 }];
		editor.media.setAssets({ assets: [...editor.media.getAssets(), asset("rec", { type: "video", duration: 10, words, audioTrack: 1, audioTracks: 2 } as never)] });
		(storageService as any).setMediaAudioTrack = async ({ id, track, tracks }: Record<string, unknown>) => { calls.push(["track", id, track, tracks]); };
		(storageService as any).setMediaWords = async ({ id, words }: Record<string, unknown>) => { calls.push(["words", id, words]); };
		const count = spyOn(audioTrackChoice, "countAudioTracks").mockResolvedValue(2);
		restore = () => {
			backend.restore();
			count.mockRestore();
			delete (storageService as any).setMediaAudioTrack;
			delete (storageService as any).setMediaWords;
		};
		await applyDraft(draft([{ op: "audio-track", mediaId: "rec", track: 0 }, { op: "set", match: { agentId: "missing" }, start: 1 }], { atomic: true }));
		expect(backend.state.results[0]).toMatchObject({ applied: false });
		expect(calls).toEqual([["track", "rec", 0, 2], ["track", "rec", 1, 2], ["words", "rec", words]]);
		expect(editor.media.getAssets().find((a) => a.id === "rec")).toMatchObject({ audioTrack: 1, audioTracks: 2, words });
	});

	test("a project opened while assets load: the words of neither project are touched", async () => {
		const editor = setup();
		const slow = gate();
		const backend = fakeBackend({ slow: new Map([["slow.png", slow.promise]]) });
		const calls: unknown[] = [];
		(storageService as any).setMediaWords = async (call: unknown) => { calls.push(call); };
		restore = () => {
			backend.restore();
			delete (storageService as any).setMediaWords;
		};
		const run = applyDraft(draft([
			{ op: "add", track: { name: "Logos" }, element: image("slow.png", "late") },
			{ op: "words", mediaId: "m-old", words: [{ text: "hi", start: 0.2, end: 0.5 }] },
		]));
		await Bun.sleep(5);
		const project = editor.project.getActive();
		editor.project.closeProject();
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "q" } } });
		editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
		editor.media.setAssets({ assets: [asset("m-old")] });
		slow.open();
		await run;
		expect(backend.state.results[0]).toMatchObject({ applied: false });
		expect(calls).toEqual([]);
	});

	test("cut: words on an add with real media lookups; a later set uses the words its import brought", async () => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		const words = [{ text: "x", start: 0.5, end: 1.1 }];
		editor.media.setAssets({ assets: [...editor.media.getAssets(), asset("vid", { type: "video", duration: 10, words } as never)] });
		await applyDraft(draft([{ op: "add", track: { name: "Clips", type: "video" }, element: { agent_id: "near", name: "near", mediaId: "vid", start: 20, duration: 0.3, trimStart: 0.6, cut: "words" } }]));
		expect(backend.state.results[0]).toMatchObject({ applied: true, results: [{ ok: true }] });
		const near = elements(editor).find((e) => e.agentId === "near")!;
		expect((near.trimStart + near.duration) / TICKS_PER_SECOND).toBeGreaterThanOrEqual(1.1 - 0.02);
		await applyDraft(draft([
			{ op: "add", track: { name: "Talk", type: "video" }, element: { agent_id: "talk", name: "talk", asset: { path: "talk.mp4", type: "video", name: "talk", words }, start: 40, duration: 1, trimStart: 0.6, cut: "words" } },
			{ op: "set", match: { agentId: "talk" }, trimStart: 0.65, duration: 0.2, cut: "words" },
		]));
		expect(backend.state.results[1]).toMatchObject({ applied: true, results: [{ ok: true }, { ok: true }] });
	});

	test("words that cannot be put back are reported: the draft is not rolled back", async () => {
		setup();
		const backend = fakeBackend();
		let calls = 0;
		(storageService as any).setMediaWords = async () => {
			calls++;
			if (calls > 1) throw new Error("EIO");
		};
		restore = () => {
			backend.restore();
			delete (storageService as any).setMediaWords;
		};
		await applyDraft(draft([{ op: "words", mediaId: "m-old", words: [{ text: "hi", start: 0, end: 1 }] }, { op: "set", match: { agentId: "missing" }, start: 1 }], { atomic: true }));
		expect(backend.state.results[0]).toMatchObject({ applied: false, rolledBack: false });
		expect(backend.state.results[0].cleanup.failed).toEqual([{ id: "words:m-old", error: "EIO" }]);
	});
});


describe("media import lifecycle", () => {
	test.each([
		[30, 60, 60_000 / 1_001],
		[24, 30, 30_000 / 1_001],
		[30, 30, 30_000 / 1_001],
	])("a first paste keeps a faster source already published to the bin (%f → %f, then %f)", async (initialFps, faster, slower) => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		const { AddMediaAssetCommand, BatchCommand, InsertElementCommand } = await import("@/commands");
		const { buildElementFromMedia } = await import("@/timeline/element-utils");
		await editor.project.updateSettings({ settings: { fps: { numerator: initialFps, denominator: 1 } }, pushHistory: false });
		const current = editor.scenes.getActiveScene();
		const empty = { ...current, tracks: { ...current.tracks, main: { ...current.tracks.main, elements: [] }, overlay: [] } };
		editor.scenes.setScenes({ scenes: [empty], activeSceneId: empty.id });
		const importVideo = (fps: number) => editor.media.addMediaAsset({
			projectId: "p",
			asset: { name: `${fps}.mp4`, type: "video", file: new File(["footage"], `${fps}.mp4`), fps, width: 640, height: 360 },
		});
		expect(await importVideo(faster)).not.toBeNull();
		const source = await importVideo(slower);
		if (!source) throw new Error("Expected a saved import");
		editor.command.execute({ command: new BatchCommand([
			new AddMediaAssetCommand({ projectId: "p", assetId: source.id }),
			new InsertElementCommand({
				element: buildElementFromMedia({ mediaId: source.id, mediaType: "video", name: source.name, startTime: T(0), duration: T(1) }),
				placement: { mode: "explicit", trackId: empty.tracks.main.id },
			}),
		]) });
		const expectFasterRate = () => expect(editor.project.getActive().settings.fps).toEqual({ numerator: faster, denominator: 1 });
		expectFasterRate();
		editor.command.undo();
		expectFasterRate();
		editor.command.redo();
		expectFasterRate();
		await editor.media.settleBinWrites("p");
	});

	test.each([30, 31])("first video can initialize a default or incompatible project rate (%d)", async (initialFps) => {
		const editor = setup();
		const backend = fakeBackend();
		restore = backend.restore;
		const { InsertElementCommand } = await import("@/commands");
		const { buildElementFromMedia } = await import("@/timeline/element-utils");
		await editor.project.updateSettings({ settings: { fps: { numerator: initialFps, denominator: 1 } }, pushHistory: false });
		const current = editor.scenes.getActiveScene();
		const empty = { ...current, tracks: { ...current.tracks, main: { ...current.tracks.main, elements: [] }, overlay: [] } };
		editor.scenes.setScenes({ scenes: [empty], activeSceneId: empty.id });
		const source = await editor.media.addMediaAsset({
			projectId: "p", asset: { name: "footage.mp4", type: "video", file: new File(["footage"], "footage.mp4"), fps: 30_000 / 1_001 },
		});
		if (!source) throw new Error("Expected a saved import");
		const command = new InsertElementCommand({
			element: buildElementFromMedia({ mediaId: source.id, mediaType: "video", name: source.name, startTime: T(0), duration: T(1) }),
			placement: { mode: "explicit", trackId: empty.tracks.main.id },
		});
		editor.command.execute({ command });
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30_000, denominator: 1_001 });
		editor.command.undo();
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: initialFps, denominator: 1 });
		editor.command.redo();
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30_000, denominator: 1_001 });
	});

	test("a stalled upload does not hold the next import in the same project", async () => {
		const editor = setup();
		const started = gate();
		const finish = gate();
		const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue();
		save.mockImplementationOnce(async () => {
			started.open();
			await finish.promise;
		});
		restore = () => save.mockRestore();
		const session = editor.media.startImport()!;
		const first = editor.media.importFile({ session, file: new File(["first"], "slow.png") });
		await started.promise;
		const second = editor.media.importFile({ session, file: new File(["second"], "quick.png") });
		try {
			expect(await Promise.race([second, Bun.sleep(100).then(() => null)])).toMatchObject({ name: "quick.png" });
		} finally {
			finish.open();
			await Promise.all([first, second]);
		}
	});

	test("undo and redo of a paste or library insertion include its new source", async () => {
		const editor = setup();
		const { AddMediaAssetCommand, BatchCommand, InsertElementCommand } = await import("@/commands");
		const { buildElementFromMedia } = await import("@/timeline/element-utils");
		const backend = fakeBackend();
		restore = backend.restore;
		const source = await editor.media.importFile({
			session: editor.media.startImport()!, file: new File(["new"], "pasted.png", { type: "image/png" }),
		});
		if (!source) throw new Error("Expected a saved import");
		const add = new AddMediaAssetCommand({ projectId: "p", assetId: source.id });
		const insert = new InsertElementCommand({
			element: buildElementFromMedia({ mediaId: source.id, mediaType: "video", name: source.name, startTime: T(3), duration: T(1) }),
			placement: { mode: "explicit", trackId: "t-main" },
		});
		editor.command.execute({ command: new BatchCommand([add, insert]) });
		const refersToSource = (element: TimelineElement) => "mediaId" in element && element.mediaId === source.id;
		expect(elements(editor).some(refersToSource)).toBe(true);
		editor.command.undo();
		expect(elements(editor).some(refersToSource)).toBe(false);
		expect(editor.media.getAssets().some(({ id }) => id === source.id)).toBe(false);
		await editor.media.settleBinWrites("p");
		expect(backend.state.deleted).toEqual([source.id]);
		editor.command.redo();
		expect(elements(editor).some(refersToSource)).toBe(true);
		expect(editor.media.getAssets().some(({ id }) => id === source.id)).toBe(true);
		await editor.media.settleBinWrites("p");
		expect(backend.state.saved).toEqual([source.id, source.id]);
	});

	test.each(["pending", "accepted", "accepted then removed", "removed in another tab"])("reopening during an import (%s) loads media and reconciles the response once", async (status) => {
		const editor = setup();
		const project = editor.project.getActive();
		const started = gate();
		const finish = gate();
		let onDisk: MediaAsset | undefined;
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ mediaAsset }) => {
			if (status !== "pending") onDisk = mediaAsset;
			started.open();
			await finish.promise;
			if (status === "pending") onDisk = mediaAsset;
		});
		const remove = spyOn(storageService, "deleteMediaAsset").mockImplementation(async () => { onDisk = undefined; });
		const present = spyOn(storageService, "hasStoredMediaAsset").mockImplementation(async () => !!onDisk);
		const load = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () =>
			onDisk ? [asset("m-old"), { ...onDisk, url: "/stored.mp4" }] : [asset("m-old")],
		);
		restore = () => { save.mockRestore(); remove.mockRestore(); present.mockRestore(); load.mockRestore(); };
		const importing = editor.media.importFile({ session: editor.media.startImport()!, file: new File(["movie"], "movie.mp4", { type: "video/mp4" }) });
		await started.promise;
		if (status === "removed in another tab") onDisk = undefined;
		editor.project.closeProject();
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
		const reopening = editor.media.loadProjectMedia({ projectId: "p" });
		try {
			expect(await Promise.race([reopening.then(() => true), Bun.sleep(100).then(() => false)])).toBe(true);
			const opened = editor.media.getAssets();
			expect(opened.map(({ name }) => name)).toEqual(status === "pending" || status === "removed in another tab" ? ["m-old"] : ["m-old", "movie.mp4"]);
			if (status === "accepted then removed") editor.media.removeMediaAsset({ projectId: "p", id: opened[1].id });
			finish.open();
			expect(await importing).toBeNull();
			expect(editor.media.getAssets().map(({ name }) => name)).toEqual(status.includes("removed") ? ["m-old"] : ["m-old", "movie.mp4"]);
			expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30, denominator: 1 });
		} finally {
			finish.open();
			await Promise.all([reopening, importing]);
			await editor.media.settleBinWrites("p");
		}
	});

	test("a removal waiting for the timeline save keeps a late import response from republishing", async () => {
		const editor = setup();
		const project = editor.project.getActive();
		const started = gate();
		const finish = gate();
		let onDisk: MediaAsset | undefined;
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ mediaAsset }) => {
			onDisk = mediaAsset;
			started.open();
			await finish.promise;
		});
		const remove = spyOn(storageService, "deleteMediaAsset").mockImplementation(async () => { onDisk = undefined; });
		const present = spyOn(storageService, "hasStoredMediaAsset").mockImplementation(async () => !!onDisk);
		const load = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () =>
			onDisk ? [asset("m-old"), { ...onDisk, url: "/stored.mp4" }] : [asset("m-old")],
		);
		const projects = projectWrites({ wait: () => finish.promise });
		restore = () => { save.mockRestore(); remove.mockRestore(); present.mockRestore(); load.mockRestore(); projects.restore(); };
		editor.save.start();
		const importing = editor.media.importFile({ session: editor.media.startImport()!, file: new File(["movie"], "movie.mp4", { type: "video/mp4" }) });
		await started.promise;
		editor.project.closeProject();
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
		const reopening = editor.media.loadProjectMedia({ projectId: "p" });
		try {
			expect(await Promise.race([reopening.then(() => true), Bun.sleep(100).then(() => false)])).toBe(true);
			const opened = editor.media.getAssets();
			expect(opened.map(({ name }) => name)).toEqual(["m-old", "movie.mp4"]);
			editor.save.markNavigationDirty();
			editor.media.removeMediaAsset({ projectId: "p", id: opened[1].id });
			expect(remove).not.toHaveBeenCalled();
			finish.open();
			expect(await importing).toBeNull();
			expect(editor.media.getAssets().map(({ name }) => name)).toEqual(["m-old"]);
		} finally {
			finish.open();
			await Promise.all([reopening, importing]);
			await editor.media.settleBinWrites("p");
		}
	});

	test("project deletion proceeds while a media response is pending", async () => {
		const editor = setup();
		const started = gate();
		const finish = gate();
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async () => {
			started.open();
			await finish.promise;
		});
		const remove = spyOn(storageService, "deleteProject").mockResolvedValue();
		restore = () => { save.mockRestore(); remove.mockRestore(); };
		const importing = editor.media.importFile({ session: editor.media.startImport()!, file: new File(["x"], "slow.png") });
		await started.promise;
		const deleting = editor.project.deleteProjects({ ids: ["p"] });
		try {
			expect(await Promise.race([deleting.then(() => true), Bun.sleep(100).then(() => false)])).toBe(true);
			expect(remove).toHaveBeenCalledWith({ id: "p" });
		} finally {
			finish.open();
			await Promise.all([deleting, importing]);
		}
		expect(editor.project.getActiveOrNull()).toBeNull();
	});

	test("reopening loads unaffected media while a bin deletion is pending", async () => {
		const editor = setup();
		const removal = gate();
		const started = gate();
		const project = editor.project.getActive();
		const remove = spyOn(storageService, "deleteMediaAsset").mockImplementation(async () => {
			started.open();
			await removal.promise;
		});
		const load = spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([asset("m-old"), asset("m-new")]);
		restore = () => { remove.mockRestore(); load.mockRestore(); };
		editor.media.removeMediaAsset({ projectId: "p", id: "m-new" });
		await started.promise;
		editor.project.closeProject();
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
		const reopening = editor.media.loadProjectMedia({ projectId: "p" });
		try {
			expect(await Promise.race([reopening.then(() => true), Bun.sleep(100).then(() => false)])).toBe(true);
			expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["m-old"]);
		} finally {
			removal.open();
			await reopening;
		}
	});

	test("an upload published on disk survives a switch while its response is pending", async () => {
		const editor = setup();
		const before = editor.project.getActive();
		const session = editor.media.startImport()!;
		const started = gate();
		const finish = gate();
		const stored = new Map<string, MediaAsset>();
		const destinations: string[] = [];
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ projectId, mediaAsset }) => {
			destinations.push(projectId);
			stored.set(mediaAsset.id, mediaAsset);
			started.open();
			await finish.promise;
		});
		const remove = spyOn(storageService, "deleteMediaAsset").mockImplementation(async ({ id }) => {
			stored.delete(id);
		});
		const load = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () => [...stored.values()]);
		restore = () => { save.mockRestore(); remove.mockRestore(); load.mockRestore(); };

		const pending = editor.media.importFile({ session, file: new File(["first"], "fast.mp4") });
		await started.promise;
		editor.project.closeProject();
		editor.project.setActiveProject({ project: { ...before, metadata: { ...before.metadata, id: "q" } } });
		finish.open();
		expect(await pending).toBeNull();
		expect(await editor.media.importFile({ session, file: new File(["second"], "next.mp4") })).toBeNull();
		expect(destinations).toEqual(["p"]);
		expect(editor.media.getAssets()).toEqual([]);
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30, denominator: 1 });

		editor.project.closeProject();
		editor.project.setActiveProject({ project: before });
		editor.scenes.setScenes({ scenes: before.scenes, activeSceneId: "main" });
		await editor.media.loadProjectMedia({ projectId: "p" });
		expect(editor.media.getAssets().map(({ name }) => name)).toEqual(["fast.mp4"]);
		expect(remove).not.toHaveBeenCalled();
		expect(editor.project.getActive().settings.fps).toEqual({ numerator: 30, denominator: 1 });
	});

	test("rejected and discarded imports release their source and thumbnail URLs", async () => {
		const editor = setup();
		const save = spyOn(storageService, "saveMediaAsset").mockRejectedValue(new Error("write failed"));
		const remove = spyOn(storageService, "deleteMediaAsset").mockResolvedValue();
		const revoked = spyOn(URL, "revokeObjectURL");
		restore = () => { save.mockRestore(); remove.mockRestore(); revoked.mockRestore(); };
		const file = new File(["new"], "new.png");
		const attempt = () => ({
			name: file.name,
			type: "image" as const,
			file,
			url: URL.createObjectURL(file),
			thumbnailUrl: URL.createObjectURL(file),
		});
		const normal = attempt();
		expect(await editor.media.addMediaAsset({ projectId: "p", asset: normal })).toBeNull();
		const failedStage = attempt();
		await expect(editor.media.stageMediaAsset({ projectId: "p", asset: failedStage })).rejects.toThrow("write failed");
		save.mockResolvedValue();
		const staged = await editor.media.stageMediaAsset({ projectId: "p", asset: attempt() });
		remove.mockRejectedValueOnce(new Error("cleanup failed"));
		expect((await editor.media.discardStagedMediaAssets({ ids: [staged.id] })).failed).toHaveLength(1);
		for (const asset of [normal, failedStage, staged]) {
			expect(revoked).toHaveBeenCalledWith(asset.url);
			expect(revoked).toHaveBeenCalledWith(asset.thumbnailUrl);
		}
		expect(await editor.media.discardStagedMediaAssets({ ids: [staged.id] })).toEqual({ removed: [staged.id], failed: [] });
	});

	test("undo restores the removed item alongside a later import", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const projects = projectWrites();
		editor.save.start();
		const deleting = gate();
		const deletes = spyOn(storageService, "deleteMediaAsset").mockImplementation(async () => deleting.promise);
		restore = () => { deletes.mockRestore(); backend.restore(); projects.restore(); };
		const session = editor.media.startImport()!;
		editor.media.removeMediaAsset({ projectId: "p", id: "m-old" });
		expect(await editor.save.flush()).toBe(true);
		deleting.open();
		const later = await editor.media.importFile({ session, file: new File(["later"], "later.png") });
		expect(later).not.toBeNull();
		editor.command.undo();
		expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["m-old", "m-new", later!.id]);
		await editor.media.settleBinWrites("p");
		expect(backend.state.saved).toEqual([later!.id, "m-old"]);

		editor.command.redo();
		expect(await editor.save.flush()).toBe(true);
		editor.command.undo();
		await editor.media.settleBinWrites("p");
		expect(backend.state.saved).toEqual([later!.id, "m-old", "m-old"]);
	});

	test("undo of a removal whose delete is stalled restores the media once the delete answers, for a fresh tab too", async () => {
		const editor = setup();
		const project = editor.project.getActive();
		const removal = gate();
		const started = gate();
		const restored = gate();
		const stored = new Map([["m-old", asset("m-old")], ["m-new", asset("m-new")]]);
		const remove = spyOn(storageService, "deleteMediaAsset").mockImplementation(async () => {
			stored.delete("m-new");
			started.open();
			await removal.promise;
		});
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ mediaAsset }) => {
			stored.set(mediaAsset.id, { ...mediaAsset, url: "/stored.png" });
			restored.open();
		});
		const load = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async () => [...stored.values()]);
		restore = () => { remove.mockRestore(); save.mockRestore(); load.mockRestore(); };
		editor.media.removeMediaAsset({ projectId: "p", id: "m-new" });
		await started.promise;
		editor.command.undo();
		const restoredSoon = () => Promise.race([restored.promise.then(() => true), Bun.sleep(100).then(() => false)]);
		try {
			// The server keeps the file for Undo once its delete is done, so the restore goes after the reply.
			// (The cost: a tab closed before the delete answers never sends the restore; the media is gone then.)
			expect(await restoredSoon()).toBe(false);
			removal.open();
			expect(await restoredSoon()).toBe(true);
			const fresh = setup();
			fresh.media.clearAllAssets();
			fresh.project.setActiveProject({ project });
			fresh.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
			await fresh.media.loadProjectMedia({ projectId: "p" });
			expect(fresh.media.getAssets().map(({ id }) => id)).toEqual(["m-old", "m-new"]);
		} finally {
			removal.open();
			await editor.media.settleBinWrites("p");
		}
		expect(save).toHaveBeenCalledTimes(1);
	});

	test("an older delete response cannot forget a newer pending bin removal", async () => {
		const editor = setup();
		const project = editor.project.getActive();
		const firstResponse = gate();
		const secondResponse = gate();
		const remove = spyOn(storageService, "deleteMediaAsset").mockImplementation(({ id }) =>
			id === "m-old" ? firstResponse.promise : secondResponse.promise,
		);
		const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue();
		const load = spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([asset("m-old"), asset("m-new")]);
		restore = () => { remove.mockRestore(); save.mockRestore(); load.mockRestore(); };
		editor.media.removeMediaAsset({ projectId: "p", id: "m-old" });
		editor.command.undo();
		editor.media.removeMediaAsset({ projectId: "p", id: "m-new" });
		try {
			// The older delete answers (and its Undo's restore follows) while the newer removal is pending.
			firstResponse.open();
			const deadline = Date.now() + 2000;
			while (save.mock.calls.length === 0) {
				if (Date.now() > deadline) throw new Error("the restore was not sent");
				await Bun.sleep(1);
			}
			await Bun.sleep(0);
			editor.project.closeProject();
			editor.project.setActiveProject({ project });
			editor.scenes.setScenes({ scenes: project.scenes, activeSceneId: "main" });
			await editor.media.loadProjectMedia({ projectId: "p" });
			expect(editor.media.getAssets().map(({ id }) => id)).toEqual(["m-old"]);
		} finally {
			firstResponse.open();
			secondResponse.open();
			await editor.media.settleBinWrites("p");
		}
	});

	test.each([false, true])("a late upload does not duplicate or revive a loaded entry (removed: %s)", async (removed) => {
		const editor = setup();
		const file = new File(["png"], "upload.png", { type: "image/png" });
		const url = URL.createObjectURL(file);
		const started = Promise.withResolvers<MediaAsset>();
		const finish = gate();
		const save = spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ mediaAsset }) => {
			started.resolve(mediaAsset);
			await finish.promise;
		});
		const remove = spyOn(storageService, "deleteMediaAsset").mockResolvedValue();
		const load = spyOn(storageService, "loadAllMediaAssets");
		const revoke = spyOn(URL, "revokeObjectURL");
		restore = () => { save.mockRestore(); remove.mockRestore(); load.mockRestore(); revoke.mockRestore(); };
		const pending = editor.media.addMediaAsset({ projectId: "p", asset: { name: file.name, type: "image", file, url } });
		const written = await started.promise;
		const loaded = { ...written, url: "/stored.png" };
		load.mockResolvedValue([loaded]);
		await editor.media.loadProjectMedia({ projectId: "p" });
		if (removed) editor.media.removeMediaAsset({ projectId: "p", id: written.id });
		finish.open();
		expect(await pending).toBe(removed ? null : loaded);
		expect(editor.media.getAssets().filter(({ id }) => id === written.id)).toEqual(removed ? [] : [loaded]);
		expect(revoke).toHaveBeenCalledWith(url);
	});
});

describe("a draft that runs while the project is opening", () => {
	test("is refused with a result the caller can read, not dropped without one", async () => {
		const editor = setup();
		const backend = fakeBackend();
		const error = spyOn(toast, "error");
		try {
			// Between an open's read and its timeline: the project is active, its scenes are not in yet.
			editor.scenes.clearScenes();
			const caption = draft([{ op: "add", track: { name: "Captions", type: "text" }, element: { agent_id: "cap", name: "cap", text: "hey", start: 0, duration: 1 } }]);
			await applyDraft(caption, { session: { projectId: "p", session: editor.project.getSession() }, rootSceneId: "main" });
			expect(backend.state.results.at(-1)).toMatchObject({
				rev: caption.rev, projectId: "p", ok: false, applied: false,
				error: "the project was still opening when the draft ran; nothing was applied, resend",
				results: [{ op: "add", name: "cap", ok: false, skipped: true }],
			});
			expect(error).toHaveBeenCalledTimes(1);
		} finally {
			error.mockRestore();
			backend.restore();
		}
	});
});
