// `POST /api/agent/photo`: a HEIC/HEIF photo (what iPhones and many Android phones save) as a JPEG every browser shows,
// in the photo's own size and colors. FFmpeg decodes it; what it does not carry over is read from the file (see heif).
import { promises as fs } from "node:fs";
import path from "node:path";
import { convertScratch, convertSpaceProblem, defaultConvertScratchRoot, diskFilled, type FreeSpace, freeSpace, isDiskFull, recoverConvertScratch, removeFolder } from "@/media/convert-disk";
import { saveLimited, UPLOAD_IDLE_MS, UploadStalled } from "@/media/gif-server";
import { finishJpeg, type HeifPhoto, readHeif, seenSize } from "@/media/heif";
import { Cancelled } from "@/retrieval/jobs";
import { defaultRunner, fileProbeCommand, type Runner, runTool, toolsFromEnv } from "@/retrieval/server";
import { RetrievalError, ToolNotFound } from "@/retrieval/server-errors";

/** A photo file larger than this is not converted: a 200-megapixel one is about 50 MB. */
export const MAX_PHOTO_BYTES = 256 * 1024 * 1024;
/** The most pixels a side of a JPEG can have. */
const MAX_SIDE = 65_535;
const PHOTO_DEADLINE_MS = 2 * 60_000;
/** What a photo says about itself is a few kilobytes: a list this long is no photo's. */
const MAX_META_BYTES = 16 * 1024 * 1024;
/** A photo has a handful of boxes: a file with this many before its `meta` is not read on. */
const MAX_BOXES = 64;
export const NOT_A_HEIC_PHOTO = "The file is not a HEIC photo this editor can read; use a JPEG or PNG of it";
export const OLD_FFMPEG_FOR_HEIC = "The FFmpeg on this computer is too old to open HEIC photos. Update it to 7.1 or newer, or use a JPEG or PNG of the photo.";

type Tile = { stream_index?: unknown; tile_horizontal_offset?: unknown; tile_vertical_offset?: unknown };
type Grid = { width?: unknown; height?: unknown; horizontal_offset?: unknown; vertical_offset?: unknown; subcomponents?: Tile[] };
type Probed = { streams?: { index?: unknown; id?: unknown }[]; stream_groups?: { id?: unknown; type?: unknown; components?: Grid[] }[] };

const CHANGE = { left: "transpose=cclock", right: "transpose=clock", half: "hflip,vflip", flip: "vflip", mirror: "hflip" } as const;
/** JPEG's own way of coding color, whatever the photo's is. */
const JPEG_COLOR = "scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p";

/**
 * FFmpeg's filter for the photo: its tiles side by side (a phone saves a photo in squares of 512 pixels), cut to its
 * size and turned as it is seen. Null when FFmpeg did not find the photo in the file.
 */
export function photoFilter(photo: HeifPhoto, { streams = [], stream_groups: groups = [] }: Probed): string | null {
	const isPhoto = ({ id }: { id?: unknown }) => typeof id === "string" && Number(id) === photo.id;
	const then = [...photo.changes.map((change) => CHANGE[change]), JPEG_COLOR];
	const grid = groups.find((group) => isPhoto(group) && group.type === "Tile Grid")?.components?.[0];
	if (grid) {
		const tiles = grid.subcomponents ?? [];
		const numbers = [grid.width, grid.height, grid.horizontal_offset, grid.vertical_offset, ...tiles.flatMap((tile) => [tile.stream_index, tile.tile_horizontal_offset, tile.tile_vertical_offset])];
		if (!tiles.length || !numbers.every((number) => Number.isSafeInteger(number) && (number as number) >= 0)) return null;
		const inputs = tiles.map((tile) => `[0:${tile.stream_index}]`).join("");
		const together = tiles.length > 1 ? `xstack=inputs=${tiles.length}:layout=${tiles.map((tile) => `${tile.tile_horizontal_offset}_${tile.tile_vertical_offset}`).join("|")},` : "";
		return `${inputs}${together}crop=${grid.width}:${grid.height}:${grid.horizontal_offset}:${grid.vertical_offset},${then.join(",")}`;
	}
	const index = streams.find(isPhoto)?.index;
	return Number.isSafeInteger(index) ? `[0:${index}]${then.join(",")}` : null;
}

