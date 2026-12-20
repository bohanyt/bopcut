import os from "node:os";
import { isOnThisMachine } from "@/agent/origin";
import { type FreeSpace, freeSpace } from "@/media/convert-disk";
import { dataRoot } from "@/services/storage/server/files";

/** Room an export leaves on each disk it writes to. */
const RESERVE_BYTES = 100 * 1024 * 1024;

/** The most an export is asked about, larger than any video saved (a wrong number is refused). */
const MAX_BYTES = 2 ** 50;

/** The first disk of `writes` without room for what goes there, with what it needs; null when all have it. */
export async function noRoomFor(writes: { dir: string; bytes: number }[], measure: FreeSpace = freeSpace): Promise<{ needed: number; free: number } | null> {
	const drives = new Map<string, { free: number; needed: number }>();
	for (const { dir, bytes } of writes) {
		const space = await measure(dir);
		if (!space) continue;
		const drive = drives.get(space.drive) ?? { free: space.free, needed: RESERVE_BYTES };
		drive.needed += bytes;
		drives.set(space.drive, drive);
	}
	for (const { free, needed } of drives.values()) if (needed > free) return { needed, free };
	return null;
}

/**
 * GET export-room?bytes=N: whether the disks have room for an export of about `bytes`, asked before its first
 * frame. The browser writes the video to its own storage first: in the person's folder, or with the hidden
 * browser (`hidden`) in the data folder. A copy then goes to the exports folder (`saved`), or the person
 * downloads it. A browser on another device keeps its part there, which this computer cannot see.
 * `keep` says whether the browser's disk also has room for the frames that let a stopped export go on, of
 * which `kept` bytes are there already.
 */
export async function handleExportRoom(req: Request, exportsDir: string, measure?: FreeSpace): Promise<Response> {
	const query = new URL(req.url).searchParams;
	const bytes = Number(query.get("bytes"));
	if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_BYTES) return Response.json({ error: "bytes" }, { status: 400 });
	const kept = Number(query.get("kept"));
	const browser = query.has("hidden") ? dataRoot() : os.homedir();
	const saved = query.has("saved");
	const here = isOnThisMachine(req);
	const missing = await noRoomFor([
		...(here ? [{ dir: browser, bytes: saved ? bytes : 2 * bytes }] : []),
		...(saved ? [{ dir: exportsDir, bytes }] : []),
	], measure);
	const keep = !missing && (!here || !(await noRoomFor([{ dir: browser, bytes: 2 * bytes - (kept > 0 ? Math.min(kept, bytes) : 0) }], measure)));
	return Response.json({ missing, keep }, { headers: { "Cache-Control": "no-store" } });
}
