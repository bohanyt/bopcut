// The full quality of an online video taking the place of its light version (see media/light-version.ts):
// the same media id, so every clip, effect and Undo step goes on showing it.
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileInside } from "@/agent/inside";
import { readLightVersion } from "@/media/light-version";
import { sniffMedia } from "@/retrieval/server";
import { atomicWrite, dataRoot, mediaRevision, projectDir, readJson, removeMediaWaveforms, renameWithRetry, retryTransient, safeId, statFile, withProjectLock } from "./files";
import { mediaThumbnailReference, storedThumbnail } from "./media-thumbnails";

/** What the editor read of the full file. */
const NUMBERS = ["width", "height", "duration", "fps"] as const;

/** The file as a second name of `source` when it is on the same drive (nothing is copied), else a copy. */
async function linkOrCopy(source: string, target: string): Promise<void> {
	try {
		await fs.link(source, target);
	} catch {
		await fs.copyFile(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
	}
}

/**
 * Puts the fetched file `path` (under `filesRoot`'s `retrieved` folder) in the place of media `mediaId`, which
 * must still be the light version of the same link. The light file stays readable until its metadata names the
 * full one: the two have different names on disk.
 */
export async function takeFullVersion({ id, mediaId, body, filesRoot }: {
	id: string; mediaId: string; body: Record<string, unknown>; filesRoot: string;
}): Promise<Response> {
	safeId(mediaId);
	const refuse = (error: string, status: number) => Response.json({ error }, { status });
	const relative = typeof body.path === "string" ? /^retrieved\/([\w./-]+)$/.exec(body.path)?.[1] : undefined;
	if (!relative || !NUMBERS.every((name) => typeof body[name] === "number" && Number.isFinite(body[name]) && body[name] > 0) || typeof body.hasAudio !== "boolean") {
		return refuse("Not a fetched video", 400);
	}
	const source = await fileInside(path.join(filesRoot, "retrieved"), ...relative.split("/")).catch(() => null);
	if (!source) return refuse("The fetched video is not there any more", 404);
	const head = Buffer.alloc(64);
	const handle = await fs.open(source, "r");
	try {
		await handle.read(head, 0, head.length, 0);
	} finally {
		await handle.close();
	}
	const kind = sniffMedia(head);
	if (!kind || typeof kind === "string" || kind.type !== "video") return refuse("Not a fetched video", 400);

	// Same volume as the projects, so taking its place is a rename; made without the project lock, as an upload.
	const uploads = path.join(dataRoot(), "uploads");
	await fs.mkdir(uploads, { recursive: true });
	const temp = path.join(uploads, `${safeId(id)}.${mediaId}.${randomUUID()}.tmp`);
	try {
		await linkOrCopy(source, temp);
		return await withProjectLock(id, async () => {
			const dir = path.join(projectDir(id), "media");
			const metaFile = path.join(dir, "_metadata", `${mediaId}.json`);
			const old = await readJson(metaFile);
			// Removed from Media meanwhile, or full already (another tab): nothing to take the place of.
			if (!old || readLightVersion(old.light)?.url !== body.url) return refuse("This media has no light version of that link", 409);
			const diskFile = `${mediaId}${kind.ext === path.extname(String(old.diskFile)) ? ".m4v" : kind.ext}`;
			await renameWithRetry(temp, path.join(dir, diskFile));
			const stat = await statFile(path.join(dir, diskFile));
			if (!stat) throw new Error("The full version was not stored");
			const { light: _light, ...rest } = old;
			const next = {
				...rest, diskFile, fileType: kind.mime, size: stat.size, lastModified: Date.now(), hasAudio: body.hasAudio,
				...Object.fromEntries(NUMBERS.map((name) => [name, body[name]])),
			};
			await atomicWrite(metaFile, JSON.stringify(next), undefined, { sync: true });
			if (typeof old.diskFile === "string" && path.basename(old.diskFile) === old.diskFile && old.diskFile !== diskFile) {
				await retryTransient(() => fs.rm(path.join(dir, old.diskFile), { force: true }))
					.catch((error) => console.warn("Could not delete the light version:", error));
			}
			await removeMediaWaveforms(id, mediaId);
			const picture = storedThumbnail(next);
			return Response.json({ media: { ...next, thumbnailUrl: mediaThumbnailReference(id, mediaId, picture) ?? picture } },
				{ headers: { "X-Media-Revision": mediaRevision(stat) } });
		});
	} finally {
		await fs.rm(temp, { force: true });
	}
}
