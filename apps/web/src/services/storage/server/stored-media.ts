import { promises as fs } from "node:fs";
import path from "node:path";
import { projectDir, readJson } from "./files";

/** A project's media files on disk: where each is, and what is stored about it (unchecked JSON). */
export async function storedMedia(projectId: string): Promise<{ mediaId: string; file: string; stored: Record<string, unknown> }[]> {
	const media = path.join(projectDir(projectId), "media"), details = path.join(media, "_metadata");
	const names = (await fs.readdir(details).catch(() => [] as string[])).filter((name) => /^[a-zA-Z0-9_-]{1,128}\.json$/.test(name));
	const read = await Promise.all(names.map(async (entry) => {
		const mediaId = entry.slice(0, -5);
		const stored = await readJson(path.join(details, entry)).catch(() => null);
		if (typeof stored?.diskFile !== "string" || !new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(stored.diskFile)) return [];
		return [{ mediaId, file: path.join(media, stored.diskFile), stored: stored as Record<string, unknown> }];
	}));
	return read.flat();
}
