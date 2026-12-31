import { promises as fs, type Stats } from "node:fs";
import { isProjectMode } from "@/project/types";
import path from "node:path";
import type { ProjectNavigation, ProjectSummary, SerializedProject } from "../types";
import { isRecord } from "../migrations/transformers/utils";
import { atomicWrite, projectDir, readJson, retryTransient, revision, statFile, textRevision, withProjectLock } from "./files";
import { elementMediaIds } from "@/timeline/element-media";

export const projectFile = (id: string) => path.join(projectDir(id), "project.json");
const summaryFile = (id: string) => path.join(projectDir(id), "summary.json");
const navigationFile = (id: string) => path.join(projectDir(id), "navigation.json");
const thumbnailFile = (id: string) => path.join(projectDir(id), "thumbnail");
const thumbnailUrl = (id: string) => `/api/storage/projects/${id}/thumbnail`;

function inlineThumbnail(value: unknown) {
	return typeof value === "string"
		? /^data:(image\/(?:png|jpeg|webp));base64,/.exec(value)
		: null;
}

function storedThumbnail(value: unknown): string | undefined {
	if (typeof value !== "string" || /^data:/i.test(value) || value.startsWith("/api/storage/projects/")) return;
	return value;
}

async function preserveInlineThumbnail(id: string, thumbnail: string | undefined) {
	const inline = inlineThumbnail(thumbnail);
	if (!inline || !thumbnail || await statFile(thumbnailFile(id))) return;
	await atomicWrite(thumbnailFile(id), Buffer.from(thumbnail.slice(inline[0].length), "base64"));
}

function summarize(id: string, project: SerializedProject | null): ProjectSummary | null {
	if (project?.metadata?.id !== id || typeof project.metadata.name !== "string") return null;
	const { name, duration, createdAt, updatedAt, thumbnail, mode } = project.metadata;
	return {
		version: project.version,
		metadata: {
			id, name, duration: Number.isFinite(duration) ? duration : legacyDuration(project), createdAt, updatedAt,
			...(isProjectMode(mode) && { mode }),
			...(has3dScene(project.scenes) && { has3dScene: true as const }),
			thumbnail: inlineThumbnail(thumbnail) ? thumbnailUrl(id) : storedThumbnail(thumbnail),
		},
	};
}

/** Whether a 3D scene is on one of the timelines. One whose clip was deleted stays in the file, out of use. */
function has3dScene(stored: unknown): boolean {
	const scenes = Array.isArray(stored) ? stored.filter(isRecord) : [];
	const used = new Set(scenes.filter(({ kind }) => kind !== "compound"));
	// Those that are added on the way are looked through too.
	for (const scene of used) {
		if (scene.space === "3d") return true;
		if (!isRecord(scene.tracks)) continue;
		for (const track of Object.values(scene.tracks).flat()) {
			if (!isRecord(track) || !Array.isArray(track.elements)) continue;
			for (const element of track.elements) {
				const nested = isRecord(element) && typeof element.sceneId === "string" && scenes.find(({ id }) => id === element.sceneId);
				if (nested) used.add(nested);
			}
		}
	}
	return false;
}

function legacyDuration(project: SerializedProject): number {
	const scenes = Array.isArray(project.scenes) ? project.scenes.filter(isRecord) : [];
	const tracks = (scenes.find((scene) => scene.isMain) ?? scenes[0])?.tracks;
	if (!isRecord(tracks)) return 0;
	const ordered: unknown[] = Array.isArray(tracks.overlay) && Array.isArray(tracks.audio)
		? [tracks.main, ...tracks.overlay, ...tracks.audio]
		: Object.values(tracks);
	let duration = 0;
	for (const track of ordered) {
		if (!isRecord(track) || !Array.isArray(track.elements)) continue;
		for (const element of track.elements) {
			if (!isRecord(element) || typeof element.startTime !== "number" || typeof element.duration !== "number") continue;
			const end = element.startTime + element.duration;
			if (Number.isFinite(end)) duration = Math.max(duration, end);
		}
	}
	return duration;
}

