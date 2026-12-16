// Server only: `POST /api/agent/gif-export?fps=&loop=&colors=` makes an exported video (see gif.ts) into a GIF
// with FFmpeg. The video arrives at the GIF's size, so FFmpeg only takes its frames at the GIF's rate.
import { promises as fs } from "node:fs";
import path from "node:path";
import {
	convertScratch, convertSpaceProblem, defaultConvertScratchRoot, type FreeSpace, freeSpace, isDiskFull, recoverConvertScratch, removeFolder,
} from "@/media/convert-disk";
import { saveLimited, streamFile, UPLOAD_IDLE_MS, UploadStalled } from "@/media/gif-server";
import { Cancelled } from "@/retrieval/jobs";
import { defaultRunner, runTool, toolsFromEnv } from "@/retrieval/server";
import { RetrievalError, ToolNotFound } from "@/retrieval/server-errors";
import { type GifOptions, parseGifQuery } from "./gif";

/** A video larger than this is not made into a GIF (a GIF-sized export is far smaller). */
export const MAX_GIF_SOURCE_BYTES = 1024 * 1024 * 1024;
/** A GIF larger than this is refused: FFmpeg stops writing there, so a long clip cannot fill the disk. */
export const MAX_GIF_EXPORT_BYTES = 256 * 1024 * 1024;
/** Making one GIF still running this long after its video arrived is stopped. */
export const GIF_EXPORT_DEADLINE_MS = 10 * 60_000;

/**
 * The FFmpeg passes for a GIF, from `input` to `output` (`palette`: a file for the first pass's palette).
 * - `smaller`: one palette for the whole clip in a first pass (only what changes between frames counts), then
 *   the frames mapped to it with ordered dithering, storing only the rectangle that changed. In two passes, so
 *   no frame is held in memory while the palette is worked out.
 * - `better`: a palette per frame, with error-diffusion dithering, in one pass.
 * GIFs have no transparency here: all 256 colours go to the picture.
 */
export function gifPasses({ fps, loop, colors }: Pick<GifOptions, "fps" | "loop" | "colors">, { input, palette, output, maxBytes }: {
	input: string; palette: string; output: string; maxBytes: number;
}): string[][] {
	const write = ["-loop", loop ? "0" : "-1", "-fs", String(maxBytes), "-f", "gif", output];
	if (colors === "better") {
		return [["-i", input, "-an", "-filter_complex",
			`[0:v]fps=${fps},split[a][b];[a]palettegen=stats_mode=single:reserve_transparent=0[p];[b][p]paletteuse=new=1:dither=sierra2_4a`, ...write]];
	}
	return [
		["-i", input, "-an", "-vf", `fps=${fps},palettegen=stats_mode=diff:reserve_transparent=0`, "-frames:v", "1", "-update", "1", palette],
		["-i", input, "-i", palette, "-an", "-filter_complex",
			`[0:v]fps=${fps}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`, ...write],
	];
}

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
export const GIF_NO_SPACE = "Not enough free disk space to make the GIF. Free some space, then export again.";
export const GIF_DISK_FILLED = "The disk filled up while the GIF was made. Free some space, then export again.";
export const GIF_UPLOAD_STALLED = "The video stopped arriving at the editor's server before the GIF was made. Export again.";

export async function handleGifExport(request: Request, {
	maxSourceBytes = MAX_GIF_SOURCE_BYTES, maxOutputBytes = MAX_GIF_EXPORT_BYTES, deadlineMs = GIF_EXPORT_DEADLINE_MS,
	uploadIdleMs = UPLOAD_IDLE_MS, scratchRoot = defaultConvertScratchRoot(), measure = freeSpace,
}: {
	maxSourceBytes?: number;
	maxOutputBytes?: number;
	deadlineMs?: number;
	uploadIdleMs?: number;
	/** Where the files go while the GIF is made (see convertScratch). */
	scratchRoot?: string;
	measure?: FreeSpace;
} = {}): Promise<Response> {
	const options = parseGifQuery(new URL(request.url).searchParams);
	if (typeof options === "string") return Response.json({ error: options }, { status: 400 });
	const tooLarge = () => Response.json({ error: `Videos larger than ${mb(maxSourceBytes)} MB are not made into a GIF` }, { status: 413 });
	const declared = Number(request.headers.get("content-length")) || 0;
	if (declared > maxSourceBytes) return tooLarge();
	await recoverConvertScratch(scratchRoot);
	// The GIF can be larger than its video: room for the largest one allowed.
	const short = await convertSpaceProblem({ size: declared + maxOutputBytes, scratchRoot, measure });
	if (short) return Response.json({ error: GIF_NO_SPACE }, { status: 507 });
	let dir: string | undefined;
	let deadline: AbortSignal | undefined;
	let streaming = false;
	try {
		dir = await convertScratch("gif", scratchRoot);
		const scratch = dir;
		const input = path.join(dir, "in.video");
		if (!(await saveLimited({ request, file: input, max: maxSourceBytes, idleMs: uploadIdleMs }))) return tooLarge();
		// Counted from here: a slow upload leaves FFmpeg its whole time.
		deadline = AbortSignal.timeout(deadlineMs);
		const { ffmpeg } = toolsFromEnv();
		const signal = AbortSignal.any([request.signal, deadline]);
		const output = path.join(dir, "out.gif");
		for (const args of gifPasses(options, { input, palette: path.join(dir, "palette.png"), output, maxBytes: maxOutputBytes })) {
			await runTool(defaultRunner, ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], "ffmpeg", signal);
		}
		if ((await fs.stat(output)).size >= maxOutputBytes) {
			return Response.json({ error: `The GIF would be larger than ${mb(maxOutputBytes)} MB. Choose a smaller width, a lower frame rate or a shorter timeline.` }, { status: 413 });
		}
		// Sent as it is read, not held in memory; the folder goes once it is sent or the reader stops.
		await fs.rm(input, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
		const body = await streamFile(output, () => fs.rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).then(() => {}, () => {}));
		streaming = true;
		return new Response(body, { headers: { "Content-Type": "image/gif" } });
	} catch (error) {
		if (error instanceof UploadStalled) return Response.json({ error: GIF_UPLOAD_STALLED }, { status: 408 });
		if (error instanceof Cancelled) {
			if (deadline?.aborted && !request.signal.aborted) {
				return Response.json({ error: `The GIF was not made within ${Math.round(deadlineMs / 6_000) / 10} minutes` }, { status: 504 });
			}
			throw error;
		}
		// Checked before FFmpeg's failures: one that could not write its output is not the video's fault.
		if (isDiskFull(error)) {
			if (dir) await removeFolder(dir).catch(() => {});
			return Response.json({ error: GIF_DISK_FILLED }, { status: 507 });
		}
		// No FFmpeg is the setup's fault (its message says what to install).
		if (error instanceof ToolNotFound) return Response.json({ error: error.message }, { status: 503 });
		if (error instanceof RetrievalError) return Response.json({ error: `The GIF could not be made: ${error.message}` }, { status: 422 });
		throw error;
	} finally {
		if (dir && !streaming) await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
	}
}
