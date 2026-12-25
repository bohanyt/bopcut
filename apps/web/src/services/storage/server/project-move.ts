// Copying or moving a project from one data folder (BOPENCUT_DATA) to another: its folder (timeline,
// media, words, op log, summary, thumbnail), its archived state, and, when the agent workspaces differ,
// its script, brief and clean-takes plan. The copy is written beside the target's projects under a
// temporary name, checked file by file against the source (and every media the timeline uses must be
// there), and only then renamed into place. A move then retires the source the way deleting does: a
// `deleted` marker first (so a tab still open on the old server cannot write it back), then the folder
// into the source's trash. Nothing is ever overwritten: a project already in the target is refused.
// Scrub proxies are a cache and are made again where the project is opened.
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { renameWithRetry } from "./files";

const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;
/** Agent workspace files kept per project (relative to the workspace, `{id}` replaced). */
export const WORKSPACE_PROJECT_FILES = ["scripts/{id}.txt", "scripts/{id}.md", "briefs/{id}.json", "clean-takes/{id}.json"] as const;

export type ProjectMoveReport = {
	id: string;
	name: string;
	/** Files and bytes copied with the project's folder. */
	files: number;
	bytes: number;
	/** Media files the timeline uses, all present in the copy. */
	media: number;
	archived: boolean;
	/** Workspace files copied (relative paths). */
	workspaceFiles: string[];
	target: string;
	/** For a move: where the source folder went (its data folder's trash). */
	retired?: string;
};

async function listFiles(root: string, base = root): Promise<Map<string, number>> {
	const files = new Map<string, number>();
	for (const entry of await fs.readdir(root, { withFileTypes: true })) {
		const full = path.join(root, entry.name);
		if (entry.isSymbolicLink()) throw new Error(`a project folder must not contain links: ${path.relative(base, full)}`);
		if (entry.isDirectory()) for (const [file, size] of await listFiles(full, base)) files.set(file, size);
		else if (entry.isFile()) files.set(path.relative(base, full).split(path.sep).join("/"), (await fs.stat(full)).size);
	}
	return files;
}

/** Media ids the timeline uses (every `mediaId` in project.json). */
export function usedMediaIds(project: unknown): Set<string> {
	const ids = new Set<string>();
	JSON.stringify(project, (key, value) => {
		if (key === "mediaId" && typeof value === "string" && value) ids.add(value);
		return value;
	});
	return ids;
}

async function readArchive(data: string): Promise<string[]> {
	const value = JSON.parse(await fs.readFile(path.join(data, "archived-projects.json"), "utf8").catch(() => "null"));
	return Array.isArray(value?.ids) ? value.ids.filter((id: unknown): id is string => typeof id === "string" && PROJECT_ID.test(id)) : [];
}

async function writeAtomic(file: string, text: string): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${randomUUID()}.tmp`;
	await fs.writeFile(temp, text);
	await renameWithRetry(temp, file);
}

/** Copies (or, with `move`, moves) project `id` from data folder `from` to data folder `to`. */
export async function copyProjectBetween({ from, to, id, move = false, workspaceFrom, workspaceTo, now = Date.now }: {
	from: string; to: string; id: string; move?: boolean;
	/** The agent workspaces of the two servers; their per-project files are copied when they differ. */
	workspaceFrom?: string; workspaceTo?: string;
	now?: () => number;
}): Promise<ProjectMoveReport> {
	if (!PROJECT_ID.test(id)) throw new Error(`not a project id: ${id}`);
	const [fromReal, toReal] = await Promise.all([fs.realpath(from), fs.mkdir(to, { recursive: true }).then(() => fs.realpath(to))]);
	if (fromReal === toReal) throw new Error("the source and target data folders are the same folder");
	const source = path.join(fromReal, "projects", id);
	const target = path.join(toReal, "projects", id);
	const project = JSON.parse(await fs.readFile(path.join(source, "project.json"), "utf8").catch(() => {
		throw new Error(`no project ${id} in ${from}`);
	}));
	if (project?.metadata?.id !== undefined && project.metadata.id !== id) throw new Error(`project.json in ${id} belongs to ${project.metadata.id}`);
	if (await fs.stat(target).then(() => true, () => false)) throw new Error(`the target already has project ${id}; nothing was copied`);

	const files = await listFiles(source);
	const media = usedMediaIds(project);
	const mediaFiles = new Set([...files.keys()].filter((file) => file.startsWith("media/") && !file.slice(6).includes("/")).map((file) => file.slice(6).replace(/\.[^.]+$/, "")));
	const missing = [...media].filter((mediaId) => !mediaFiles.has(mediaId));
	if (missing.length) throw new Error(`the source is missing media the timeline uses (${missing.join(", ")}); nothing was copied`);

	const staging = path.join(toReal, "projects", `.${id}.copying-${randomUUID()}`);
	await fs.mkdir(path.dirname(staging), { recursive: true });
	try {
		await fs.cp(source, staging, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
		// Every file arrived whole.
		const copied = await listFiles(staging);
		for (const [file, size] of files) {
			if (copied.get(file) !== size) throw new Error(`the copy of ${file} is incomplete (${copied.get(file) ?? "missing"} of ${size} bytes)`);
		}
		JSON.parse(await fs.readFile(path.join(staging, "project.json"), "utf8"));
		await renameWithRetry(staging, target);
	} catch (error) {
		await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
		throw error;
	}

	const archived = (await readArchive(fromReal)).includes(id);
	if (archived) {
		const list = new Set(await readArchive(toReal));
		list.add(id);
		await writeAtomic(path.join(toReal, "archived-projects.json"), JSON.stringify({ ids: [...list] }));
	}

	const workspaceFiles: string[] = [];
	if (workspaceFrom && workspaceTo && path.resolve(workspaceFrom) !== path.resolve(workspaceTo)) {
		for (const pattern of WORKSPACE_PROJECT_FILES) {
			const relative = pattern.replace("{id}", id);
			const there = path.join(workspaceTo, relative);
			if (await fs.stat(there).then(() => true, () => false)) continue;
			const text = await fs.readFile(path.join(workspaceFrom, relative)).catch(() => null);
			if (text === null) continue;
			await fs.mkdir(path.dirname(there), { recursive: true });
			await fs.writeFile(there, text);
			workspaceFiles.push(relative);
		}
	}

	const report: ProjectMoveReport = {
		id, name: typeof project?.metadata?.name === "string" ? project.metadata.name : id,
		files: files.size, bytes: [...files.values()].reduce((sum, size) => sum + size, 0), media: media.size,
		archived, workspaceFiles, target,
	};
	if (!move) return report;

	// As deleting does: the marker first, then the folder into the trash in one step.
	const marker = path.join(fromReal, "migrated", `${id}.json`);
	const previous = await fs.readFile(marker, "utf8").catch(() => null);
	await writeAtomic(marker, JSON.stringify({ deleted: true }));
	const retired = path.join(fromReal, "trash", `${id}-${now()}`);
	try {
		await fs.mkdir(path.dirname(retired), { recursive: true });
		await renameWithRetry(source, retired);
	} catch (error) {
		await (previous === null ? fs.rm(marker, { force: true }) : writeAtomic(marker, previous)).catch(() => {});
		throw new Error(`copied to the target, but the source could not be retired (${(error as Error).message}); it is still in place`);
	}
	if (archived) {
		const list = (await readArchive(fromReal)).filter((other) => other !== id);
		await writeAtomic(path.join(fromReal, "archived-projects.json"), JSON.stringify({ ids: list }));
	}
	return { ...report, retired };
}
