// `POST /api/agent/video-join`: the parts of a split recording sent by the editor (see split-upload), answered with
// one video the browser decodes, like `POST /api/agent/video-convert` answers one file.
import { promises as fs } from "node:fs";
import path from "node:path";
import { bodyReader } from "@/media/gif-server";
import { planSplitJoin } from "@/media/split-join";
import { copyableParts, copySplitRecording, joinSplitRecording } from "@/media/split-join-server";
import { type JoinManifest, MAX_MANIFEST_BYTES, readManifest } from "@/media/split-upload";
import { ALPHA_PIXEL_FORMAT, convertRequest, type ConvertRequestOptions, hasTransparentPixel, probeVideo } from "@/media/video-convert-server";

const refused = (error: string, status = 400) => Response.json({ error }, { status });
const NOT_A_MANIFEST = "The recording's parts were not described, so they were not joined";
const CUT_SHORT = "The parts did not arrive whole. Import them again.";

/**
 * Writes the body's files into `dir` as they come. `begin` gets the manifest before the first file is written; what it
 * answers refuses the upload.
 */
export async function saveParts({ body, dir, max, idleMs, begin }: {
	body: ReadableStream<Uint8Array>;
	dir: string;
	max: number;
	idleMs: number;
	begin: (manifest: JoinManifest) => Promise<Response | null>;
}): Promise<{ manifest: JoinManifest; files: string[] } | Response | "too large"> {
	const reader = bodyReader(body, idleMs);
	let rest: Uint8Array | null = null;
	const head: Uint8Array[] = [];
	let headBytes = 0;
	while (!rest) {
		const chunk = await reader.read();
		const end = chunk ? chunk.indexOf(10) : -1;
		headBytes += end < 0 ? chunk?.byteLength ?? 0 : end;
		if (!chunk || headBytes > MAX_MANIFEST_BYTES) {
			await reader.stop();
			return refused(NOT_A_MANIFEST);
		}
		head.push(end < 0 ? chunk : chunk.subarray(0, end));
		if (end >= 0) rest = chunk.subarray(end + 1);
	}
	const manifest = readManifest(Buffer.concat(head).toString("utf8"));
	const refuse = manifest
		? manifest.parts.reduce((sum, part) => sum + part.size, 0) > max ? "too large" as const : await begin(manifest)
		: refused(NOT_A_MANIFEST);
	if (!manifest || refuse) {
		await reader.stop();
		return refuse ?? refused(NOT_A_MANIFEST);
	}
	const files: string[] = [];
	for (const [index, part] of manifest.parts.entries()) {
		const file = path.join(dir, `part-${index}`);
		files.push(file);
		const handle = await fs.open(file, "wx");
		try {
			for (let left = part.size; left > 0;) {
				if (!rest.byteLength) {
					const chunk = await reader.read();
					if (!chunk) return refused(CUT_SHORT);
					rest = chunk;
					continue;
				}
				const piece: Uint8Array = rest.subarray(0, left);
				await handle.write(piece);
				left -= piece.byteLength;
				rest = rest.subarray(piece.byteLength);
			}
		} finally {
			await handle.close();
		}
	}
	if (rest.byteLength || await reader.read()) {
		await reader.stop();
		return refused(CUT_SHORT);
	}
	return { manifest, files };
}

/** Parts read for transparent pixels: the first, the middle and the last one, since a take can start on a full picture. */
const alphaSamples = <T>(parts: T[]) => [...new Set([parts[0], parts[Math.floor(parts.length / 2)], parts[parts.length - 1]])];

export async function handleVideoJoin(request: Request, options?: ConvertRequestOptions): Promise<Response> {
	return convertRequest(request, async ({ dir, max, idleMs, hasSpace }) => {
		if (!request.body) return refused(NOT_A_MANIFEST);
		let gaps = 0;
		let duration = 0;
		const saved = await saveParts({
			body: request.body, dir, max, idleMs,
			async begin({ parts, fps, realTime, playable }) {
				try {
					const plan = planSplitJoin(parts.map((part, index) => ({ ...part, file: `Part ${index + 1}` })), { fps, alpha: false, realTime });
					gaps = plan.gaps.length;
					duration = plan.duration;
				} catch (error) {
					if (!(error instanceof RangeError)) throw error;
					return refused(error.message, 422);
				}
				// Put together as they are, the parts take their own size again.
				return playable && !gaps ? hasSpace(2 * parts.reduce((sum, part) => sum + part.size, 0)) : null;
			},
		});
		if (saved === "too large" || saved instanceof Response) return saved;
		const { manifest, files } = saved;
		const parts = manifest.parts.map((part, index) => ({ file: files[index], start: part.start, duration: part.duration }));
		let ffprobe: string[] = [];
		let copied: { webm: boolean } | null = null;
		return {
			files,
			async inspect(tools) {
				ffprobe = tools.ffprobe;
				const facts = await probeVideo(tools.run, ffprobe, files[0]);
				if (!facts) return refused("The first part has no video to join", 422);
				if (ALPHA_PIXEL_FORMAT.test(facts.pixelFormat)) {
					for (const part of alphaSamples(parts)) {
						if (await hasTransparentPixel({ run: tools.run, ffmpeg: tools.ffmpeg, input: part.file, dir, duration: part.duration })) return { duration, alpha: true };
					}
				} else if (manifest.playable && !gaps) {
					copied = await copyableParts({ run: tools.run, ffprobe, files });
				}
				return { duration, alpha: false, ...copied };
			},
			async encode(encodeOptions) {
				const join = { ...encodeOptions, parts, fps: manifest.fps, scratch: dir };
				if (copied && await copySplitRecording({ ...join, ffprobe })) return;
				await joinSplitRecording({ ...join, realTime: manifest.realTime });
			},
		};
	}, options);
}
