import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { storageService } from "@/services/storage/service";
import { getFullVersion, isFullVersionComing, startFullVersions, stopFullVersion, useFullVersions } from "./full-versions";

type Light = NonNullable<MediaAsset["light"]>;
const url = (id: string) => `https://youtu.be/${id}`;
const lightAsset = (id: string, more: Partial<Light> = {}) => ({
	id, name: `${id}.mp4`, type: "video", width: 640, height: 360, duration: 90, light: { url: url(id), larger: { width: 1920, height: 1080 }, ...more },
}) as MediaAsset;

/** An editor as far as the downloads read it. */
function editorWith(first: MediaAsset[]) {
	let assets = first;
	const listeners = new Set<() => void>(), quiet = new Set<() => void>();
	const notify = (set: Set<() => void>) => { for (const listener of [...set]) listener(); };
	const on = (set: Set<() => void>) => (listener: () => void) => { set.add(listener); return () => set.delete(listener); };
	const setAssets = (next: MediaAsset[]) => { assets = next; notify(listeners); };
	const state = { playing: false, exporting: false, phase: "idle", project: "p" };
	const editor = {
		media: {
			getAssets: () => assets, subscribe: on(listeners),
			setMediaLight: ({ id, light }: { id: string; light: Light }) => setAssets(assets.map((asset) => (asset.id === id ? { ...asset, light } : asset))),
			replaceAsset: ({ asset }: { asset: MediaAsset }) => setAssets(assets.map((each) => (each.id === asset.id ? asset : each))),
		},
		project: { getActiveOrNull: () => ({ metadata: { id: state.project } }) },
		playback: { getIsPlaying: () => state.playing, subscribeState: on(quiet) },
		renderer: { isExportRunning: () => state.exporting, subscribe: on(quiet) },
		voiceOver: { getSnapshot: () => ({ phase: state.phase }), subscribe: on(quiet) },
	} as unknown as EditorCore;
	return { editor, setAssets, now: (change: Partial<typeof state>) => { Object.assign(state, change); notify(quiet); }, listening: () => quiet.size, get: (id: string) => assets.find((asset) => asset.id === id) };
}

