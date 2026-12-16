// list_versions and save_version: a project's earlier versions for an agent, which goes back to one with
// the draft op restore-version (docs/agent/drafts.md).
import { keepVersion, listVersions } from "@/services/storage/server/versions";
import { projectFile } from "@/services/storage/server/projects";
import { statFile } from "@/services/storage/server/files";
import type { ProjectVersion } from "@/services/storage/types";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

const shown = ({ id, at, kind, label, duration, clips }: ProjectVersion) => ({
	id, at, kind, ...(label && { label }), seconds: Math.round(duration / TICKS_PER_SECOND * 1000) / 1000, clips,
});

/** The versions, the latest first; null when there is no such project. */
export async function projectVersions(projectId: string) {
	if (!(await statFile(projectFile(projectId)))) return null;
	return { projectId, versions: (await listVersions(projectId)).map(shown) };
}

/** Keeps the project as it is stored now as a version that stays; null when there is no such project. */
export async function saveProjectVersion(projectId: string, name: unknown) {
	const kept = await keepVersion(projectId, { kind: "saved", ...(typeof name === "string" && { label: name }) });
	// made false: nothing changed since the latest version, which is the saved one now.
	return kept && { projectId, version: shown(kept.version), made: kept.made };
}