/** The file's `meta` box, which most put before their picture and some behind it; empty when it has none. */
async function readMeta(file: string): Promise<Uint8Array> {
	const none = new Uint8Array();
	const handle = await fs.open(file, "r");
	try {
		const read = async (at: number, length: number) => {
			const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, at);
			return buffer.subarray(0, bytesRead);
		};
		for (let at = 0, count = 0; count < MAX_BOXES; count++) {
			const head = await read(at, 16);
			if (head.length < 8) return none;
			let size = head.readUInt32BE(0);
			if (head.toString("latin1", 4, 8) === "meta") return size > MAX_META_BYTES ? none : await read(at, size);
			if (size === 1 && head.length === 16) size = Number(head.readBigUInt64BE(8));
			// 0: to the end of the file.
			if (size < 8) return none;
			at += size;
		}
		return none;
	} finally {
		await handle.close();
	}
}

export async function handlePhoto(request: Request, {
	runner = defaultRunner, deadlineMs = PHOTO_DEADLINE_MS, uploadIdleMs = UPLOAD_IDLE_MS, scratchRoot = defaultConvertScratchRoot(), measure = freeSpace,
}: { runner?: Runner; deadlineMs?: number; uploadIdleMs?: number; scratchRoot?: string; measure?: FreeSpace } = {}): Promise<Response> {
	const refused = (error: string, status = 422) => Response.json({ error }, { status });
	const tooLarge = () => refused(`Photos larger than ${MAX_PHOTO_BYTES / 1024 / 1024} MB are not converted`, 413);
	const declared = Number(request.headers.get("content-length")) || 0;
	if (declared > MAX_PHOTO_BYTES) return tooLarge();
	await recoverConvertScratch(scratchRoot);
	const short = await convertSpaceProblem({ size: declared, scratchRoot, measure });
	if (short) return refused(short, 507);
	let dir: string | undefined, deadline: AbortSignal | undefined;
	try {
		dir = await convertScratch("convert", scratchRoot);
		const input = path.join(dir, "in.heic"), output = path.join(dir, "out.jpg");
		if (!(await saveLimited({ request, file: input, max: MAX_PHOTO_BYTES, idleMs: uploadIdleMs }))) return tooLarge();
		const photo = readHeif(await readMeta(input));
		if (!photo || Math.max(photo.width, photo.height) > MAX_SIDE) return refused(NOT_A_HEIC_PHOTO);
		// Counted from here: a slow upload leaves FFmpeg its whole time.
		deadline = AbortSignal.timeout(deadlineMs);
		const signal = AbortSignal.any([request.signal, deadline]);
		const { ffmpeg } = toolsFromEnv();
		const probed = await runTool(runner, fileProbeCommand(ffmpeg[0]), ["-v", "error", "-show_streams", "-show_stream_groups", "-of", "json", input], "ffprobe", signal).catch((error: unknown) => {
			// An option older ones do not have.
			if (error instanceof RetrievalError && /stream_groups/.test(error.message)) return null;
			throw error;
		});
		if (probed === null) return refused(OLD_FFMPEG_FOR_HEIC);
		const filter = photoFilter(photo, JSON.parse(probed) as Probed);
		if (!filter) return refused(OLD_FFMPEG_FOR_HEIC);
		await runTool(runner, ffmpeg, [
			"-hide_banner", "-loglevel", "error", "-nostdin", "-noautorotate", "-i", input, "-filter_complex", filter,
			"-frames:v", "1", "-update", "1", "-map_metadata", "-1", "-q:v", "2", output,
		], "ffmpeg", signal);
		const jpeg = finishJpeg(await fs.readFile(output), photo.profile), seen = seenSize(photo);
		// One tile, a thumbnail or a picture turned another way is not the photo.
		if (jpeg?.width !== seen.width || jpeg.height !== seen.height) return refused(NOT_A_HEIC_PHOTO);
		return new Response(new Uint8Array(jpeg.bytes), { headers: { "Content-Type": "image/jpeg" } });
	} catch (error) {
		if (error instanceof UploadStalled) return refused(error.message, 408);
		if (error instanceof Cancelled) {
			if (deadline?.aborted && !request.signal.aborted) return refused(`The photo was not converted within ${Math.round(deadlineMs / 6_000) / 10} minutes`, 504);
			throw error;
		}
		// Checked before FFmpeg's failures: one that could not write its output is not the photo's fault.
		if (isDiskFull(error)) {
			// The space told is the space there is once the part written is gone.
			if (dir) await removeFolder(dir).catch(() => {});
			return refused(diskFilled((await measure(scratchRoot))?.free ?? null), 507);
		}
		// No FFmpeg is the setup's fault; FFmpeg failing on the file is the file's.
		if (error instanceof ToolNotFound) return refused(error.message, 503);
		if (error instanceof RetrievalError || error instanceof SyntaxError) return refused(`The photo could not be converted: ${error.message}`);
		throw error;
	} finally {
		// A folder another program holds (a virus scan) is removed by the next conversion (see convertScratch).
		if (dir) await removeFolder(dir).catch(() => {});
	}
}
