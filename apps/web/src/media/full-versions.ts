// The full quality of the online videos that are edited as a light version (media/light-version.ts): fetched
// one after another in the background while the person works, then put in the light one's place under the same
// media id, so every clip, effect and Undo step goes on as it was (#2053). What is wanted is read from the
// project's media: a video dropped just now, one a closed project left light, and one an Undo brought back.
import { create } from "zustand";
import type { EditorCore } from "@/core";
import type { FetchProgress } from "@/media/convert-progress";
import type { MediaAsset } from "@/media/types";
import { retrieve, retrievedFileUrl } from "@/retrieval/client";
import type { WholeVideo } from "@/retrieval/whole-video";
import { storageService } from "@/services/storage/service";
import { openSavedMedia, RemoteMediaFile } from "./media-file";
import { readVideoFile } from "./mediabunny";

export type FullVersion = {
	mediaId: string;
	name: string;
	thumbnailUrl?: string;
	/** `placing`: it is here, and takes the light one's place once nothing plays, records or exports. */
	state: "waiting" | "fetching" | "placing" | "done" | "failed";
	progress: FetchProgress | null;
	error?: string;
};

/** The full versions being fetched for the open project, in their order, as the window shows them. */
export const useFullVersions = create<{ items: FullVersion[]; minimized: boolean }>(() => ({ items: [], minimized: false }));

/** How long one that is done stays in the window. */
const DONE_MS = 4000;
/** The full version is of the same video: its length is the light one's, but for the last frames. */
const LENGTH_TOLERANCE = 1;

const change = (mediaId: string, next: Partial<FullVersion>) => useFullVersions.setState(({ items }) => ({
	items: items.map((item) => (item.mediaId === mediaId ? { ...item, ...next } : item)),
}));
const drop = (mediaId: string) => useFullVersions.setState(({ items }) => ({ items: items.filter((item) => item.mediaId !== mediaId) }));

/** Resolves once nothing plays, records or exports: the file under a running reader is not changed. */
function whenQuiet(editor: EditorCore, signal: AbortSignal): Promise<void> {
	const quiet = () => !editor.playback.getIsPlaying() && !editor.renderer.isExportRunning() &&
		!["count-in", "starting", "recording", "saving"].includes(editor.voiceOver.getSnapshot().phase);
	return new Promise((resolve, reject) => {
		const stops: (() => void)[] = [];
		const end = (finish: () => void) => {
			for (const stop of stops.splice(0)) stop();
			finish();
		};
		const check = () => {
			if (signal.aborted) end(() => reject(signal.reason));
			else if (quiet()) end(resolve);
		};
		if (signal.aborted || quiet()) return check();
		stops.push(editor.playback.subscribeState(check), editor.renderer.subscribe(check), editor.voiceOver.subscribe(check));
		signal.addEventListener("abort", check, { once: true });
	});
}

/** What the editor needs to know of the fetched file, read here as an import reads it. */
async function readFetchedVideo(path: string, name: string, signal: AbortSignal) {
	const url = retrievedFileUrl(path);
	const opened = await openSavedMedia({ url, name, range: true, signal });
	const size = opened.body?.size ?? Number(opened.headers.get("Content-Range")?.split("/")[1]);
	const { width, height, duration, fps, hasAudio } = await readVideoFile({ file: new RemoteMediaFile({ name, type: "video/mp4", size, lastModified: 0, url }), signal });
	return { width, height, duration, fps, hasAudio };
}

type Fetching = { editor: EditorCore; projectId: string; fetchImpl?: typeof fetch; readVideo?: typeof readFetchedVideo };

/** Fetches the full version of `asset` and puts it in its place. */
async function fetchFullVersion({ editor, projectId, asset, signal, fetchImpl, readVideo = readFetchedVideo }: Fetching & { asset: MediaAsset; signal: AbortSignal }): Promise<void> {
	const { id, light } = asset;
	if (!light) return;
	const { path } = await retrieve<WholeVideo>({ kind: "video", quality: "full", url: light.url }, {
		signal, fetchImpl, onProgress: (progress) => change(id, { progress }),
	});
	change(id, { state: "placing", progress: null });
	// Read once it is quiet too: a second, larger decoder would take from the preview that plays.
	await whenQuiet(editor, signal);
	const video = await readVideo(path, asset.name, signal);
	if (asset.duration !== undefined && Math.abs(video.duration - asset.duration) > LENGTH_TOLERANCE) {
		throw new Error("The full version is not as long as the light one: the video changed on its page");
	}
	await whenQuiet(editor, signal);
	const taken = await storageService.takeFullVersion({ projectId, id, url: light.url, path, video });
	if (signal.aborted) return;
	// Gone, or another tab was first: the media as they are stored now.
	const current = taken ?? await storageService.reloadMediaAsset({ projectId, id });
	if (!current || signal.aborted) return;
	// Said first: the media no longer waiting for it would otherwise end this as a stopped download.
	change(id, { state: "done", progress: null });
	editor.media.replaceAsset({ projectId, asset: current });
}

