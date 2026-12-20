import { promises as fs } from "node:fs";
import path from "node:path";
import {
	convertScratch, convertSpaceProblem, defaultConvertScratchRoot, diskFilled, type FreeSpace, freeSpace, isDiskFull, recoverConvertScratch, removeFolder,
} from "@/media/convert-disk";
import { Cancelled } from "@/retrieval/jobs";
import { defaultRunner, runTool, toolsFromEnv, vp9Args } from "@/retrieval/server";
import { RetrievalError, ToolNotFound } from "@/retrieval/server-errors";
import { GIF_SOURCE_FPS_HEADER, GIF_VARIABLE_DELAY_HEADER } from "@/media/media-utils";

/** A GIF file larger than this is not converted (the editor keeps it as a still picture). */
export const MAX_GIF_BYTES = 256 * 1024 * 1024;
/** Pixels of all frames of one loop: about a 1080p GIF of 1,900 frames, or a 480p one of 13,000. */
export const MAX_GIF_PIXELS = 4_000_000_000;
/**
 * A converted video this large is refused: ffmpeg stops writing there, so a GIF that compresses badly
 * cannot fill the disk.
 */
export const MAX_GIF_OUTPUT_BYTES = 256 * 1024 * 1024;
/** A conversion still running this long after its GIF arrived is stopped. */
export const GIF_DEADLINE_MS = 10 * 60_000;
/**
 * An upload that sends nothing for this long is given up: the connection stalled. Generous, since the browser
 * reads the file as it sends it, and a file a cloud drive streams in can pause that long while it is fetched.
 */
export const UPLOAD_IDLE_MS = 180_000;
export const UPLOAD_STALLED = "The upload stopped before it finished. Check the connection, then import the file again.";

/** An upload that stalled (see saveLimited): answered 408 with UPLOAD_STALLED. */
export class UploadStalled extends Error {
	constructor() {
		super(UPLOAD_STALLED);
	}
}

/** The file as a response body; `done` runs once it is sent or the reader stops. */
export async function streamFile(file: string, done: () => Promise<void>): Promise<ReadableStream<Uint8Array>> {
	const handle = await fs.open(file, "r");
	let closed = false;
	const close = async () => {
		if (closed) return;
		closed = true;
		await handle.close().catch(() => {});
		await done().catch(() => {});
	};
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const chunk = Buffer.alloc(1024 * 1024);
				const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
				if (!bytesRead) {
					await close();
					controller.close();
					return;
				}
				controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, bytesRead));
			} catch (error) {
				await close();
				controller.error(error);
			}
		},
		cancel: close,
	});
}

function gcd(left: number, right: number): number {
	while (right) [left, right] = [right, left % right];
	return left;
}

/** Reads the request's body a chunk at a time; a body that sends nothing for `idleMs` throws UploadStalled, with the read stopped. */
export function bodyReader(body: ReadableStream<Uint8Array>, idleMs: number): { read(): Promise<Uint8Array | null>; stop(): Promise<void> } {
	const reader = body.getReader();
	return {
		read: () => new Promise((resolve, reject) => {
			const idle = setTimeout(() => {
				void reader.cancel().catch(() => {});
				reject(new UploadStalled());
			}, idleMs);
			reader.read().then(({ done, value }) => resolve(done ? null : value), reject).finally(() => clearTimeout(idle));
		}),
		stop: () => reader.cancel().catch(() => {}),
	};
}

/**
 * Writes the request's body to `file`; false (and the read stopped) once it passes `max` bytes. A body that
 * sends nothing for `idleMs` throws UploadStalled, with the read stopped.
 */
export async function saveLimited({ request, file, max, idleMs = UPLOAD_IDLE_MS }: { request: Request; file: string; max: number; idleMs?: number }): Promise<boolean> {
	if (Number(request.headers.get("content-length") ?? 0) > max) return false;
	const handle = await fs.open(file, "wx");
	try {
		if (!request.body) return true;
		const body = bodyReader(request.body, idleMs);
		let size = 0;
		for (;;) {
			const chunk = await body.read();
			if (!chunk) return true;
			size += chunk.byteLength;
			if (size > max) {
				await body.stop();
				return false;
			}
			await handle.write(chunk);
		}
	} finally {
		await handle.close();
	}
}

