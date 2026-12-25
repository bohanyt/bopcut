// A project whose file cannot be read, as after the computer lost power while it was written. It stays in the
// project list with what is still known of it, and goes on from its latest earlier version when the person asks.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { DamagedProject, ProjectVersion, SerializedProject } from "../types";
import { isRecord } from "../migrations/transformers/utils";
import { projectDir, readJson, retryTransient, statFile, withProjectLock } from "./files";
import { cachedSummary, projectFile, writeProject } from "./projects";
import { listVersions, openVersion, readVersion } from "./versions";

/** Whether the project's file is there and holds no project. Not when it only cannot be opened now. */
async function isDamaged(id: string): Promise<boolean> {
	if (!(await statFile(projectFile(id)))) return false;
	try {
		return !isRecord(await readJson(projectFile(id)));
	} catch (error) {
		if (error instanceof SyntaxError) return true;
		throw error;
	}
}

/** Its latest earlier version that can be read. */
async function latestVersion(id: string): Promise<{ version: ProjectVersion; project: SerializedProject } | null> {
	for (const version of await listVersions(id).catch(() => [])) {
		const project = await readVersion(id, version.id).catch(() => null);
		if (project?.metadata?.id === id) return { version, project };
	}
	return null;
}

/** What the list says of a project whose file is damaged; null when it is not. */
export async function readDamagedProject(id: string): Promise<DamagedProject | null> {
	if (!(await isDamaged(id))) return null;
	const [summary, latest] = [await cachedSummary(id), await latestVersion(id)];
	return { id, name: summary?.metadata.name ?? latest?.project.metadata.name ?? id, versionAt: latest?.version.at ?? null };
}

/** Puts the latest earlier version in the place of a damaged project file, which stays beside it. False when the project is not damaged or has none. */
export async function repairProject(id: string, now = Date.now()): Promise<boolean> {
	if (!(await isDamaged(id))) return false;
	const latest = await latestVersion(id), project = latest && (await openVersion(id, latest.version.id));
	if (!project) return false;
	return withProjectLock(id, async () => {
		if (!(await isDamaged(id))) return false;
		// Copied, not moved: when the version cannot be written (a full disk), the project is still listed as damaged.
		const aside = path.join(projectDir(id), `project-damaged-${now}.json`);
		try {
			await retryTransient(() => fs.copyFile(projectFile(id), aside));
			await writeProject(id, project, null);
		} catch (error) {
			await fs.rm(aside, { force: true }).catch(() => {});
			throw error;
		}
		return true;
	});
}
