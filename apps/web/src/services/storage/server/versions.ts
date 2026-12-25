// Earlier versions of a project: small copies of its stored timeline and settings (never its media), kept
// before an agent draft, after an export, before going back to another version, and when the person asks.
// They are in `versions/` of the project's folder, so they are moved and deleted with it: one gzipped copy
// of project.json each, and `index.json`, which lists them. Beside the copy from before a draft that staged edits
// for the person's review are the draft's changes, so that Reject can take one of them back (agent/staged-draft.ts).
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import type { StagedDraft } from "@/agent/staged-draft";
import type { ProjectVersion, SerializedProject, VersionKind } from "../types";
import { EARLIER_DAYS, LATEST_VERSIONS } from "../version-limits";
import { isRecord } from "../migrations/transformers/utils";
import { atomicWrite, projectDir, readJson, restoreKeptMedia, retryTransient, statFile, textRevision, withProjectLock } from "./files";
import { mediaRefsOf, projectFile } from "./projects";

const pack = promisify(gzip);
const unpack = promisify(gunzip);

export const VERSION_KINDS: readonly VersionKind[] = ["draft", "export", "saved", "restore"];
export const isVersionKind = (value: unknown): value is VersionKind => VERSION_KINDS.includes(value as VersionKind);
/** `<time it was kept, ms>-<kind>`: an index that is lost is made again from the file names. */
const VERSION_ID = /^(\d{13,})-(draft|export|saved|restore)$/;
export const isVersionId = (value: string) => VERSION_ID.test(value);

const MAX_LABEL = 200;

const versionsDir = (id: string) => path.join(projectDir(id), "versions");
const indexFile = (id: string) => path.join(versionsDir(id), "index.json");
const versionFile = (id: string, versionId: string) => path.join(versionsDir(id), `${versionId}.json.gz`);
const changesFile = (id: string, versionId: string) => path.join(versionsDir(id), `${versionId}.changes.gz`);

/** What the list says of a copy: its length and how many clips are in it, compound clips' contents included. */
function contentsOf(project: SerializedProject): Pick<ProjectVersion, "duration" | "clips"> {
	let clips = 0;
	for (const scene of Array.isArray(project.scenes) ? project.scenes : []) {
		for (const track of isRecord(scene) && isRecord(scene.tracks) ? Object.values(scene.tracks).flat() : []) {
			if (isRecord(track) && Array.isArray(track.elements)) clips += track.elements.length;
		}
	}
	const duration = project.metadata?.duration;
	return { duration: typeof duration === "number" && Number.isFinite(duration) ? duration : 0, clips };
}

async function readPacked(file: string): Promise<string | null> {
	if (!(await statFile(file))) return null;
	return (await unpack(await retryTransient(() => fs.readFile(file)))).toString("utf8");
}
const readCopy = (id: string, versionId: string) => readPacked(versionFile(id, versionId));

/** The list made again from the copies themselves, for an index that is lost or damaged. */
async function rebuildIndex(id: string): Promise<ProjectVersion[]> {
	const names = await fs.readdir(versionsDir(id)).catch(() => [] as string[]);
	const versions: ProjectVersion[] = [];
	for (const name of names) {
		const match = VERSION_ID.exec(name.replace(/\.json\.gz$/, ""));
		if (!match) continue;
		const text = await readCopy(id, match[0]).catch(() => null);
		if (!text) continue;
		try {
			versions.push({ id: match[0], at: new Date(Number(match[1])).toISOString(), kind: match[2] as VersionKind, ...contentsOf(JSON.parse(text)), revision: textRevision(text) });
		} catch {
			console.error(`Unreadable earlier version (${id}): ${name}`);
		}
	}
	return versions.sort((a, b) => b.at.localeCompare(a.at));
}

