// GIF export. The frames are drawn as for a video, into a small, sharp MP4 without sound at the GIF's size and
// frame rate; the editor's server then makes the GIF from it with FFmpeg in two passes: a palette of the clip's
// colours (palettegen), then the frames mapped to it with dithering (paletteuse). See gif-export-server.ts.
import { EXPORT_SIZE_MIN, exportOutputSize, type VideoExportFormat } from "./index";

/** Widths offered for a GIF (at most the canvas's own). */
export const GIF_WIDTHS = [320, 480, 640, 800] as const;
/** Frame rates offered for a GIF. */
export const GIF_FRAME_RATES = [10, 15, 24] as const;
/**
 * - `smaller`: one palette for the whole clip, ordered dithering, and only the part of each frame that changed
 *   is stored. Smallest files; fine for screen recordings and clips where little changes.
 * - `better`: a palette per frame and error-diffusion dithering, so clips whose shots look very different do
 *   not band. Bigger files.
 */
export const GIF_COLOR_MODES = ["smaller", "better"] as const;
export type GifColors = (typeof GIF_COLOR_MODES)[number];

export interface GifOptions {
	/** The GIF's width in pixels, at most the canvas's; the height follows the canvas. */
	width: number;
	/** Frames per second. */
	fps: number;
	/** Plays again and again (true), or once. */
	loop: boolean;
	colors: GifColors;
}

export const DEFAULT_GIF_OPTIONS: GifOptions = { width: 480, fps: 15, loop: true, colors: "smaller" };

/** The width and frame rate a GIF may have (an agent can ask for any within them). */
export const GIF_WIDTH_MIN = 64;
export const GIF_WIDTH_MAX = 1920;
export const GIF_FPS_MIN = 1;
export const GIF_FPS_MAX = 50;

const isOneOf = <T>(values: readonly T[], value: unknown): value is T => values.includes(value as T);

/** What is wrong with GIF options given by an agent; null when they are fine (each field may be left out). */
export function gifOptionsProblem(value: unknown): string | null {
	if (value === undefined) return null;
	if (!value || typeof value !== "object" || Array.isArray(value)) return "gif must be an object: {width, fps, loop, colors}";
	const { width, fps, loop, colors } = value as Record<string, unknown>;
	if (width !== undefined && (typeof width !== "number" || !Number.isInteger(width) || width < GIF_WIDTH_MIN || width > GIF_WIDTH_MAX)) {
		return `gif.width must be a whole number of pixels from ${GIF_WIDTH_MIN} to ${GIF_WIDTH_MAX}`;
	}
	if (fps !== undefined && (typeof fps !== "number" || !Number.isInteger(fps) || fps < GIF_FPS_MIN || fps > GIF_FPS_MAX)) {
		return `gif.fps must be a whole number from ${GIF_FPS_MIN} to ${GIF_FPS_MAX}`;
	}
	if (loop !== undefined && typeof loop !== "boolean") return "gif.loop must be true or false";
	if (colors !== undefined && !isOneOf(GIF_COLOR_MODES, colors)) return `gif.colors must be one of ${GIF_COLOR_MODES.join(", ")}`;
	return null;
}

/** GIF options with every field there: given ones that are valid, the defaults for the rest. */
export function readGifOptions(value: unknown): GifOptions {
	const given = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
	const whole = (n: unknown, min: number, max: number) => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
	return {
		width: whole(given.width, GIF_WIDTH_MIN, GIF_WIDTH_MAX) ? (given.width as number) : DEFAULT_GIF_OPTIONS.width,
		fps: whole(given.fps, GIF_FPS_MIN, GIF_FPS_MAX) ? (given.fps as number) : DEFAULT_GIF_OPTIONS.fps,
		loop: typeof given.loop === "boolean" ? given.loop : DEFAULT_GIF_OPTIONS.loop,
		colors: isOneOf(GIF_COLOR_MODES, given.colors) ? given.colors : DEFAULT_GIF_OPTIONS.colors,
	};
}

/**
 * The shorter side (ExportOptions.size) of the video the GIF is made from, so its frames are drawn at about the
 * GIF's width; unset when that is the canvas's own size. Never below the smallest export.
 */
export function gifSourceSize(canvas: { width: number; height: number }, width: number): number | undefined {
	const short = Math.min(canvas.width, canvas.height);
	if (width >= canvas.width) return undefined;
	const size = Math.max(EXPORT_SIZE_MIN, Math.round((width * short) / canvas.width));
	return size >= short ? undefined : size;
}

