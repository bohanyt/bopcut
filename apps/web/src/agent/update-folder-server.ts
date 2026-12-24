// Updates a project from a folder under AGENT_FILES_ROOT (CLI `update-project`, MCP `update_project`): the files that
// changed take the place of the project's files of the same name in every clip, as a draft of `replace-media` ops
// (so with the editor open or closed, and with Undo). Files that did not change are left alone, and what was
// recorded in the editor is never replaced.
import { promises as fs } from "node:fs";
import path from "node:path";
import { filesInFolder } from "@/candidates/find-media";
import { isImportedFile } from "@/media/imported-file";
import { getMediaTypeFromFile, isBuildingFile, isModelFile } from "@/media/media-utils";
import { isTake, planTakeFiles } from "@/recording/take-files";
import { safeId } from "@/services/storage/server/files";
import { usedMediaIds } from "@/services/storage/server/project-move";
import { storedMedia } from "@/services/storage/server/stored-media";
import { syncSnapshot } from "@/sync/op-log-server";
import type { TScene } from "@/timeline";
import { getUserScenes } from "@/timeline/compound";
import { isMediaClip } from "@/timeline/replace-media";
import type { AgentAsset } from "./elements";
import { type DraftContext, submitDraft } from "./mcp-drafts";
import { getReachableScenes } from "./scene-graph";
import { duplicateCodesError, scriptLines } from "./script-lines";
import { MAX_SCRIPT_BYTES, readProjectScript, writeProjectScript } from "./script-server";
import { changeScript, matchFolder } from "./update-folder";

/** The folder's script, beside its media: `script.txt` (or `.md`, or `naskah`). */
const SCRIPT = /^(script|naskah)\.(txt|md)$/i;
const COMPARE_BYTES = 1 << 20;

export type FolderUpdate = {
	folder: string;
	/** Files that took the place of the project's; with `check`, that would. `fits`: a clip that had to move its trim or get shorter for the new file. */
	replaced: { file: string; name: string; clips?: number; fits?: string[] }[];
	/** The same as in the project, byte for byte. */
	unchanged: string[];
	/** Not in the project (or in no clip): placing them is a draft of its own. */
	added: string[];
	/** Several files of the project have this name, and which one is meant cannot be told. */
	unsure: string[];
	failed: { file: string; error: string }[];
	/** Recordings made in the editor, all kept as they are. */
	recordings: number;
	script?: { file: string; state: "same" | "updated" | "kept"; lines?: string[]; note?: string };
	/** A draft no editor has applied yet: its files are not replaced until then. */
	waiting?: { rev: string; files: string[]; message: string };
	/** The person is asked about the change first (their Review setting). */
	staged?: unknown;
	notes?: string[];
};

/** The media each Mix shows in its clips (compounds included), the main one first; a scene of two Mixes counts for the first. */
function mediaPerMix(scenes: TScene[]): { sceneId: string; media: Set<string> }[] {
	const seen = new Set<string>();
	return getUserScenes({ scenes }).sort((a, b) => Number(b.isMain) - Number(a.isMain)).map((mix) => {
		const media = new Set<string>();
		for (const scene of getReachableScenes(scenes, mix.id)) {
			if (seen.has(scene.id)) continue;
			seen.add(scene.id);
			for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
				for (const element of track.elements) if (isMediaClip(element)) media.add(element.mediaId);
			}
		}
		return { sceneId: mix.id, media };
	});
}

async function sameBytes(a: string, b: string, signal: AbortSignal): Promise<boolean> {
	const [one, two] = await Promise.all([fs.open(a, "r"), fs.open(b, "r").catch(() => null)]);
	try {
		if (!two || (await one.stat()).size !== (await two.stat()).size) return false;
		const left = Buffer.allocUnsafe(COMPARE_BYTES), right = Buffer.allocUnsafe(COMPARE_BYTES);
		for (let at = 0; ;) {
			signal.throwIfAborted();
			const [{ bytesRead }, other] = await Promise.all([one.read(left, 0, COMPARE_BYTES, at), two.read(right, 0, COMPARE_BYTES, at)]);
			if (bytesRead !== other.bytesRead || left.compare(right, 0, bytesRead, 0, bytesRead) !== 0) return false;
			if (!bytesRead) return true;
			at += bytesRead;
		}
	} finally {
		await Promise.all([one.close(), two?.close()]);
	}
}