function* storedMediaRefs(project: unknown): Generator<string> {
	if (!isRecord(project)) return;
	const scenes = Array.isArray(project.scenes) ? project.scenes : [project];
	for (const scene of scenes) {
		if (!isRecord(scene) || !isRecord(scene.tracks)) continue;
		for (const track of Object.values(scene.tracks).flat()) {
			if (!isRecord(track) || !Array.isArray(track.elements)) continue;
			for (const element of track.elements) {
				if (!isRecord(element)) continue;
				for (const mediaId of elementMediaIds(element)) if (/^[a-zA-Z0-9_-]{1,128}$/.test(mediaId)) yield mediaId;
			}
		}
	}
}

/** The ids of the media a stored project's timelines use. */
export const mediaRefsOf = (project: unknown): Set<string> => new Set(storedMediaRefs(project));

export async function readProjectMediaRefs(id: string): Promise<Set<string>> {
	return mediaRefsOf(await readJson(projectFile(id)));
}

/** Check the saved timeline under the same lock as project writes. */
export async function projectUsesMedia(id: string, mediaId: string): Promise<boolean> {
	for (const savedId of storedMediaRefs(await readJson(projectFile(id)))) {
		if (savedId === mediaId) return true;
	}
	return false;
}

async function preserveMediaEligibility(id: string, current: SerializedProject, next: SerializedProject) {
	const retained = new Set(storedMediaRefs(next));
	for (const mediaId of new Set(storedMediaRefs(current))) {
		if (retained.has(mediaId)) continue;
		const file = path.join(projectDir(id), "media", "_metadata", `${mediaId}.json`);
		const media = await readJson(file);
		if (media?.staged !== true) continue;
		delete media.staged;
		await atomicWrite(file, JSON.stringify(media), undefined, { sync: true });
	}
}