/** The widths the export popover offers for a canvas: those narrower than it, and its own up to the largest offered. */
export function gifWidthChoices(canvasWidth: number): number[] {
	const narrower = GIF_WIDTHS.filter((width) => width < canvasWidth);
	return canvasWidth <= GIF_WIDTHS[GIF_WIDTHS.length - 1] ? [...narrower, canvasWidth] : narrower;
}

/** The chosen width while the canvas offers it, else the widest offered below it (else the narrowest offered). */
export function offeredGifWidth(canvasWidth: number, chosen: number): number {
	const choices = gifWidthChoices(canvasWidth);
	if (choices.includes(chosen)) return chosen;
	return choices.filter((width) => width < chosen).at(-1) ?? choices[0];
}

/** The video a GIF is drawn into: MP4, or WebM when a side is odd (H.264 needs even ones). */
export function gifVideoFormat({ width, height }: { width: number; height: number }): VideoExportFormat {
	return width % 2 === 0 && height % 2 === 0 ? "mp4" : "webm";
}

/** The GIF's pixel size for a canvas: the video's it is made from. */
export function gifFrameSize(canvas: { width: number; height: number }, width: number): { width: number; height: number } {
	const { width: w, height: h } = exportOutputSize({ canvas, size: gifSourceSize(canvas, width) });
	return { width: w, height: h };
}

/**
 * About how many bytes the GIF takes: GIFs grow with pixels times frames. Measured on film footage at 480 px and
 * 15 fps: about 0.3 bytes per pixel and frame with one palette, 0.4 with a palette per frame. Calm clips (a
 * talking head, a screen) come out at a third to a half of that; the estimate is for busy footage.
 */
export function estimateGifBytes({ width, height, fps, seconds, colors }: { width: number; height: number; fps: number; seconds: number; colors: GifColors }): number {
	const perPixel = colors === "better" ? 0.4 : 0.3;
	return Math.round(width * height * Math.max(1, Math.round(fps * seconds)) * perPixel);
}

/** The GIF options as the server's query (`POST /api/agent/gif-export?…`). */
export function gifQuery({ fps, loop, colors }: GifOptions): string {
	return new URLSearchParams({ fps: String(fps), loop: loop ? "1" : "0", colors }).toString();
}

/** The server's reading of gifQuery; a message when the query is not one. */
export function parseGifQuery(params: URLSearchParams): Pick<GifOptions, "fps" | "loop" | "colors"> | string {
	const fps = Number(params.get("fps"));
	if (!Number.isInteger(fps) || fps < GIF_FPS_MIN || fps > GIF_FPS_MAX) return `fps must be a whole number from ${GIF_FPS_MIN} to ${GIF_FPS_MAX}`;
	const loop = params.get("loop");
	if (loop !== "0" && loop !== "1") return "loop must be 0 or 1";
	const colors = params.get("colors");
	if (!isOneOf(GIF_COLOR_MODES, colors)) return `colors must be one of ${GIF_COLOR_MODES.join(", ")}`;
	return { fps, loop: loop === "1", colors };
}

/** Said when the editor's server cannot be reached to make the GIF. */
export const GIF_SERVER_UNREACHABLE = "The editor's server could not be reached to make the GIF";

/**
 * Whether the editor's server can make a GIF (its FFmpeg runs), asked before the frames are drawn so that a
 * computer without FFmpeg does not render the whole timeline to hear so. Throws what is wrong.
 */
export async function checkGifServer(signal: AbortSignal, request: typeof fetch = fetch): Promise<void> {
	let res: Response;
	try {
		res = await request("/api/agent/video-convert", { signal, cache: "no-store" });
	} catch (error) {
		signal.throwIfAborted();
		throw new Error(GIF_SERVER_UNREACHABLE, { cause: error });
	}
	if (res.ok) return;
	const answer = (await res.json().catch(() => null)) as { error?: unknown } | null;
	throw new Error(typeof answer?.error === "string" ? answer.error : GIF_SERVER_UNREACHABLE);
}

/** Makes the GIF from the rendered video on the editor's server. */
export async function makeGif(video: Blob, options: GifOptions, signal: AbortSignal, request: typeof fetch = fetch): Promise<File> {
	let res: Response;
	try {
		res = await request(`/api/agent/gif-export?${gifQuery(options)}`, { method: "POST", body: video, signal });
	} catch (error) {
		signal.throwIfAborted();
		throw new Error(GIF_SERVER_UNREACHABLE, { cause: error });
	}
	if (!res.ok) {
		const answer = (await res.json().catch(() => null)) as { error?: unknown } | null;
		throw new Error(typeof answer?.error === "string" ? answer.error : `The GIF could not be made (${res.status})`);
	}
	const gif = await res.blob();
	return new File([gif], "export.gif", { type: "image/gif" });
}