type Stored = Awaited<ReturnType<typeof storedMedia>>[number];

/** Whether the project's file is this one: the same bytes, or, for a file converted as it came in (a HEIC, an old video), made from it. */
async function isSameFile(file: string, known: Stored, signal: AbortSignal): Promise<boolean> {
	const { importedFrom } = known.stored;
	if (isImportedFile(importedFrom)) {
		const [stat, kept] = await Promise.all([fs.stat(file), fs.stat(known.file).catch(() => null)]);
		if (kept && kept.size !== importedFrom.size) return stat.size === importedFrom.size && Math.floor(stat.mtimeMs) === importedFrom.lastModified;
	}
	return sameBytes(file, known.file, signal);
}

const text = (value: unknown) => typeof value === "string" && value ? [value] : [];
const errorOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function updateFromFolder({ projectId, folder, check = false, filesRoot, context, stage = () => {} }: {
	projectId: string; folder: string;
	/** Only says what it would do. */
	check?: boolean;
	filesRoot: string; context: DraftContext;
	stage?: (text: string) => void;
}): Promise<FolderUpdate> {
	const id = safeId(projectId), { workspace, signal } = context;
	const project = await syncSnapshot(id);
	if (!project) throw new Error("Project was not found on disk. Pass a projectId from list_projects.");
	stage("comparing the folder with the project");
	const found = await filesInFolder({ filesRoot, workspace, folder, typeOf: (name) => SCRIPT.test(name) ? "script" as const : name.toLowerCase() === "draft.json" ? "draft" as const : getMediaTypeFromFile({ file: { name, type: "" } as File }) });
	const inFolder = (file: string) => path.relative(found.start, path.join(found.root, file)).split(path.sep).join("/");
	if (found.truncated) throw new Error(`${folder} has too many files. Pass the folder with this project's files.`);

	const media = await storedMedia(id), mixes = mediaPerMix(project.scenes);
	const nameOf = ({ stored }: Stored) => String(stored.name ?? stored.fileName ?? "");
	const takes = media.filter((item) => item.stored.type === "audio" && [nameOf(item), ...text(item.stored.fileName)].some(isTake));
	const recorded = new Set(takes.map(({ mediaId }) => mediaId));
	const used = usedMediaIds(project.scenes), byId = new Map(media.map((item) => [item.mediaId, item]));
	const takeFiles = new Set(takes.flatMap((item) => [nameOf(item), ...text(item.stored.fileName)]).map((name) => name.toLowerCase().replace(/\.wav$/, "")));
	const all = found.files.filter(({ type }) => type !== "script" && type !== "draft").map(({ path }) => path).sort();
	const asTake = all.filter((file) => takeFiles.has(path.posix.basename(file).toLowerCase().replace(/\.wav$/, "")));
	const files = all.filter((file) => !asTake.includes(file));
	const { pairs, unsure, added } = matchFolder({
		files,
		known: media.filter(({ mediaId }) => used.has(mediaId) && !recorded.has(mediaId)).map(({ mediaId, stored }) => ({
			id: mediaId, names: [...text(stored.fileName), ...(isImportedFile(stored.importedFrom) ? [stored.importedFrom.name] : [])],
		})),
	});

	const update: FolderUpdate = { folder, replaced: [], unchanged: [], added: added.filter((file) => !/\.json$/i.test(file)).map(inFolder), unsure: [], failed: [], recordings: takes.length };
	const same = (file: string, mediaId: string) => isSameFile(path.join(found.root, file), byId.get(mediaId)!, signal);
	const changed: { file: string; mediaId: string; asset: AgentAsset }[] = [];
	for (const { file, id: mediaId } of pairs) {
		if (await same(file, mediaId)) { update.unchanged.push(inFolder(file)); continue; }
		if (!mixes.some((mix) => mix.media.has(mediaId))) {
			update.failed.push({ file: inFolder(file), error: "The project uses this file in an effect, not in a clip: choose the new file there in the editor." });
			continue;
		}
		const known = byId.get(mediaId)!;
		const type = isModelFile({ name: file }) || isBuildingFile({ name: file }) ? "model" : getMediaTypeFromFile({ file: { name: file, type: "" } as File })!;
		changed.push({ file, mediaId, asset: { path: file, type, name: nameOf(known) || path.posix.basename(file) } });
	}
	for (const { file, ids } of unsure) {
		let known = false;
		for (const mediaId of ids) known ||= await same(file, mediaId);
		update[known ? "unchanged" : "unsure"].push(inFolder(file));
	}

	const script = found.files.find(({ path: file, type }) => type === "script" && !inFolder(file).includes("/"));
	if (script) update.script = await updateScript({ file: path.join(found.root, script.path), name: inFolder(script.path), workspace, id, check, takes: takes.map((item) => ({ id: item.mediaId, name: nameOf(item) })) });
	const notes = asTake.map((file) => `${inFolder(file)} has the name of a recording made in the editor, which stays as it is.`);
	if (found.files.some(({ type }) => type === "draft")) notes.push("draft.json is not applied: a second run would add its clips again. Send what should change on the timeline with submit_draft.");
	if (notes.length) update.notes = notes;

	if (check) {
		update.replaced = changed.map(({ file, asset }) => ({ file: inFolder(file), name: asset.name }));
		return update;
	}
	const done = new Map<string, FolderUpdate["replaced"][number]>();
	for (const { sceneId, media: shown } of mixes) {
		const mine = changed.filter(({ mediaId }) => shown.has(mediaId));
		if (!mine.length) continue;
		stage(`replacing ${mine.length} ${mine.length === 1 ? "file" : "files"}`);
		const { value } = await submitDraft({ label: `Update from ${path.basename(found.start)}`.slice(0, 200), sceneId, ops: mine.map(({ mediaId, asset }) => ({ op: "replace-media", mediaId, asset })) }, id, context);
		if (value.answered !== true) {
			update.waiting = { rev: String(value.rev), files: mine.map(({ file }) => inFolder(file)), message: String(value.message) };
			break;
		}
		const result = value.result as { error?: unknown; staged?: unknown; results?: { ok?: boolean; error?: unknown; elements?: unknown[]; fits?: string[] }[] };
		if (result.staged) update.staged = result.staged;
		mine.forEach(({ file, asset }, index) => {
			const op = result.results?.[index], name = inFolder(file);
			if (value.applied !== true || !op?.ok) {
				update.failed.push({ file: name, error: errorOf(op?.error ?? result.error ?? "not applied") });
				return;
			}
			const entry = done.get(name) ?? { file: name, name: asset.name, clips: 0 };
			entry.clips = (entry.clips ?? 0) + (op.elements?.length ?? 1);
			const moved = op.fits?.filter((fit) => fit !== "kept") ?? [];
			if (moved.length) entry.fits = [...(entry.fits ?? []), ...moved];
			done.set(name, entry);
		});
	}
	update.replaced = [...done.values()];
	return update;
}

async function updateScript({ file, name, workspace, id, check, takes }: { file: string; name: string; workspace: string; id: string; check: boolean; takes: { id: string; name: string }[] }): Promise<FolderUpdate["script"]> {
	const kept = (note: string, lines?: string[]) => ({ file: name, state: "kept" as const, ...(lines && { lines }), note });
	if ((await fs.stat(file)).size > MAX_SCRIPT_BYTES) return kept("It is too long for a script.");
	const next = await fs.readFile(file, "utf8"), now = await readProjectScript(workspace, id);
	const duplicates = duplicateCodesError(next);
	if (duplicates) return kept(duplicates);
	const { takes: said } = planTakeFiles({ lines: scriptLines(now ?? ""), media: takes.map((take) => ({ ...take, seconds: null, extension: ".wav" })), clips: [] });
	const change = changeScript({ now, next, recorded: new Set(said.flatMap(({ lines }) => lines)) });
	if (change.state === "kept") return kept("These lines are recorded and say something else in the folder's script, so the project keeps its script. Ask the person, then send the new one with set_script.", change.recorded);
	if (change.state === "same") return { file: name, state: "same" };
	if (!check) await writeProjectScript(workspace, id, next);
	return { file: name, state: "updated", lines: change.lines };
}
