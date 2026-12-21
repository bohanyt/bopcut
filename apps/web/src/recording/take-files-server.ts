// The takes of a project as files: a zip for the person (the recorder's menu), a folder in the agent workspace for an
// agent (CLI `save-takes`, MCP `save_takes`). The recordings are copied as they are; nothing in the project changes.
import { promises as fs } from "node:fs";
import path from "node:path";
import { safeName } from "@/agent/export";
import { readProjectScript } from "@/agent/script-server";
import { scriptLines } from "@/agent/script-lines";
import { atomicWrite, projectDir, readJson, safeId } from "@/services/storage/server/files";
import { projectFile } from "@/services/storage/server/projects";
import { zipSize, zipStream, type ZipEntry } from "@/services/storage/server/zip";
import type { SerializedProject } from "@/services/storage/types";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { planTakeFiles, type TakeClip, type TakeList, type TakeMedia } from "./take-files";

export class TakeFilesError extends Error {
	constructor(message: string, readonly status = 404) {
		super(message);
	}
}

const LIST = "takes.json";

async function readMedia(id: string): Promise<(TakeMedia & { file: string })[]> {
	const media = path.join(projectDir(id), "media"), details = path.join(media, "_metadata");
	const names = (await fs.readdir(details).catch(() => [] as string[])).filter((name) => /^[a-zA-Z0-9_-]{1,128}\.json$/.test(name));
	const read = await Promise.all(names.map(async (entry) => {
		const mediaId = entry.slice(0, -5);
		const stored = await readJson(path.join(details, entry)).catch(() => null);
		if (stored?.type !== "audio" || typeof stored.diskFile !== "string" || !new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(stored.diskFile)) return [];
		return [{
			id: mediaId, name: String(stored.name ?? stored.fileName ?? mediaId), extension: path.extname(stored.diskFile),
			seconds: typeof stored.duration === "number" && Number.isFinite(stored.duration) ? stored.duration : null, file: path.join(media, stored.diskFile),
		}];
	}));
	return read.flat();
}

/** The clips that play each recording, on the first of the scenes (the main one first) that has it. */
function clipsOf(project: SerializedProject): TakeClip[] {
	const placed = new Set<string>();
	return [...project.scenes].sort((a, b) => Number(b.isMain) - Number(a.isMain)).flatMap((scene) => {
		const clips = (scene.tracks?.audio ?? []).flatMap((track) => track.elements.flatMap((clip): TakeClip[] => {
			if (clip.type !== "audio" || !("mediaId" in clip) || !clip.mediaId || placed.has(clip.mediaId)) return [];
			const speed = clip.retime?.rate;
			return [{
				mediaId: clip.mediaId, at: clip.startTime / TICKS_PER_SECOND, duration: clip.duration / TICKS_PER_SECOND, from: clip.trimStart / TICKS_PER_SECOND,
				...(speed !== undefined && speed !== 1 && { speed }),
			}];
		}));
		for (const { mediaId } of clips) placed.add(mediaId);
		return clips;
	});
}

/** What would be saved, and which stored file each take is. */
async function readTakes({ workspace, projectId }: { workspace: string; projectId: string }) {
	const id = safeId(projectId);
	const project: SerializedProject | null = await readJson(projectFile(id));
	if (!project) throw new TakeFilesError("No such project.");
	const media = await readMedia(id);
	const script = await readProjectScript(workspace, id);
	const { takes, missing } = planTakeFiles({ lines: script === null ? [] : scriptLines(script), media, clips: clipsOf(project) });
	if (!takes.length) throw new TakeFilesError("This project has no takes yet: they are recorded with the microphone on the timeline toolbar (Shift+R).");
	const name = project.metadata.name || id;
	const list: TakeList = { version: 1, project: { id, name }, takes: takes.map(({ mediaId: _mediaId, ...take }) => take), missing };
	const source = new Map(media.map((item) => [item.id, item.file]));
	return { name, list, files: takes.map(({ file, mediaId }) => ({ as: file, from: source.get(mediaId)! })) };
}

const listBytes = (list: TakeList) => new TextEncoder().encode(`${JSON.stringify(list, null, "\t")}\n`);

/** The takes and their list as one zip, named after the project. */
export async function takesZip(where: { workspace: string; projectId: string }): Promise<{ fileName: string; size: number; stream: ReadableStream<Uint8Array> }> {
	const { name, list, files } = await readTakes(where);
	const entries: ZipEntry[] = [{ path: LIST, bytes: listBytes(list) }];
	for (const { as, from } of files) entries.push({ path: as, file: from, size: (await fs.stat(from)).size });
	return { fileName: `${safeName(`${name} takes`)}.zip`, size: zipSize(entries), stream: zipStream(entries) };
}

/** Writes the takes and their list to `takes/<projectId>/` in the agent workspace. What the last call wrote and this one does not is removed. */
export async function saveTakes(where: { workspace: string; projectId: string }): Promise<{ folder: string } & Omit<TakeList, "version" | "project">> {
	const { list, files } = await readTakes(where);
	const folder = path.join(where.workspace, "takes", list.project.id);
	await fs.mkdir(folder, { recursive: true });
	const before: TakeList | null = await readJson(path.join(folder, LIST)).catch(() => null);
	const written = new Set(files.map(({ as }) => as));
	for (const { as, from } of files) {
		const partial = path.join(folder, `${as}.part`);
		await fs.copyFile(from, partial);
		await fs.rename(partial, path.join(folder, as));
	}
	for (const old of Array.isArray(before?.takes) ? before.takes : []) {
		if (typeof old?.file === "string" && old.file === path.basename(old.file) && !written.has(old.file)) await fs.rm(path.join(folder, old.file), { force: true });
	}
	await atomicWrite(path.join(folder, LIST), listBytes(list));
	return { folder, takes: list.takes, missing: list.missing };
}