/** The versions kept of a project, the latest first. */
export async function listVersions(id: string): Promise<ProjectVersion[]> {
	// Only a damaged index is made again: one that cannot be read now still has the names the person gave.
	const index: unknown = await readJson(indexFile(id)).catch((error) => {
		if (error instanceof SyntaxError) return undefined;
		throw error;
	});
	if (!isRecord(index) || !Array.isArray(index.versions)) return rebuildIndex(id);
	return (index.versions as ProjectVersion[]).filter((version) => isRecord(version) && isVersionId(String(version.id)));
}

const dayOf = (at: string) => new Date(at).toDateString();

/**
 * Which versions stay. Those the person saved stay until they delete them. Of the others, the latest
 * LATEST_VERSIONS, and the last one of each of the EARLIER_DAYS days before those: an agent's many drafts
 * in one afternoon never push out yesterday.
 */
export function versionsToKeep(versions: readonly ProjectVersion[]): ProjectVersion[] {
	const automatic = versions.filter(({ kind }) => kind !== "saved");
	const kept = new Set(automatic.slice(0, LATEST_VERSIONS));
	const days = new Set([...kept].map(({ at }) => dayOf(at)));
	let earlier = 0;
	for (const version of automatic.slice(LATEST_VERSIONS)) {
		if (earlier === EARLIER_DAYS) break;
		if (days.has(dayOf(version.at))) continue;
		days.add(dayOf(version.at));
		kept.add(version);
		earlier++;
	}
	return versions.filter((version) => version.kind === "saved" || kept.has(version));
}

/** The list first, then the copies it no longer names: a stop in between leaves a file, never a dead entry. */
async function writeIndex(id: string, versions: ProjectVersion[], removed: readonly ProjectVersion[] = []): Promise<void> {
	await atomicWrite(indexFile(id), JSON.stringify({ versions }));
	for (const version of removed) {
		for (const file of [versionFile(id, version.id), ...(version.staged ? [changesFile(id, version.id)] : [])]) {
			await retryTransient(() => fs.rm(file, { force: true }))
				.catch((error) => console.error(`Could not delete an earlier version (${id}):`, error));
		}
	}
}

export function cleanVersionLabel(value: unknown): string | undefined {
	if (typeof value !== "string") return;
	// One line of text, as the list shows it.
	return value.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL) || undefined;
}

/** Which reason a copy shows when it was kept for two: the person's own name for it, then the export it was. */
const REASON_RANK: Record<VersionKind, number> = { restore: 0, draft: 0, export: 1, saved: 2 };

/**
 * Keeps the project as it is stored now; null when there is no such project. The same timeline is not
 * kept twice in a row: the latest version stays, and takes the new reason when that says more (see
 * REASON_RANK). `made` says whether a copy was added.
 */
export async function keepVersion(id: string, { kind, label, now = Date.now }: { kind: VersionKind; label?: string; now?: () => number }): Promise<{ version: ProjectVersion; made: boolean } | null> {
	return withProjectLock(id, async () => {
		const file = projectFile(id);
		if (!(await statFile(file))) return null;
		const text = await retryTransient(() => fs.readFile(file, "utf8"));
		const revision = textRevision(text);
		const versions = await listVersions(id);
		const name = cleanVersionLabel(label);
		const latest = versions[0];
		if (latest?.revision === revision && (await statFile(versionFile(id, latest.id)))) {
			if (REASON_RANK[kind] === 0 || REASON_RANK[kind] < REASON_RANK[latest.kind]) return { version: latest, made: false };
			// The draft it was kept for is undone, so its changes go.
			const { label: old, staged, draft: _draft, ...same } = latest;
			const shown = name ?? (latest.kind === kind ? old : undefined);
			// A new kind is a new id and file name: an index made again from the names still says it was saved,
			// and a draft that then drops the copy it made no longer drops this one.
			const version: ProjectVersion = { ...same, id: `${Date.parse(latest.at)}-${kind}`, kind, ...(shown && { label: shown }) };
			const renamed = version.id !== latest.id;
			if (renamed) await retryTransient(() => fs.copyFile(versionFile(id, latest.id), versionFile(id, version.id)));
			await writeIndex(id, [version, ...versions.slice(1)], renamed ? [latest] : []);
			if (staged && !renamed) await retryTransient(() => fs.rm(changesFile(id, latest.id), { force: true }));
			return { version, made: false };
		}
		// Two in one millisecond, or a clock set back, still sort and never share a file.
		const at = Math.max(now(), latest ? Date.parse(latest.at) + 1 : 0);
		const version: ProjectVersion = { id: `${at}-${kind}`, at: new Date(at).toISOString(), kind, ...(name && { label: name }), ...contentsOf(JSON.parse(text)), revision };
		await atomicWrite(versionFile(id, version.id), await pack(Buffer.from(text)), undefined, { sync: true });
		const all = [version, ...versions];
		const keep = versionsToKeep(all);
		await writeIndex(id, keep, all.filter((other) => !keep.includes(other)));
		return { version, made: true };
	});
}

