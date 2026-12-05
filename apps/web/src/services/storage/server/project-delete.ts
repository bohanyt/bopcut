import { promises as fs } from "node:fs";
import path from "node:path";
import { forgetArchivedProject } from "./archive";
import { atomicWrite, dataRoot, isRetiredProjectName, projectDir, readJson, renameWithRetry, safeId } from "./files";

/** A project's migration marker: `{migrated}` once its browser copy moved to the server, `{deleted}` once deleted. */
export const projectMarker = (id: string) => path.join(dataRoot(), "migrated", `${safeId(id)}.json`);

/** Whether the project was deleted here (its marker says so; a project never made has no marker). */
export async function isDeletedProject(id: string): Promise<boolean> {
	return (await readJson(projectMarker(id)).catch(() => null))?.deleted === true;
}

/**
 * Deletes a project's folder (timeline and media). Run it under the project's lock (withProjectLock). The
 * `{deleted}` marker refuses uploads that arrive late, and the archive list forgets the project.
 */
export async function deleteProjectFiles(id: string): Promise<void> {
	// The marker comes first, so a stop right after the move still refuses late uploads; a failed
	// move puts the previous marker back, because nothing was deleted.
	const previousMarker = await fs.readFile(projectMarker(id), "utf8").catch(() => null);
	await atomicWrite(projectMarker(id), JSON.stringify({ deleted: true }));
	// Moved out of the projects in one step first: if that fails (a file is held open), nothing of
	// the project is removed, so a failed delete never leaves a timeline without its media.
	const trash = path.join(dataRoot(), "trash", `${id}-${Date.now()}`);
	try {
		await fs.mkdir(path.dirname(trash), { recursive: true });
		await renameWithRetry(projectDir(id), trash);
	} catch (error) {
		// Already gone is fine.
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
			await (previousMarker === null
				? fs.rm(projectMarker(id), { force: true })
				: atomicWrite(projectMarker(id), previousMarker)
			).catch((restoreError) => console.error("Could not restore the migration marker:", restoreError));
			throw error;
		}
	}
	// What cannot be removed now stays in the trash folder (the project is gone either way) and is
	// tried again on the next delete, with other project folders left there. Only those: files of
	// anything else in the folder are never touched.
	const left = (await fs.readdir(path.dirname(trash)).catch(() => [] as string[])).filter(isRetiredProjectName);
	await Promise.all(
		left.map((name) =>
			fs.rm(path.join(path.dirname(trash), name), { recursive: true, force: true }).catch((error) => {
				console.error(`Deleted project files not removed yet (${name}):`, error);
			}),
		),
	);
	await forgetArchivedProject(id).catch((error) => console.error("Could not update the archive list:", error));
}
