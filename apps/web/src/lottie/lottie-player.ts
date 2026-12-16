/**
 * Draws Lottie frames with dotLottie's player (ThorVG in WebAssembly), loaded with the first Lottie a
 * project imports or draws (lottie-tools.ts). The player draws the frame asked for, at once, so preview
 * and export show the same frame for the same time. Expressions in a file run inside the WebAssembly
 * module, not as page scripts.
 */
import { DotLottie } from "@lottiefiles/dotlottie-web";
import type { MediaFile } from "@/media/media-file";
import { wholeMediaFile } from "@/media/media-file";
import {
	LOTTIE_MAX_BYTES,
	LOTTIE_TOO_LARGE,
	LOTTIE_UNREADABLE,
	isDotLottieFile,
	lottieFrameAt,
	readLottieHeader,
} from "./lottie-file";

/** Served by the editor itself (app/api/lottie/player.wasm), so no animation needs the internet. */
export const LOTTIE_WASM_PATH = "/api/lottie/player.wasm";

let wasmUrlSet = false;
function useEditorWasm(): void {
	if (wasmUrlSet) return;
	DotLottie.setWasmUrl(new URL(LOTTIE_WASM_PATH, globalThis.location?.href ?? "http://localhost/").href);
	wasmUrlSet = true;
}

interface LottiePlayer {
	player: DotLottie;
	canvas: OffscreenCanvas;
	width: number;
	height: number;
	frames: number;
	/** Seconds. */
	duration: number;
}

/** A file's contents as the player takes them: text for Lottie JSON (checked first), bytes for dotLottie. */
async function lottieData(file: File): Promise<string | ArrayBuffer> {
	if (file.size > LOTTIE_MAX_BYTES) throw new Error(LOTTIE_TOO_LARGE);
	if (isDotLottieFile(file)) return file.arrayBuffer();
	const text = await file.text();
	readLottieHeader(text);
	return text;
}

async function openPlayer(data: string | ArrayBuffer, signal?: AbortSignal): Promise<LottiePlayer> {
	signal?.throwIfAborted();
	useEditorWasm();
	const canvas = new OffscreenCanvas(1, 1);
	const player = new DotLottie({
		canvas,
		data,
		autoplay: false,
		loop: false,
		volume: 0,
		useFrameInterpolation: true,
		renderConfig: { autoResize: false, devicePixelRatio: 1, freezeOnOffscreen: false },
	});
	try {
		await new Promise<void>((resolve, reject) => {
			const stop = () => reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
			player.addEventListener("load", () => resolve());
			player.addEventListener("loadError", () => reject(new Error(LOTTIE_UNREADABLE)));
			signal?.addEventListener("abort", stop, { once: true });
			if (player.isLoaded) resolve();
		});
		const { width, height } = player.animationSize();
		const frames = player.totalFrames;
		const duration = player.duration;
		if (!(width > 0) || !(height > 0) || !(frames > 0) || !(duration > 0)) throw new Error(LOTTIE_UNREADABLE);
		return { player, canvas, width, height, frames, duration };
	} catch (error) {
		player.destroy();
		throw error;
	}
}

/** Draws the player's frame at this size and copies it out, as the player's own canvas is drawn on again. */
function drawFrame(entry: LottiePlayer, frame: number, width: number, height: number): OffscreenCanvas {
	if (entry.canvas.width !== width || entry.canvas.height !== height) {
		entry.canvas.width = width;
		entry.canvas.height = height;
		entry.player.resize();
	}
	entry.player.setFrame(frame);
	const copy = new OffscreenCanvas(width, height);
	const context = copy.getContext("2d");
	if (!context) throw new Error("Could not create a canvas for the Lottie frame");
	context.drawImage(entry.canvas, 0, 0);
	return copy;
}

export interface LottieProbe {
	width: number;
	height: number;
	/** Seconds. */
	duration: number;
	fps: number;
	/** A frame from the middle (the first is often empty), as a small transparent picture. */
	thumbnailUrl: string;
}

const THUMBNAIL_SIZE = 320;