/** The server: each asked link waits until `answer` is called for it. */
function server() {
	const waiting = new Map<string, { answer: (body: object, status?: number) => void; say: (progress: object) => void; signal: AbortSignal }>();
	const asked: string[] = [];
	const fetchImpl = (async (_path: string, init: RequestInit) => {
		const request = JSON.parse(String(init.body)) as { kind: string; quality: string; url: string };
		expect([request.kind, request.quality]).toEqual(["video", "full"]);
		asked.push(request.url);
		return new Response(new ReadableStream({
			start(controller) {
				const send = (value: object) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(value)}\n`));
				init.signal!.addEventListener("abort", () => controller.error(init.signal!.reason));
				waiting.set(request.url, { signal: init.signal!, say: (progress) => send({ progress }), answer: (body, status = 200) => { send({ status, body }); controller.close(); } });
			},
		}));
	}) as unknown as typeof fetch;
	return { fetchImpl, asked, of: (id: string) => waiting.get(url(id))! };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const states = () => useFullVersions.getState().items.map(({ mediaId, state }) => `${mediaId} ${state}`);
const full = (id: string) => ({ id, name: `${id}.mp4`, type: "video", width: 1920, height: 1080, duration: 90 }) as MediaAsset;
let stops: (() => void)[];
let taken: string[];
let take: () => Promise<MediaAsset | null>;

beforeEach(() => {
	stops = [];
	taken = [];
	take = async () => full(taken.at(-1)!);
	const spy = spyOn(storageService, "takeFullVersion").mockImplementation(async ({ id, path, video }) => {
		taken.push(id);
		expect(path).toBe(`retrieved/${id}.mp4`);
		expect(video.width).toBe(1920);
		return take();
	});
	const warned = spyOn(console, "warn").mockImplementation(() => {});
	stops.push(() => spy.mockRestore(), () => warned.mockRestore());
});
afterEach(() => {
	for (const stop of stops.reverse()) stop();
});
const read = mock(async (_path: string, _name: string, _signal: AbortSignal) => {});
const start = (editor: EditorCore, fetchImpl: typeof fetch, duration = 90.04) => {
	read.mockReset();
	const stop = startFullVersions({ editor, projectId: "p", fetchImpl, readVideo: async (...asked) => {
		await read(...asked);
		return { width: 1920, height: 1080, duration, fps: 30, hasAudio: true };
	} });
	stops.push(stop);
	return stop;
};

test("the light videos of the project are fetched one after another and each takes its place; a stopped one is left (#2053)", async () => {
	const { editor, get } = editorWith([lightAsset("a"), lightAsset("b"), lightAsset("c", { stopped: true }), full("d")]);
	const { fetchImpl, asked, of } = server();
	start(editor, fetchImpl);
	await settle();
	expect(states()).toEqual(["a fetching", "b waiting"]);
	expect(asked).toEqual([url("a")]);
	of("a").say({ stage: "fetching", fraction: 0.4, secondsLeft: 9 });
	await settle();
	expect(useFullVersions.getState().items[0].progress).toMatchObject({ fraction: 0.4 });
	of("a").answer({ path: "retrieved/a.mp4" });
	await settle();
	expect(get("a")?.width).toBe(1920);
	expect(get("a")?.light).toBeUndefined();
	expect(states()).toEqual(["a done", "b fetching"]);
	of("b").answer({ path: "retrieved/b.mp4" });
	await settle();
	expect(states()).toEqual(["a done", "b done"]);
	expect(isFullVersionComing(useFullVersions.getState())).toBe(false);
	expect(taken).toEqual(["a", "b"]);
});

test("it waits while the preview plays, a voice is recorded or an export runs", async () => {
	const { editor, now, listening, get } = editorWith([lightAsset("a")]);
	const { fetchImpl, of } = server();
	start(editor, fetchImpl);
	now({ playing: true });
	await settle();
	of("a").answer({ path: "retrieved/a.mp4" });
	await settle();
	expect(states()).toEqual(["a placing"]);
	now({ playing: false, phase: "recording" });
	now({ phase: "idle", exporting: true });
	await settle();
	// Not even read: that would decode the larger file next to the one that plays.
	expect(read).not.toHaveBeenCalled();
	read.mockImplementation(async () => now({ playing: true }));
	now({ exporting: false });
	await settle();
	expect([read.mock.calls.length, taken]).toEqual([1, []]);
	now({ playing: false });
	await settle();
	expect([taken, get("a")?.width, listening()]).toEqual([["a"], 1920, 0]);
});

test("stopped, it stays light and the next one starts; asked for again, it is fetched", async () => {
	const { editor, get } = editorWith([lightAsset("a"), lightAsset("b")]);
	const { fetchImpl, asked, of } = server();
	start(editor, fetchImpl);
	await settle();
	stopFullVersion("a");
	await settle();
	expect(of("a").signal.aborted).toBe(true);
	expect(get("a")?.light?.stopped).toBe(true);
	expect(states()).toEqual(["b fetching"]);
	getFullVersion("a");
	await settle();
	expect(get("a")?.light).toEqual({ url: url("a"), larger: { width: 1920, height: 1080 } });
	expect(states()).toEqual(["b fetching", "a waiting"]);
	of("b").answer({ path: "retrieved/b.mp4" });
	await settle();
	expect(asked).toEqual([url("a"), url("b"), url("a")]);
});

test("a failed one says why, holds up nothing, and can be tried again", async () => {
	const { editor } = editorWith([lightAsset("a"), lightAsset("b")]);
	const { fetchImpl, of } = server();
	start(editor, fetchImpl);
	await settle();
	of("a").answer({ error: "yt-dlp failed: Private video" }, 502);
	await settle();
	expect(states()).toEqual(["a failed", "b fetching"]);
	expect(useFullVersions.getState().items[0].error).toContain("Private video");
	getFullVersion("a");
	of("b").answer({ error: "x" }, 502);
	await settle();
	expect(states()).toEqual(["a fetching", "b failed"]);
});

test("another video under the same link is refused: its clips would show other moments", async () => {
	const { editor, get } = editorWith([lightAsset("a")]);
	const { fetchImpl, of } = server();
	start(editor, fetchImpl, 300);
	await settle();
	of("a").answer({ path: "retrieved/a.mp4" });
	await settle();
	expect(states()).toEqual(["a failed"]);
	expect(taken).toEqual([]);
	expect(get("a")?.width).toBe(640);
});

test("one removed from the project ends its download; one that comes back or is dropped joins the list", async () => {
	const a = lightAsset("a");
	const { editor, setAssets } = editorWith([a]);
	const { fetchImpl, asked, of } = server();
	start(editor, fetchImpl);
	await settle();
	setAssets([]);
	await settle();
	expect([of("a").signal.aborted, states()]).toEqual([true, []]);
	setAssets([a, lightAsset("b")]);
	await settle();
	expect(states()).toEqual(["a fetching", "b waiting"]);
	expect(asked).toEqual([url("a"), url("a")]);
});

test("another tab was first: the media as they are stored now", async () => {
	const { editor, get } = editorWith([lightAsset("a")]);
	const { fetchImpl, of } = server();
	const reload = spyOn(storageService, "reloadMediaAsset").mockImplementation(async () => full("a"));
	stops.push(() => reload.mockRestore());
	take = async () => null;
	start(editor, fetchImpl);
	await settle();
	of("a").answer({ path: "retrieved/a.mp4" });
	await settle();
	expect(get("a")?.width).toBe(1920);
	expect(states()).toEqual(["a done"]);
});

test("closing the project ends the download and empties the window", async () => {
	const { editor, now } = editorWith([lightAsset("a")]);
	const { fetchImpl, of } = server();
	const stop = start(editor, fetchImpl);
	await settle();
	stop();
	now({ project: "other" });
	await settle();
	expect([of("a").signal.aborted, states()]).toEqual([true, []]);
	getFullVersion("a");
	expect(states()).toEqual([]);
});
