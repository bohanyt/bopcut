// The frames that meet at a cut while it is fine-tuned: which ones to show (pure), and a reader that decodes
// them one round at a time. Moves that come during a round are skipped but for the last, so a slow recording
// shows fewer frames and never holds up the drag. It has its own decoders, closed with the panel.
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { getSourceTimeAtClipTime } from "@/retime";
import { proxyTime } from "@/services/proxies/mapping";
import { useProxyStore } from "@/services/proxies/client";
import { acquireKeyFrames } from "@/services/video-cache/key-frames";
import { VideoCache } from "@/services/video-cache/service";
import { calculateTotalDuration, type TimelineElement } from "@/timeline";
import { loadCanvasThumbnailRenderer, type LoadThumbnailRenderer, type ThumbnailFrameRenderer } from "@/timeline/compound-thumbnails";
import type { FineTrimView } from "@/timeline/fine-trim-store";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

/** The pictures of the panel beside a cut. */
export type FineTrimCell = "before" | "first" | "last" | "after";

export interface Shot<TCell extends string = FineTrimCell> {
	/** Which picture it is. */
	cell: TCell;
	element: TimelineElement;
	/** The moment in the clip's own media (ticks). */
	time: number;
	/** Stays the same for the whole edit (the clip of a slide): read once. */
	fixed: boolean;
}

/** The moment of its media a clip shows `clipTime` after its start, as the renderer reads it. */
export const sourceTimeAt = (element: TimelineElement, clipTime: number): number =>
	element.trimStart + getSourceTimeAtClipTime({ clipTime, trimStart: element.trimStart, retime: "retime" in element ? element.retime : undefined });

/** The same on its first or its last frame. */
const sourceTime = (element: TimelineElement, edge: "first" | "last", frameTicks: number): number =>
	sourceTimeAt(element, edge === "first" ? 0 : Math.max(0, element.duration - frameTicks));

/**
 * The frames that tell whether the cut is right. Roll: the last before the cut and the first after it. Slip:
 * the clip's first and last. Slide: both its cuts, each with the neighbour's frame beside the clip's.
 */
export function shotsOf({ trim, result }: Pick<FineTrimView, "trim" | "result">, frameTicks: number): Shot[] {
	const find = (ref: { trackId: string; elementId: string } | undefined) => ref &&
		([...result.tracks.overlay, result.tracks.main, ...result.tracks.audio].find(({ id }) => id === ref.trackId)?.elements.find(({ id }) => id === ref.elementId) as TimelineElement | undefined);
	const shot = (cell: FineTrimCell, element: TimelineElement | undefined, edge: "first" | "last", fixed = false): Shot[] =>
		element ? [{ cell, element, time: sourceTime(element, edge, frameTicks), fixed }] : [];
	const clip = find(trim.ref);
	if (trim.kind === "roll") return [...shot("before", find(trim.before), "last"), ...shot("after", clip, "first")];
	if (trim.kind === "slip") return [...shot("first", clip, "first"), ...shot("last", clip, "last")];
	return [...shot("before", find(trim.before), "last"), ...shot("first", clip, "first", true), ...shot("last", clip, "last", true), ...shot("after", find(trim.after), "first")];
}

/** Whether a clip has a picture to show beside the cut (sound, text and effects do not). */
export const hasPicture = (element: TimelineElement) => element.type === "video" || element.type === "image" || element.type === "compound";

export interface Picture {
	source: CanvasImageSource;
	width: number;
	height: number;
	/** Gives it back once it is drawn. */
	close?: () => void;
}

