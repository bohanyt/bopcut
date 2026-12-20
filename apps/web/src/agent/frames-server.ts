// Frames for `frames-request.json`: the pictures an editor tab renders, and its result.
//
// Pictures an editor tab uploads for a frames request wait in a folder of their
// own attempt, `frames/.staging/<attempt>/`, and move to `frames/<rev>/` only with a result that lists
// them. A cancelled or failed attempt's pictures are removed, so they never mix with the pictures a retry
// or another tab saves for the same rev, and none stay behind. Render jobs stage theirs the same way in
// their own scratch folder (render-server.ts).
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite } from "@/services/storage/server/files";
import { readBytesLimited } from "./export-server";
import { readJsonLimited, TOO_LARGE, tooLargeResponse } from "./request-body";
import { trimAgentOutputsLater } from "./output-budget";

const ATTEMPT_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const REV = /^[a-zA-Z0-9_-]{1,100}$/;
const TIME = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const STAGING = ".staging";
/** A folder left by a tab that closed during its frames is removed after this long. */
const STALE_MS = 24 * 60 * 60 * 1000;
/** Attempts already answered (newest last): a picture that arrives later is refused and not kept. */
const answered = new Set<string>();
const ANSWERED_KEPT = 500;

function attemptFolder(workspace: string, attempt: string): string {
	return path.join(workspace, "frames", STAGING, attempt);
}

/**
 * Saves the pictures of one upload of an attempt (`[file name, bytes]`). False when the attempt was
 * answered already; its result can be posted while this writes, so that is checked again after.
 */
export async function stageFramePictures(workspace: string, attempt: string, pictures: [string, Uint8Array][]): Promise<boolean> {
	const folder = attemptFolder(workspace, attempt);
	for (let tries = 1; ; tries++) {
		if (answered.has(attempt)) {
			if (tries > 1) await fs.rm(folder, { recursive: true, force: true });
			return false;
		}
		try {
			await fs.mkdir(folder, { recursive: true });
			for (const [name, bytes] of pictures) await fs.writeFile(path.join(folder, name), bytes);
			break;
		} catch (error) {
			// Closing this attempt, or another one that empties the staging folder, can remove the folder
			// between these steps: check the attempt again and write once more.
			if ((error as NodeJS.ErrnoException).code !== "ENOENT" || tries >= 3) throw error;
		}
	}
	if (!answered.has(attempt)) return true;
	await fs.rm(folder, { recursive: true, force: true });
	return false;
}

/**
 * Ends an attempt before its result is written: with `publish` (the result lists pictures) its pictures
 * move to `frames/<rev>/`; otherwise they are removed. Folders of attempts that never answered are
 * removed once they are a day old.
 */
export async function closeFramesAttempt(workspace: string, rev: string, attempt: string, publish: boolean): Promise<void> {
	answered.delete(attempt);
	answered.add(attempt);
	if (answered.size > ANSWERED_KEPT) answered.delete(answered.values().next().value!);
	const folder = attemptFolder(workspace, attempt);
	if (publish) {
		const names = await fs.readdir(folder).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [] as string[];
			throw error;
		});
		if (names.length) {
			const target = path.join(workspace, "frames", rev);
			await fs.mkdir(target, { recursive: true });
			for (const name of names) await fs.rename(path.join(folder, name), path.join(target, name));
			trimAgentOutputsLater(workspace, `frames/${rev}`);
		}
	}
	await fs.rm(folder, { recursive: true, force: true });
	await removeStaleAttempts(workspace);
}

async function removeStaleAttempts(workspace: string): Promise<void> {
	const staging = path.join(workspace, "frames", STAGING);
	const folders = await fs.readdir(staging).catch(() => [] as string[]);
	const now = Date.now();
	for (const name of folders) {
		const folder = path.join(staging, name);
		const stat = await fs.stat(folder).catch(() => null);
		if (stat && now - stat.mtimeMs > STALE_MS) await fs.rm(folder, { recursive: true, force: true });
	}
	if (!folders.length) await fs.rmdir(staging).catch(() => {});
}