/**
 * Keeps a version without ever stopping what it is kept for (an export on the server, a draft applied
 * there): a failure is written to the log.
 */
export async function keepVersionQuietly(id: string, options: { kind: VersionKind; label?: string }): Promise<{ version: ProjectVersion; made: boolean } | null> {
	try {
		return await keepVersion(id, options);
	} catch (error) {
		console.error(`Could not keep an earlier version (${id}):`, error);
		return null;
	}
}

/**
 * The project as a version holds it, to go back to; null when that version is gone. Media the version
 * uses that were removed from the project less than a day ago (kept for Undo) are put back first.
 */
export async function openVersion(id: string, versionId: string): Promise<SerializedProject | null> {
	return withProjectLock(id, async () => {
		const text = await readCopy(id, versionId);
		if (text === null) return null;
		const project: SerializedProject = JSON.parse(text);
		for (const mediaId of mediaRefsOf(project)) {
			await restoreKeptMedia(id, mediaId).catch((error) => console.error(`Could not put back media of an earlier version (${id}):`, error));
		}
		return project;
	});
}

/**
 * Notes on the version kept before an agent's draft that the draft was applied, `at` then, with `changes` changes.
 * `staged`: what it changed, when it staged edits for review (`notes`: their ids); kept as long as the version is.
 * False when that version is gone.
 */
export async function noteDraft(id: string, versionId: string, { at, changes, staged }: { at: string; changes: number; staged?: StagedDraft }): Promise<boolean> {
	return withProjectLock(id, async () => {
		const versions = await listVersions(id);
		if (!versions.some((version) => version.id === versionId)) return false;
		if (staged) await atomicWrite(changesFile(id, versionId), await pack(Buffer.from(staged.changes)));
		await writeIndex(id, versions.map((version) => (version.id === versionId ? { ...version, draft: { at, changes }, ...(staged && { staged: staged.notes }) } : version)));
		return true;
	});
}

/** The project from before the draft that staged this note's edit, and the draft's changes; null when they are not kept (any more). */
export async function openStagedDraft(id: string, noteId: string): Promise<{ project: SerializedProject; changes: string } | null> {
	return withProjectLock(id, async () => {
		const version = (await listVersions(id)).find(({ staged }) => Array.isArray(staged) && staged.includes(noteId));
		if (!version) return null;
		const [project, changes] = [await readCopy(id, version.id), await readPacked(changesFile(id, version.id))];
		return project === null || changes === null ? null : { project: JSON.parse(project), changes };
	});
}

/** The project as a version holds it, only to look at: nothing of the project changes (see `openVersion`). */
export async function readVersion(id: string, versionId: string): Promise<SerializedProject | null> {
	const text = await withProjectLock(id, () => readCopy(id, versionId));
	return text === null ? null : JSON.parse(text);
}

/** Deletes a version; false when it is gone already. */
export async function deleteVersion(id: string, versionId: string): Promise<boolean> {
	return withProjectLock(id, async () => {
		const versions = await listVersions(id);
		const version = versions.find((other) => other.id === versionId);
		if (!version) return false;
		await writeIndex(id, versions.filter((other) => other !== version), [version]);
		return true;
	});
}