/** Draws a picture whole, as recorded: a still of another shape keeps its own. Null clears the canvas. */
export function drawPicture(canvas: HTMLCanvasElement, picture: Picture | null): void {
	const context = canvas.getContext("2d");
	if (!context) return;
	context.clearRect(0, 0, canvas.width, canvas.height);
	if (!picture) return;
	const scale = Math.min(canvas.width / picture.width, canvas.height / picture.height);
	const [width, height] = [picture.width * scale, picture.height * scale];
	context.drawImage(picture.source, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}

type ReadShot<TCell extends string> = (shot: Shot<TCell>, height: number, signal: AbortSignal) => Promise<Picture | null>;

/** Reads the shots asked for last, a round at a time, and hands each picture over while it is valid. */
export class FineTrimFrames<TCell extends string = FineTrimCell> {
	private wanted: readonly Shot<TCell>[] | null = null;
	private running = false;
	private readonly shown = new Map<TCell, string>();
	private readonly stop = new AbortController();
	private resting = false;

	constructor(private readonly options: {
		read: ReadShot<TCell>;
		/** Called in turn with each picture, or null for a frame that cannot be read. */
		onPicture: (shot: Shot<TCell>, picture: Picture | null) => void;
		/** A round's pictures are handed over: their canvases may be used again. */
		onRound?: () => void;
		/** Nothing is read for a while (see `rest`). */
		onRest?: () => void;
		onDispose?: () => void;
		height: number;
	}) {}

	/** Whether pictures are being read. */
	get busy(): boolean {
		return this.running;
	}

	request(shots: readonly Shot<TCell>[]): void {
		this.wanted = shots;
		this.resting = false;
		if (!this.running) void this.run();
	}

	/** Drops what is asked for and closes the decoders, until something is asked for again. */
	rest(): void {
		this.wanted = null;
		if (this.running) this.resting = true;
		else this.options.onRest?.();
	}

	dispose(): void {
		this.wanted = null;
		this.stop.abort();
		this.options.onDispose?.();
	}

	private async run(): Promise<void> {
		this.running = true;
		while (this.wanted && !this.stop.signal.aborted) {
			const shots = this.wanted;
			this.wanted = null;
			await Promise.all(shots.map(async (shot) => {
				const key = `${shot.element.id}@${shot.time}`;
				if (shot.fixed && this.shown.get(shot.cell) === key) return;
				const picture = await this.options.read(shot, this.options.height, this.stop.signal).catch(() => null);
				if (!this.stop.signal.aborted) {
					this.shown.set(shot.cell, key);
					this.options.onPicture(shot, picture);
				}
				picture?.close?.();
			}));
			if (!this.stop.signal.aborted) this.options.onRound?.();
		}
		this.running = false;
		if (this.resting && !this.stop.signal.aborted) {
			this.resting = false;
			this.options.onRest?.();
		}
	}
}

function loadImage(url: string): Promise<Picture> {
	const image = new Image();
	image.src = url;
	return image.decode().then(() => ({ source: image, width: image.naturalWidth, height: image.naturalHeight }));
}

/** A reader of the editor's own media: recordings (their scrub proxies when ready), pictures and compound clips. */
export function openFineTrimFrames<TCell extends string = FineTrimCell>({ editor, height, software, onPicture, loadRenderer = loadCanvasThumbnailRenderer }: {
	editor: EditorCore;
	/** Reads small previews without the device's hardware decoders. */
	software?: boolean;
	/** The pictures' height in screen pixels: frames are drawn no larger than they show. */
	height: number;
	onPicture: (shot: Shot<TCell>, picture: Picture | null) => void;
	loadRenderer?: LoadThumbnailRenderer;
}): FineTrimFrames<TCell> {
	const cache = new VideoCache();
	/** The small previews, by their address. */
	const previews = new Map<string, ReturnType<typeof acquireKeyFrames>>();
	const images = new Map<string, Promise<Picture>>();
	const compounds = new Map<string, Promise<ThumbnailFrameRenderer | null>>();
	// Compound clips share the compositor: one is drawn at a time.
	let compositor: Promise<unknown> = Promise.resolve();
	const assetOf = (id: string): MediaAsset | undefined => editor.media.getAssets().find((asset) => asset.id === id);

	const read: ReadShot<TCell> = async ({ element, time }, wanted, signal) => {
		if (element.type === "video") {
			const file = assetOf(element.mediaId)?.file;
			if (!file) return null;
			const seconds = time / TICKS_PER_SECOND;
			const proxy = useProxyStore.getState().ready.get(element.mediaId);
			const mapped = proxy?.file === file ? proxyTime(proxy.info, seconds) : undefined;
			if (proxy && mapped !== undefined) {
				const url = new URL(`/api/proxies?key=${proxy.info.key}`, location.origin).href;
				if (!previews.has(url)) previews.set(url, acquireKeyFrames(url, { software }));
				const small = await previews.get(url)!.frames.frameAt(mapped);
				if (small) return { source: small, width: small.displayWidth, height: small.displayHeight, close: () => small.close() };
				signal.throwIfAborted();
				const other = await cache.getProxyFrameAt(url, mapped, Infinity, signal);
				if (other) return { source: other.canvas, width: other.canvas.width, height: other.canvas.height };
			}
			const frame = await cache.getFrameAt({ file, time: seconds, getScale: (source) => wanted / source.height, signal });
			return frame && { source: frame.canvas, width: frame.canvas.width, height: frame.canvas.height };
		}
		if (element.type === "image") {
			const asset = assetOf(element.mediaId);
			const url = asset?.thumbnailUrl ?? asset?.url;
			if (!url) return null;
			if (!images.has(url)) images.set(url, loadImage(url));
			return images.get(url)!;
		}
		if (element.type !== "compound") return null;
		const drawn = compositor.then(async () => {
			// Playback and exports have the compositor: the frame is left out, as in the clips' thumbnail strips.
			if (signal.aborted || editor.playback.getIsPlaying() || editor.renderer.isExportRunning()) return null;
			const scenes = editor.scenes.getScenes();
			const nested = scenes.find(({ id }) => id === element.sceneId);
			if (!nested) return null;
			const key = `${nested.id} ${element.angle ?? ""}`;
			if (!compounds.has(key)) {
				const duration = mediaTime({ ticks: Math.round(Math.max(calculateTotalDuration({ tracks: nested.tracks }), element.sourceDuration ?? 0, time + 1)) });
				compounds.set(key, loadRenderer({ editor, nested, element, scenes, duration }));
			}
			const renderer = await compounds.get(key)!;
			return renderer ? loadImage(await renderer.renderAt(mediaTime({ ticks: Math.round(time) }))) : null;
		});
		compositor = drawn.catch(() => null);
		return drawn;
	};

	return new FineTrimFrames({
		read,
		onPicture,
		height,
		onRound: () => cache.finishFrame(),
		onRest: () => {
			cache.clear({ keepSoftwareFiles: true });
			for (const { frames } of previews.values()) frames.rest();
		},
		onDispose: () => {
			cache.clear();
			for (const { release } of previews.values()) release();
			for (const renderer of compounds.values()) void renderer.then((open) => open?.dispose?.(), () => undefined);
		},
	});
}