/** The file extension of an uploaded frame, or null for anything but a JPEG or PNG. */
export function frameExtension(picture: unknown): "jpg" | "png" | null {
	if (!(picture instanceof File)) return null;
	return picture.type === "image/jpeg" ? "jpg" : picture.type === "image/png" ? "png" : null;
}

/** A frame and the crop of an area note: room for 8K as a JPEG at high quality, or 4096 pixels as a PNG. */
export const MAX_FRAME_UPLOAD_BYTES = 64 * 1024 * 1024;

/** `POST /api/agent/frame`: one rendered picture (and the crop of an area note) of a frames request. */
export async function handleFrameUpload(req: Request, workspace: string): Promise<Response> {
	// Read with a limit first: parsing the form would hold any size in memory.
	const body = await readBytesLimited({ req, max: MAX_FRAME_UPLOAD_BYTES });
	if (body === null) return Response.json({ error: "The frame is too large" }, { status: 413 });
	const form = await new Response(body, { headers: { "Content-Type": req.headers.get("content-type") ?? "" } }).formData().catch(() => null);
	if (!form) return Response.json({ error: "Invalid frame" }, { status: 400 });
	const rev = form.get("rev"); const time = form.get("time"); const image = form.get("image"); const variant = form.get("variant");
	const crop = form.get("crop"); const attempt = form.get("attempt");
	const extension = frameExtension(image);
	if (typeof rev !== "string" || !REV.test(rev) || typeof time !== "string" || !TIME.test(time) || !(image instanceof File) || !extension || (variant !== null && variant !== "compare")) return Response.json({ error: "Invalid frame" }, { status: 400 });
	if (crop !== null && (frameExtension(crop) !== extension || variant !== null)) return Response.json({ error: "Invalid crop" }, { status: 400 });
	if (attempt !== null && (typeof attempt !== "string" || !ATTEMPT_ID.test(attempt))) return Response.json({ error: "Invalid attempt" }, { status: 400 });
	// A compared state's frame (before/after pairs) sits next to the frame of the same time.
	const name = variant === "compare" ? `${time}-compare.${extension}` : `${time}.${extension}`;
	const pictures: [string, Uint8Array][] = [[name, new Uint8Array(await image.arrayBuffer())]];
	if (crop instanceof File) pictures.push([`${time}-crop.${extension}`, new Uint8Array(await crop.arrayBuffer())]);
	if (typeof attempt === "string") {
		if (!(await stageFramePictures(workspace, attempt, pictures))) return Response.json({ error: "This frame request was already answered" }, { status: 409 });
	} else {
		// Without an attempt (an older editor), the pictures go straight to the rev's folder.
		await fs.mkdir(path.join(workspace, "frames", rev), { recursive: true });
		for (const [file, bytes] of pictures) await fs.writeFile(path.join(workspace, "frames", rev, file), bytes);
	}
	const file = `frames/${rev}/${name}`;
	return Response.json(crop instanceof File ? { file, crop: `frames/${rev}/${time}-crop.${extension}` } : { file });
}

/** `POST /api/agent/frames-result`: the answer, written once the pictures it lists are in place. */
export async function handleFramesResult(req: Request, workspace: string): Promise<Response> {
	// The answer lists the pictures' files: small.
	const body = await readJsonLimited(req, 4 * 1024 * 1024);
	if (body === TOO_LARGE) return tooLargeResponse();
	if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid result" }, { status: 400 });
	const { attempt, ...result } = body as Record<string, unknown> & { rev?: unknown; files?: unknown; compare?: unknown };
	if (typeof attempt === "string" && ATTEMPT_ID.test(attempt) && typeof result.rev === "string" && REV.test(result.rev)) {
		const lists = (value: unknown) => Array.isArray(value) && value.length > 0;
		await closeFramesAttempt(workspace, result.rev, attempt, lists(result.files) || lists(result.compare));
	}
	await atomicWrite(path.join(workspace, "frames-result.json"), JSON.stringify(result, null, 1));
	return Response.json({ ok: true });
}