/** Whether **Get full quality** has something to do: a light video whose download was stopped, or failed. */
export const useCanGetFullVersion = (asset: Pick<MediaAsset, "id" | "light"> | null | undefined): boolean => {
	const failed = useFullVersions(({ items }) => items.some(({ mediaId, state }) => mediaId === asset?.id && state === "failed"));
	return !!asset?.light && (!!asset.light.stopped || failed);
};

/** Whether a full version is still on its way. */
export const isFullVersionComing = ({ items }: { items: FullVersion[] }) => items.some(({ state }) => state === "waiting" || state === "fetching" || state === "placing");

let running: { start: (mediaId: string) => void; stop: (mediaId: string) => void } | null = null;

/** Stops a download; its video stays light until **Get full quality** is chosen (after a reload too). */
export const stopFullVersion = (mediaId: string) => running?.stop(mediaId);
/** Fetches the full version again, after it was stopped or failed. */
export const getFullVersion = (mediaId: string) => running?.start(mediaId);

/** Fetches the full versions the open project's light videos are waiting for. Returns the stop. */
export function startFullVersions({ editor, projectId, ...how }: Fetching): () => void {
	const ended = new AbortController();
	let current: { mediaId: string; controller: AbortController } | null = null;
	const timers = new Set<ReturnType<typeof setTimeout>>();
	const isOpen = () => !ended.signal.aborted && editor.project.getActiveOrNull()?.metadata.id === projectId;

	const setStopped = (mediaId: string, stopped: boolean) => {
		const light = editor.media.getAssets().find(({ id }) => id === mediaId)?.light;
		if (!light) return;
		const { stopped: _was, ...wanted } = light;
		editor.media.setMediaLight({ projectId, id: mediaId, light: { ...wanted, ...(stopped && { stopped: true as const }) } });
	};

	/** The list follows the project's media, and the next of it starts when none is being fetched. */
	const sync = () => {
		if (!isOpen()) return;
		const wanted = new Map(editor.media.getAssets().filter(({ light }) => light && !light.stopped).map((asset) => [asset.id, asset]));
		const { items } = useFullVersions.getState();
		const kept = items.filter(({ mediaId, state }) => state === "done" || wanted.has(mediaId));
		const added = [...wanted.values()].filter(({ id }) => !kept.some(({ mediaId }) => mediaId === id));
		if (added.length || kept.length !== items.length) {
			useFullVersions.setState({ items: [...kept, ...added.map(({ id, name, thumbnailUrl }): FullVersion => ({
				mediaId: id, name: name.replace(/\.mp4$/i, ""), ...(thumbnailUrl && { thumbnailUrl }), state: "waiting", progress: null,
			}))] });
		}
		if (current && !kept.some(({ mediaId }) => mediaId === current?.mediaId)) current.controller.abort();
		if (current) return;
		const next = useFullVersions.getState().items.find(({ state }) => state === "waiting");
		const asset = next && wanted.get(next.mediaId);
		if (!asset) return;
		const controller = new AbortController();
		const signal = AbortSignal.any([ended.signal, controller.signal]);
		current = { mediaId: asset.id, controller };
		change(asset.id, { state: "fetching", progress: null, error: undefined });
		void fetchFullVersion({ editor, projectId, asset, signal, ...how }).then(() => {
			if (signal.aborted) return;
			change(asset.id, { state: "done", progress: null });
			const timer = setTimeout(() => {
				timers.delete(timer);
				drop(asset.id);
			}, DONE_MS);
			timers.add(timer);
		}, (error: unknown) => {
			if (signal.aborted) return;
			console.warn("The full version could not be fetched:", error);
			change(asset.id, { state: "failed", progress: null, error: error instanceof Error ? error.message : String(error) });
		}).finally(() => {
			current = null;
			sync();
		});
	};

	const controls = {
		stop: (mediaId: string) => {
			setStopped(mediaId, true);
			sync();
		},
		start: (mediaId: string) => {
			change(mediaId, { state: "waiting", error: undefined });
			setStopped(mediaId, false);
			sync();
		},
	};
	running = controls;
	const unsubscribe = editor.media.subscribe(sync);
	sync();
	return () => {
		ended.abort();
		unsubscribe();
		for (const timer of timers) clearTimeout(timer);
		if (running === controls) running = null;
		useFullVersions.setState({ items: [] });
	};
}