function stamp(stat: Stats) {
	return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.birthtimeMs}`;
}

/** The same file before and after a rename (which may change only its ctime). */
const sameFile = (a: Stats, b: Stats) =>
	a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.birthtimeMs === b.birthtimeMs;

/** Goes up when summaries say more than before: those kept by an older version are made again. 2: 3D scenes. */
const SUMMARY_FORMAT = 2;
type SummaryCache = { stamp: string; format?: number; summary: ProjectSummary | null };

/** Whether a kept summary still says what the project's file does. */
const isFresh = (cached: SummaryCache | null, stat: Stats): cached is SummaryCache => cached?.stamp === stamp(stat) && cached.format === SUMMARY_FORMAT;

async function cacheSummary(id: string, stat: Stats, summary: ProjectSummary | null) {
	try {
		await atomicWrite(summaryFile(id), JSON.stringify({ stamp: stamp(stat), format: SUMMARY_FORMAT, summary }));
	} catch (error) {
		// The project is authoritative. Recover a missing or stale summary on the next listing.
		console.error(`Could not cache project summary (${id}):`, error);
	}
}

/** What was last known of a project, whether or not its file still says so. */
export const cachedSummary = async (id: string): Promise<ProjectSummary | null> =>
	((await readJson(summaryFile(id)).catch(() => null)) as SummaryCache | null)?.summary ?? null;

export async function readProjectSummary(id: string): Promise<ProjectSummary | null> {
	const stat = await statFile(projectFile(id));
	if (!stat) return null;
	const cached: SummaryCache | null = await readJson(summaryFile(id)).catch(() => null);
	const summary = isFresh(cached, stat)
		? cached.summary
		: await withProjectLock(id, async () => {
			const current = await statFile(projectFile(id));
			if (!current) return null;
			const fresh: SummaryCache | null = await readJson(summaryFile(id)).catch(() => null);
			if (isFresh(fresh, current)) return fresh.summary;
			const project: SerializedProject | null = await readJson(projectFile(id));
			const summary = summarize(id, project);
			await preserveInlineThumbnail(id, project?.metadata?.thumbnail);
			await cacheSummary(id, current, summary);
			return summary;
		});
	if (!summary) return null;
	if (await statFile(thumbnailFile(id))) summary.metadata.thumbnail = thumbnailUrl(id);
	return summary;
}

/**
 * The revision of each project's file as this server last wrote or hashed it, by the file's stamp: a save
 * checks a tab's revision against the file it replaces without stringifying and hashing all of it again.
 * Any other change to the file (another program, a copy put back) changes its stamp, so it is hashed anew.
 */
const knownRevisions = ((globalThis as { __bopcutProjectRevisions?: Map<string, { stamp: string; revision: string }> })
	.__bopcutProjectRevisions ??= new Map());

/** The stored project and its revision; null when there is none. */
export async function readStoredProject(id: string): Promise<{ project: SerializedProject; revision: string } | null> {
	const file = projectFile(id);
	const before = await statFile(file);
	const project: SerializedProject | null = await readJson(file);
	if (!project) return null;
	// The stamp holds for what was read only if the file did not change while it was read.
	const after = before && (await statFile(file));
	const steady = before && after && stamp(before) === stamp(after) ? stamp(after) : null;
	const known = knownRevisions.get(id);
	if (steady && known?.stamp === steady) return { project, revision: known.revision };
	const hashed = revision(project);
	if (steady) knownRevisions.set(id, { stamp: steady, revision: hashed });
	return { project, revision: hashed };
}

/** The revision of the stored project, without reading it when this server wrote or hashed that very file; null when there is none. */
export async function storedRevision(id: string): Promise<string | null> {
	const stat = await statFile(projectFile(id));
	const known = knownRevisions.get(id);
	if (stat && known?.stamp === stamp(stat)) return known.revision;
	return stat ? (await readStoredProject(id))?.revision ?? null : null;
}

export async function readProject(id: string) {
	const stored = await readStoredProject(id);
	if (!stored) return null;
	const { project } = stored;
	const [navigation, thumbnail] = await Promise.all([
		readJson(navigationFile(id)).catch((error) => {
			console.error(`Unreadable project navigation (${id}):`, error);
			return null;
		}),
		statFile(thumbnailFile(id)),
	]);
	const { metadata } = project;
	return {
		etag: stored.revision,
		value: {
			...project,
			navigation: navigation ?? undefined,
			metadata: metadata && {
				...metadata,
				thumbnail: thumbnail || inlineThumbnail(metadata.thumbnail)
					? thumbnailUrl(id)
					: storedThumbnail(metadata.thumbnail),
			},
		},
	};
}

/** Equal as JSON: the same keys (a key holding undefined counts as absent) and values, in any key order. */
function sameJson(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		return a.every((value, index) => sameJson(value, b[index]));
	}
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	const keys = Object.keys(left).filter((key) => left[key] !== undefined);
	return keys.length === Object.keys(right).filter((key) => right[key] !== undefined).length &&
		keys.every((key) => sameJson(left[key], right[key]));
}

/**
 * Whether writing `value` over `current` changes nothing but the project's name or mode (and when it was
 * changed), as a rename or a change of mode from the project list does: compared as `writeProject` stores it.
 */
export function onlyNameChanged(value: SerializedProject, current: SerializedProject): boolean {
	const { navigation: _navigation, ...next } = value;
	const comparable = (project: SerializedProject) => ({
		...project,
		timelineViewState: project.timelineViewState ?? current.timelineViewState,
		// A rename also clears autoNamed (the name is the user's now), and is still only a rename.
		metadata: { ...project.metadata, name: null, updatedAt: null, autoNamed: undefined, mode: undefined, thumbnail: storedThumbnail(project.metadata?.thumbnail) },
	});
	return sameJson(comparable(next), comparable(current));
}

/** The caller holds the project lock. Preserve an old thumbnail before removing its inline bytes. */
export async function writeProject(id: string, value: SerializedProject, current: SerializedProject | null) {
	const legacyThumbnail = inlineThumbnail(value.metadata.thumbnail)
		? value.metadata.thumbnail
		: current?.metadata?.thumbnail;
	await preserveInlineThumbnail(id, legacyThumbnail);
	const { navigation: _navigation, ...project } = value;
	project.metadata.thumbnail = storedThumbnail(value.metadata.thumbnail);
	// Preserve inline view state written by older versions until it is superseded by navigation.json.
	project.timelineViewState ??= current?.timelineViewState;
	// A committed reference makes staged media eligible. Preserve that fact before removing its last reference.
	if (current) await preserveMediaEligibility(id, current, project);
	const text = JSON.stringify(project);
	const before = await atomicWrite(projectFile(id), text, undefined, { stat: true, sync: true });
	const written = textRevision(text);
	const stat = await statFile(projectFile(id)).catch((error) => {
		console.error(`Could not check project summary (${id}):`, error);
		return null;
	});
	// Remembered only for the file this wrote (the rename keeps its identity, size and time), not one
	// another program put in place in between.
	if (stat && before && sameFile(before, stat)) knownRevisions.set(id, { stamp: stamp(stat), revision: written });
	else knownRevisions.delete(id);
	if (stat) await cacheSummary(id, stat, summarize(id, project));
	return written;
}

export async function writeProjectNavigation(id: string, value: ProjectNavigation) {
	const file = navigationFile(id);
	const current: ProjectNavigation | null = await readJson(file);
	const view = value?.timelineViewState;
	if (
		typeof value?.currentSceneId !== "string" ||
		(view !== undefined && (
			!Number.isFinite(view?.zoomLevel) || !Number.isFinite(view?.scrollLeft) || !Number.isFinite(view?.playheadTime)
		))
	) return new Response(null, { status: 400 });

	const navigation = {
		currentSceneId: value.currentSceneId,
		...(view && { timelineViewState: { zoomLevel: view.zoomLevel, scrollLeft: view.scrollLeft, playheadTime: view.playheadTime } }),
	};
	const serialized = JSON.stringify(navigation);
	if (serialized !== JSON.stringify(current)) await atomicWrite(file, serialized);
	return new Response(null, { status: 204 });
}

function imageType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
	const header = Buffer.from(bytes.subarray(0, 12));
	if (header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
	if (header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
	if (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP") return "image/webp";
	return null;
}

export async function writeProjectThumbnail(id: string, bytes: Uint8Array) {
	if (!imageType(bytes)) return new Response(null, { status: 400 });
	const file = thumbnailFile(id);
	await atomicWrite(file, bytes);
	const stat = await statFile(file);
	return new Response(null, { status: 204, headers: stat ? { ETag: `"${stamp(stat)}"` } : undefined });
}

export async function readProjectThumbnail(id: string, ifNoneMatch: string | null) {
	const file = thumbnailFile(id);
	const stat = await statFile(file);
	let bytes: Buffer<ArrayBuffer>;
	let etag: string;
	if (stat) {
		etag = `"${stamp(stat)}"`;
		if (ifNoneMatch === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
		bytes = await retryTransient(() => fs.readFile(file));
	} else {
		const project: SerializedProject | null = await readJson(projectFile(id));
		const thumbnail = project?.metadata?.thumbnail;
		const match = inlineThumbnail(thumbnail);
		if (!thumbnail || !match) return new Response(null, { status: 404 });
		etag = `"${revision(thumbnail)}"`;
		if (ifNoneMatch === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
		bytes = Buffer.from(thumbnail.slice(match[0].length), "base64");
	}
	const type = imageType(bytes);
	if (!type) return new Response(null, { status: 404 });
	return new Response(bytes, {
		headers: { "Content-Type": type, "Cache-Control": "no-cache", ETag: etag },
	});
}