/** The canvas size from a GIF's header, or null when the file does not start like a GIF. */
async function gifScreen(file: string): Promise<{ width: number; height: number } | null> {
	const handle = await fs.open(file, "r");
	try {
		const head = Buffer.alloc(10);
		const { bytesRead } = await handle.read(head, 0, 10, 0);
		if (bytesRead < 10 || !/^GIF8[79]a$/.test(head.toString("latin1", 0, 6))) return null;
		return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
	} finally {
		await handle.close();
	}
}

/**
 * `POST /api/agent/gif`: an imported GIF as a looping video. The file and its decoded size are limited
 * before ffmpeg decodes anything, the converted video's size while it is written, and ffmpeg is stopped
 * when the tab cancels or the deadline passes. A disk without room is said before the file is taken in,
 * and a disk that fills while it converts is said as such (507), not as a bad GIF.
 */
export async function handleGif(request: Request, {
	maxOutputBytes = MAX_GIF_OUTPUT_BYTES, deadlineMs = GIF_DEADLINE_MS, uploadIdleMs = UPLOAD_IDLE_MS,
	scratchRoot = defaultConvertScratchRoot(), measure = freeSpace,
}: {
	maxOutputBytes?: number;
	deadlineMs?: number;
	uploadIdleMs?: number;
	/** Where the conversion's files go while it runs (see convertScratch). */
	scratchRoot?: string;
	measure?: FreeSpace;
} = {}): Promise<Response> {
	const tooLarge = () => Response.json({ error: `GIFs larger than ${MAX_GIF_BYTES / 1024 / 1024} MB are not converted` }, { status: 413 });
	const declared = Number(request.headers.get("content-length")) || 0;
	if (declared > MAX_GIF_BYTES) return tooLarge();
	await recoverConvertScratch(scratchRoot);
	const short = await convertSpaceProblem({ size: declared, scratchRoot, measure });
	if (short) return Response.json({ error: short }, { status: 507 });
	let dir: string | undefined;
	let deadline: AbortSignal | undefined;
	let streaming = false;
	try {
		dir = await convertScratch("gif", scratchRoot);
		const scratch = dir;
		const input = path.join(dir, "in.gif");
		if (!(await saveLimited({ request, file: input, max: MAX_GIF_BYTES, idleMs: uploadIdleMs }))) return tooLarge();
		// Counted from here: a slow upload leaves FFmpeg its whole time.
		deadline = AbortSignal.timeout(deadlineMs);
		const screen = await gifScreen(input);
		if (!screen) return Response.json({ error: "The file is not a GIF" }, { status: 400 });
		const { ffmpeg } = toolsFromEnv();
		const signal = AbortSignal.any([request.signal, deadline]);
		const run = (args: string[]) => runTool(defaultRunner, ffmpeg, [
			"-hide_banner", "-loglevel", "error", "-nostdin", ...args,
		], "ffmpeg", signal);
		const source = ["-f", "gif", "-i", input];
		// Packets only, nothing decoded: the frame count is known before any decoding starts.
		const packets = await run([...source, "-an", "-c:v", "copy", "-f", "framecrc", "pipe:1"]);
		const frames = packets.match(/^0,/gm)?.length ?? 0;
		if (!frames) return Response.json({ error: "The GIF has no frames to convert" }, { status: 422 });
		if (screen.width * screen.height * Math.max(1, frames) > MAX_GIF_PIXELS) {
			return Response.json({ error: `The GIF has too many pixels to convert (${screen.width}x${screen.height}, ${frames} frames)` }, { status: 413 });
		}
		// A GIF delta frame can declare transparency while the visible canvas stays opaque.
		// Select the first decoded frame with a transparent pixel in its binary alpha mask.
		const probe = await run([
			...source, "-an", "-vf",
			"alphaextract,format=yuv420p,signalstats,metadata=mode=select:key=lavfi.signalstats.YMIN:value=128:function=less",
			"-frames:v", "1", "-c:v", "rawvideo", "-f", "framecrc", "pipe:1",
		]);
		const alpha = /^\d+,/m.test(probe);
		const [, major, minor] = /^#software: Lavf(\d+)\.(\d+)/m.exec(probe) ?? [];
		const headers = new Headers({ "Content-Type": alpha ? "video/webm" : "video/mp4" });
		let duration = 0;
		let cadence = 0;
		let frameCount = 0;
		let firstDelay: number | undefined;
		let hasVariableDelay = false;
		for (const [, pts, delay] of packets.matchAll(/^0,\s*\d+,\s*(\d+),\s*(\d+),/gm)) {
			const frameDelay = Number(delay);
			duration = Number(pts) + frameDelay;
			cadence = gcd(cadence, frameDelay);
			frameCount++;
			firstDelay ??= frameDelay;
			hasVariableDelay ||= frameDelay !== firstDelay;
		}
		if (hasVariableDelay) headers.set(GIF_VARIABLE_DELAY_HEADER, "1");
		const filters = alpha ? [] : ["scale=trunc(iw/2)*2:trunc(ih/2)*2"];
		let loopedInput = ["-stream_loop", "2", ...source];
		let timing = ["-fps_mode", "passthrough", "-enc_time_base", "1:100"];
		if (major && Number(major) < 61) {
			// Older FFmpeg can estimate the wrong loop offset from the reported frame rate.
			// Supply each loop's exact duration from the GIF packet timestamps instead.
			if (!duration || !cadence) return Response.json({ error: "The GIF is missing frame timing" }, { status: 422 });
			const escapedPath = input.split(path.sep).join("/").replaceAll("'", "'\\''");
			const entry = `file 'file:${escapedPath}'\nduration ${duration / 100}\n`;
			const playlist = Buffer.from("ffconcat version 1.0\n" + entry.repeat(3)).toString("base64");
			loopedInput = ["-f", "concat", "-safe", "0", "-protocol_whitelist", "file,data",
				"-i", `data:text/plain;base64,${playlist}`];
			if (Number(major) < 60 || Number(minor) < 16) {
				// Older muxers can lose the final hold. Use the slowest constant rate
				// that represents every GIF delay exactly.
				filters.push(`fps=100/${cadence}`);
				timing = [];
				headers.set(GIF_SOURCE_FPS_HEADER, String(frameCount * 100 / duration));
			}
		}
		const encoding = alpha
			? vp9Args("gif")
			: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-bf", "0", "-movflags", "+faststart"];
		const output = path.join(dir, alpha ? "out.webm" : "out.mp4");
		await run([
			...loopedInput, "-an", ...encoding, ...(filters.length ? ["-vf", filters.join(",")] : []),
			...timing, "-fs", String(maxOutputBytes), output,
		]);
		if ((await fs.stat(output)).size >= maxOutputBytes) {
			return Response.json({ error: `The GIF would become a video larger than ${Math.round(maxOutputBytes / 1024 / 1024)} MB` }, { status: 413 });
		}
		// Sent as it is read, not held in memory; the folder goes once it is sent or the reader stops.
		await fs.rm(input, { force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
		const body = await streamFile(output, () => fs.rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).then(() => {}, () => {}));
		streaming = true;
		return new Response(body, { headers });
	} catch (error) {
		if (error instanceof UploadStalled) return Response.json({ error: error.message }, { status: 408 });
		if (error instanceof Cancelled) {
			if (deadline?.aborted && !request.signal.aborted) {
				return Response.json({ error: `The GIF was not converted within ${Math.round(deadlineMs / 6_000) / 10} minutes` }, { status: 504 });
			}
			throw error;
		}
		// Checked before FFmpeg's failures: one that could not write its output is not the GIF's fault.
		if (isDiskFull(error)) {
			// The space told is the space there is once the part written is gone.
			if (dir) await removeFolder(dir).catch(() => {});
			return Response.json({ error: diskFilled((await measure(scratchRoot))?.free ?? null) }, { status: 507 });
		}
		// No FFmpeg is the setup's fault. FFmpeg failing on the file (a damaged GIF, a canvas it refuses) is the file's.
		if (error instanceof ToolNotFound) return Response.json({ error: error.message }, { status: 503 });
		if (error instanceof RetrievalError) return Response.json({ error: `The GIF could not be converted: ${error.message}` }, { status: 422 });
		throw error;
	} finally {
		// A folder held by another program (a virus scan) is left behind rather than turning the answer into an
		// error; the next conversion after this server is gone removes it (see convertScratch).
		if (dir && !streaming) await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
	}
}
