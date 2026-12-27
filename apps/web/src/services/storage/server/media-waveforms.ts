import path from "node:path";
import { promises as fs } from "node:fs";
import {
	atomicWrite,
	checkedMediaWaveformFile,
	decodeMediaWaveform,
	encodeMediaWaveform,
	isMediaRevision,
	isWaveformShape,
	mediaRevision,
	projectDir,
	readJson,
	statFile,
	waveformBytes,
	withProjectLock,
} from "./files";

// A browser that drew a saved video's sound saves the summary here, next to the video, so another
// browser or device draws it without reading the whole video (its sound is spread across the file).

const trackOf = (value: string | undefined) => (value !== undefined && /^\d{1,2}$/.test(value) ? Number(value) : undefined);

/** The saved video or sound file a summary is made from. */
async function sourceOf(projectId: string, mediaId: string) {
	const dir = path.join(projectDir(projectId), "media");
	const metadata = await readJson(path.join(dir, "_metadata", `${mediaId}.json`));
	if ((metadata?.type !== "video" && metadata?.type !== "audio") || typeof metadata.diskFile !== "string" ||
		!new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(metadata.diskFile)) return null;
	return statFile(path.join(dir, metadata.diskFile));
}

/** The saved summary of an audio track (`track`), when it was made from the file at revision `expected` and the file is still that. */
export async function readMediaWaveform(projectId: string, mediaId: string, track: string | undefined, expected: string | null) {
	const index = trackOf(track);
	const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
	if (index === undefined || !expected) return missing();
	try {
		const source = await sourceOf(projectId, mediaId);
		if (!source || !isMediaRevision(expected, mediaRevision(source))) return missing();
		const file = await checkedMediaWaveformFile(projectId, mediaId, index);
		const saved = file ? decodeMediaWaveform(await fs.readFile(file)) : null;
		if (!saved || !isMediaRevision(saved.header.revision, mediaRevision(source))) return missing();
		const { sampleRate, totalSamples, bucketSize } = saved.header;
		return new Response(new Uint8Array(saved.peaks), {
			headers: {
				"Content-Type": "application/octet-stream",
				"X-Content-Type-Options": "nosniff",
				"Cache-Control": "no-store",
				"X-Waveform-Sample-Rate": String(sampleRate),
				"X-Waveform-Total-Samples": String(totalSamples),
				"X-Waveform-Bucket-Size": String(bucketSize),
			},
		});
	} catch {
		return missing();
	}
}

/** The body when it is exactly `bytes` long; null otherwise (reading stops once it is longer). */
async function readExactly(body: ReadableStream<Uint8Array> | null, bytes: number) {
	if (!body) return null;
	const data = new Uint8Array(bytes);
	let at = 0;
	const reader = body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return at === bytes ? data : null;
			if (at + value.byteLength > bytes) return null;
			data.set(value, at);
			at += value.byteLength;
		}
	} finally {
		reader.releaseLock();
		await body.cancel().catch(() => {});
	}
}

/**
 * Saves the summary a browser made of an audio track (`track`) of the file at revision `X-Media-Revision`.
 * The body is its peaks, one little-endian 32-bit float each. The first summary saved for a revision is kept.
 */
export async function storeMediaWaveform(projectId: string, mediaId: string, track: string | undefined, req: Request) {
	const index = trackOf(track);
	const expected = req.headers.get("x-media-revision");
	const shape = {
		sampleRate: Number(req.headers.get("x-waveform-sample-rate")),
		totalSamples: Number(req.headers.get("x-waveform-total-samples")),
		bucketSize: Number(req.headers.get("x-waveform-bucket-size")),
	};
	if (index === undefined || !expected || !isWaveformShape(shape)) return new Response(null, { status: 400 });
	const peaks = await readExactly(req.body, waveformBytes(shape));
	const values = peaks && new Float32Array(peaks.buffer);
	if (!values?.every((value) => value >= 0 && value <= 1e6)) return new Response(null, { status: 400 });
	return withProjectLock(projectId, async () => {
		if (req.signal.aborted) return new Response(null, { status: 499 });
		const source = await sourceOf(projectId, mediaId);
		if (!source || !isMediaRevision(expected, mediaRevision(source))) return new Response(null, { status: 409 });
		const file = await checkedMediaWaveformFile(projectId, mediaId, index, true);
		if (!file) return new Response(null, { status: 409 });
		const existing = await fs.readFile(file).then(decodeMediaWaveform, () => null);
		if (!isMediaRevision(existing?.header.revision, mediaRevision(source))) {
			await atomicWrite(file, encodeMediaWaveform({ revision: expected, size: source.size, ...shape }, peaks!), req.signal);
		}
		return new Response(null, { status: 204 });
	});
}
