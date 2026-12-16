// Compares a project's recordings by their sound, for **Line up by sound** in the editor and the `line-up` op
// of a draft (#1816). Server only; nothing is moved here.
import { fileInside } from "@/agent/inside";
import { readJsonLimited } from "@/agent/request-body";
import { readReviewableProject } from "@/agent/transcript-view-server";
import { lineUpAll } from "./line-up";
import { type LinedRecording, MAX_RECORDINGS } from "./line-up-answer";
import { ffmpegPrint, type ReadPrint, soundPrintOf } from "./sound-print-server";

const round = (value: number, steps: number) => Math.round(value * steps) / steps;

/** Which of these media files (ids) line up with each other, and where each one starts. */
export async function lineUpMedia(projectId: string, ids: readonly string[], signal: AbortSignal, { read = ffmpegPrint() }: { read?: ReadPrint } = {}): Promise<LinedRecording[]> {
	const wanted = [...new Set(ids)];
	if (wanted.length < 2 || wanted.length > MAX_RECORDINGS) throw new Error(`Line up 2 to ${MAX_RECORDINGS} recordings.`);
	const { media, dir } = await readReviewableProject(projectId, signal, { timeline: false, mediaIds: () => wanted });
	const files = await Promise.all(wanted.map(async (id) => {
		const asset = media.find((each) => each.id === id);
		const file = asset?.diskFile && /^[\w-]+\.[a-z0-9]{1,10}$/.test(asset.diskFile) && asset.diskFile.startsWith(`${id}.`)
			? await fileInside(dir, "media", asset.diskFile) : null;
		if (!asset || !file) throw new Error(`The file of ${asset?.name ?? id} is not stored with the project.`);
		return { file, track: asset.audioTrack };
	}));
	// One that cannot be read ends the reading of the others.
	const failed = new AbortController();
	const reading = AbortSignal.any([signal, failed.signal]);
	const prints = await Promise.all(files.map(({ file, track }) => soundPrintOf(file, track, read, reading))).catch((error) => {
		failed.abort();
		throw error;
	});
	signal.throwIfAborted();
	return lineUpAll(prints).map(({ group, at, found }, index) => ({
		id: wanted[index], group, at: round(at, 10000), range: Math.round(prints[index].range), ...(found && { drift: round(found.drift, 10000), agreement: round(found.agreement, 100) }),
	}));
}

const answer = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

/** POST {projectId, media: [ids]}: {recordings}, or {error}. */
export async function handleLineUp(req: Request, options?: { read?: ReadPrint }): Promise<Response> {
	const body = await readJsonLimited(req, 64 * 1024) as { projectId?: unknown; media?: unknown } | null;
	const { projectId, media } = body ?? {};
	if (typeof projectId !== "string" || !/^[\w-]{1,128}$/.test(projectId) || !Array.isArray(media) || !media.every((id): id is string => typeof id === "string" && /^[\w-]{1,128}$/.test(id))) {
		return answer({ error: "Pass projectId and media, a list of media IDs." }, 400);
	}
	try {
		return answer({ recordings: await lineUpMedia(projectId, media, req.signal, options) });
	} catch (error) {
		return answer({ error: error instanceof Error ? error.message : "The sound could not be read." }, 400);
	}
}