/** What an import keeps of a Lottie file: its size, length and a thumbnail. Throws with the reason it cannot be used. */
export async function probeLottie(file: File, signal?: AbortSignal): Promise<LottieProbe> {
	const entry = await openPlayer(await lottieData(file), signal);
	try {
		signal?.throwIfAborted();
		const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(entry.width, entry.height));
		const picture = drawFrame(
			entry,
			lottieFrameAt({ seconds: entry.duration / 2, frames: entry.frames, duration: entry.duration }),
			Math.max(1, Math.round(entry.width * scale)),
			Math.max(1, Math.round(entry.height * scale)),
		);
		const blob = await picture.convertToBlob({ type: "image/png" });
		const thumbnailUrl = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = () => reject(reader.error ?? new Error(LOTTIE_UNREADABLE));
			reader.readAsDataURL(blob);
		});
		return { width: entry.width, height: entry.height, duration: entry.duration, fps: entry.frames / entry.duration, thumbnailUrl };
	} finally {
		entry.player.destroy();
	}
}

interface CachedPlayer {
	file: MediaFile;
	promise: Promise<LottiePlayer>;
	player?: LottiePlayer;
}

const players = new Map<string, CachedPlayer>();
// Recent frames: a paused preview draws the same frame again on every change elsewhere on the canvas.
// Kept to a count and to a total size: a clip scaled up draws frames of up to 4096 × 4096 pixels.
const frames = new Map<string, { player: LottiePlayer; canvas: OffscreenCanvas }>();
const FRAME_LIMIT = 12;
const FRAME_PIXEL_BUDGET = 16 * 1024 * 1024;
let framePixels = 0;

const pixelsOf = (canvas: OffscreenCanvas) => canvas.width * canvas.height;

function forgetFrame(key: string): void {
	const frame = frames.get(key);
	if (!frame) return;
	framePixels -= pixelsOf(frame.canvas);
	frames.delete(key);
}

/** Keeps a frame as the newest, then lets the oldest go while over the count or the size (the newest always stays). */
function keepFrame(key: string, frame: { player: LottiePlayer; canvas: OffscreenCanvas }): void {
	forgetFrame(key);
	frames.set(key, frame);
	framePixels += pixelsOf(frame.canvas);
	while (frames.size > 1 && (frames.size > FRAME_LIMIT || framePixels > FRAME_PIXEL_BUDGET)) {
		forgetFrame(frames.keys().next().value as string);
	}
}

function retire(entry: CachedPlayer): void {
	if (entry.player) {
		for (const [key, frame] of frames) if (frame.player === entry.player) forgetFrame(key);
		entry.player.player.destroy();
	} else void entry.promise.then((player) => player.player.destroy(), () => {});
}

function loadPlayer(id: string, file: MediaFile): Promise<LottiePlayer> {
	const cached = players.get(id);
	if (cached?.file === file) return cached.promise;
	// Another file under the same id (removed and brought back by Undo, or relinked): the old player goes.
	if (cached) retire(cached);
	const promise = (async () => openPlayer(await lottieData(await wholeMediaFile(file))))();
	const entry: CachedPlayer = { file, promise };
	players.set(id, entry);
	void promise.then(
		(player) => { entry.player = player; },
		() => { if (players.get(id) === entry) players.delete(id); },
	);
	return promise;
}

/** The frame of a Lottie clip `seconds` in, `width` × `height` pixels, on a canvas of its own. */
export async function renderLottieFrame({ id, file, width, height, seconds, signal, retried = false }: {
	id: string;
	file: MediaFile;
	width: number;
	height: number;
	seconds: number;
	signal?: AbortSignal;
	/** Set on the one retry after the player was let go while it loaded. */
	retried?: boolean;
}): Promise<OffscreenCanvas> {
	signal?.throwIfAborted();
	const entry = await loadPlayer(id, file);
	signal?.throwIfAborted();
	// The project closed, or another file took this id, while the player loaded: that player was let go,
	// so the frame is drawn by a new one, once.
	if (players.get(id)?.player !== entry) {
		if (retried) throw new Error("The Lottie animation changed while it was drawn. Try again.");
		return renderLottieFrame({ id, file, width, height, seconds, signal, retried: true });
	}
	const frame = lottieFrameAt({ seconds, frames: entry.frames, duration: entry.duration });
	const key = `${id}:${width}x${height}:${frame.toFixed(3)}`;
	const drawn = frames.get(key);
	if (drawn?.player === entry) {
		keepFrame(key, drawn);
		return drawn.canvas;
	}
	const canvas = drawFrame(entry, frame, width, height);
	keepFrame(key, { player: entry, canvas });
	return canvas;
}

/** For a project that closes: its players and their frames. */
export function releaseLotties(): void {
	frames.clear();
	framePixels = 0;
	for (const entry of players.values()) retire(entry);
	players.clear();
}
