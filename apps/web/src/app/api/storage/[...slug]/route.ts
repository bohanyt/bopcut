import { promises as fs } from "node:fs";
import path from "node:path";
import {
	atomicWrite,
	dataRoot,
	mediaResponse,
	projectDir,
	purgeRemovedMedia,
	sweepLeftBehind,
	sweepRemovedMedia,
	readJson,
	removeMedia,
	restoreKeptMedia,
	safeId,
	commitMedia,
	MediaUploadNeedsBody,
	UploadIncomplete,
	declaredBodyBytes,
	discardReceivedMedia,
	receiveMedia,
	receiveMediaCopy,
	SourceChanged,
	statFile,
	storedMediaFile,
	withProjectLock,
} from "@/services/storage/server/files";
import {
	onlyNameChanged,
	projectFile,
	projectUsesMedia,
	readProject,
	readProjectMediaRefs,
	readProjectSummary,
	readProjectThumbnail,
	readStoredProject,
	writeProject,
	writeProjectNavigation,
	writeProjectThumbnail,
} from "@/services/storage/server/projects";
import {
	isEmbeddedMediaThumbnail,
	mediaThumbnailReference,
	readMediaThumbnail,
	resolveMediaThumbnailReference,
	storedThumbnail,
	storeMissingMediaThumbnail,
} from "@/services/storage/server/media-thumbnails";
import { takeFullVersion } from "@/services/storage/server/full-version";
import { readMediaWaveform, storeMediaWaveform } from "@/services/storage/server/media-waveforms";
import type { DamagedProject, MediaAssetData, ProjectNavigation, ProjectSummary, SerializedProject } from "@/services/storage/types";
import { isForeignOrigin, refusedResponse } from "@/agent/origin";
import { readBytesLimited, readJsonLimited, readTextLimited, TOO_LARGE, tooLargeResponse } from "@/agent/request-body";

import { liveSyncEnabled, mergeSaveLocked } from "@/sync/op-log-server";
import { applyOps, decodeSyncJson, encodeSyncJson, TIMELINE_OP_KINDS, type TimelineOp } from "@/sync/ops";
import { scenesFromStored, scenesToStored } from "@/sync/stored-scenes";
import {
	readArchivedProjectIds,
	setProjectsArchived,
} from "@/services/storage/server/archive";
import { deleteProjectFiles, projectMarker } from "@/services/storage/server/project-delete";
import { readDamagedProject, repairProject } from "@/services/storage/server/damaged";
import { versionsResponse } from "@/services/storage/server/versions-route";
import { takesZip, TakeFilesError } from "@/recording/take-files-server";
import { isEditorTarget } from "@/export/editor-targets";
import { openProjectFile, ProjectFileError, projectFileStream } from "@/services/storage/server/project-file";
import { mergeSameMedia } from "@/services/storage/server/same-media";
import { clearRemakeable, storageUsage } from "@/services/storage/server/usage";
import { isProjectInUse, isUseKnown } from "@/agent/render-server";
import { tellProjectTabs } from "@/agent/wake-server";
import { insidePath } from "@/agent/inside";
import { isDiskFull } from "@/media/convert-disk";
import { contains, realPathOf, servedFile } from "@/retrieval/tool-scratch";

/** The largest project (or sound list) saved: generous, but a body is never held in memory without end. */
const MAX_PROJECT_BYTES = 256 * 1024 * 1024;
/** The agent workspace (frames and exports are there), as the agent routes find it. */
const WORKSPACE = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(process.cwd(), "..", "..", "workspace"));
/** A saved media's details, its word list included. */
const MAX_MEDIA_METADATA_BYTES = 64 * 1024 * 1024;
/** A thumbnail, as a picture or as text. */
const MAX_THUMBNAIL_BYTES = 16 * 1024 * 1024;
/** A few ids or a view position. */
const MAX_SMALL_BYTES = 1024 * 1024;

/**
 * The body as JSON, up to `max` bytes: a 413 answer past it, a 400 one when it is not JSON. Its shape is
 * the route's to check, as with `req.json()` before.
 */
async function jsonUpTo<T>(req: Request, max: number): Promise<{ value: T } | Response> {
	const value = await readJsonLimited(req, max);
	if (value === TOO_LARGE) return tooLargeResponse();
	return value === null ? Response.json({ error: "Invalid JSON" }, { status: 400 }) : { value: value as T };
}

/**
 * Writes a whole project the caller checked (its revision, or a migration), under the project lock, and
 * answers with the new revision.
 */
async function saveWhole({ id, value, current, currentRevision, migrating }: {
	id: string;
	value: SerializedProject;
	current: SerializedProject | null;
	currentRevision: string;
	migrating: boolean;
}): Promise<Response> {
	const renamed = !migrating && current && typeof value.metadata.name === "string" && value.metadata.name !== current.metadata?.name;
	const mode = value.metadata.mode ?? null, modeWas = current?.metadata?.mode ?? null;
	const modeChanged = !migrating && current !== null && mode !== modeWas;
	// Compared before the write, which changes what it is given.
	const nameOnly = renamed || modeChanged ? onlyNameChanged(value, current as SerializedProject) : false;
	const etag = await writeProject(id, value, current);
	if (migrating)
		await atomicWrite(projectMarker(id), JSON.stringify({ migrated: true }));
	// Its open tabs show the new name and mode; one whose saves were based on the copy changed goes on from this one.
	if (renamed || modeChanged)
		tellProjectTabs(id, "project", {
			name: value.metadata.name, was: current?.metadata?.name ?? null, revision: etag, previous: currentRevision, nameOnly, ...(modeChanged && { mode, modeWas }),
		});
	return Response.json(
		{ skipped: false },
		{ headers: { ETag: etag } },
	);
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * This machine's names only, and from a browser only the editor's own page: another local server's page
 * (localhost on another port) counts as the same site to the browser, so it passes the cross-site check.
 */
function allowed(req: Request): boolean {
	const url = new URL(req.url);
	return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && !isForeignOrigin(req);
}
const marker = projectMarker;
const mediaEditorFields = {
	id: true, name: true, fileName: true, fileType: true, type: true, size: true, lastModified: true,
	width: true, height: true, duration: true, fps: true, hasVariableGifDelay: true, importedFrom: true, hasAudio: true,
	ephemeral: true, staged: true, words: true, beats: true, audioTrack: true, audioTracks: true, credit: true, light: true, replaced: true,
} satisfies Record<Exclude<keyof MediaAssetData, "thumbnailUrl">, true>;
async function names(dir: string): Promise<string[]> {
	try {
		return await fs.readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}
async function handle(
	req: Request,
	{ params }: { params: Promise<{ slug: string[] }> },
): Promise<Response> {
	// Left out of the proxy for its uploads (proxy.ts): the proxy's check comes first here.
	const refused = refusedResponse(req);
	if (refused) return refused;
	if (!allowed(req))
		return Response.json({ error: "Origin ditolak" }, { status: 403 });
	try {
		const s = (await params).slug;
		const method = req.method;
		if (s[0] === "sounds" && s.length === 1) {
			const file = path.join(dataRoot(), "sounds.json");
			if (method === "GET") return Response.json(await readJson(file));
			if (method === "PUT")
				return await withProjectLock("__sounds", async () => {
					const markerFile = path.join(dataRoot(), "sounds-migrated.json");
					const migrating = req.headers.get("if-none-match") === "*";
					if (
						migrating &&
						((await readJson(file)) || (await readJson(markerFile)))
					)
						return Response.json({ skipped: true });
					const body = await jsonUpTo<unknown>(req, MAX_PROJECT_BYTES);
					if (body instanceof Response) return body;
					await atomicWrite(file, JSON.stringify(body.value));
					if (migrating)
						await atomicWrite(markerFile, JSON.stringify({ migrated: true }));
					return Response.json({ skipped: false });
				});
			if (method === "DELETE")
				return await withProjectLock("__sounds", async () => {
					await atomicWrite(
						path.join(dataRoot(), "sounds-migrated.json"),
						JSON.stringify({ deleted: true }),
					);
					await fs.rm(file, { force: true });
					return Response.json({ ok: true });
				});
		}
		if (s[0] === "archived" && s.length === 1) {
			if (method === "GET") return Response.json({ ids: await readArchivedProjectIds() });
			if (method === "PUT") {
				const read = await readJsonLimited(req, MAX_SMALL_BYTES);
				if (read === TOO_LARGE) return tooLargeResponse();
				const body = read as { ids?: unknown; archived?: unknown } | null;
				if (!Array.isArray(body?.ids) || !body.ids.every((id: unknown) => typeof id === "string") || typeof body.archived !== "boolean")
					return Response.json({ error: "Send {ids: string[], archived: boolean}." }, { status: 400 });
				return Response.json({ ids: await setProjectsArchived({ ids: body.ids, archived: body.archived }) });
			}
		}
		if (s[0] === "projects" && s.length === 1 && method === "GET") {
			const summaries: (ProjectSummary | { damaged: DamagedProject })[] = [];
			const ids = (await names(path.join(dataRoot(), "projects")))
				.filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id));
			// Bound simultaneous legacy backfills, which each read a full timeline.
			for (let i = 0; i < ids.length; i += 8) {
				const batch = await Promise.all(ids.slice(i, i + 8).map((id) =>
					readProjectSummary(id).catch((error) => {
						console.error(`Unreadable project summary (${id}):`, error);
						return readDamagedProject(id).then((damaged) => damaged && { damaged }, () => null);
					}),
				));
				for (const summary of batch) if (summary) summaries.push(summary);
			}
			// Media removed for Undo in projects not opened again goes a day later (not waited for).
			void sweepRemovedMedia(ids);
			void sweepLeftBehind();
			return Response.json(summaries);
		}
		// The Storage card (#1995): sizes measured when it asks, and Clear for what bopcut makes again.
		if (s[0] === "usage" && s.length === 1 && method === "GET") return Response.json(await storageUsage({ workspace: WORKSPACE }));
		if (s[0] === "usage" && s[1] === "clear" && s.length === 2 && method === "POST") {
			const read = await readJsonLimited(req, MAX_SMALL_BYTES);
			const what = (read as { what?: unknown } | null)?.what;
			if (what !== "frames" && what !== "trash") return Response.json({ error: "what must be frames or trash" }, { status: 400 });
			return Response.json({ freed: await clearRemakeable(what, { workspace: WORKSPACE }) });
		}
		// Media stored more than once becomes one file; every project keeps its own name of it (#419).
		if (s[0] === "usage" && s[1] === "merge" && s.length === 2 && method === "POST") {
			if (!isUseKnown()) return Response.json({ error: "A video is being made, or bopcut has just started. Try again in a moment." }, { status: 409 });
			return Response.json(await mergeSameMedia({ merge: true, isOpen: isProjectInUse, signal: req.signal }));
		}
		// A project as one file (#1990): GET .../projects/<id>/file saves it, POST project-file opens one.
		if (s[0] === "project-file" && s.length === 1 && method === "POST") {
			if (!req.body) return Response.json({ error: "Send the project file as the body." }, { status: 400 });
			return await openProjectFile(req.body).then((opened) => Response.json(opened), projectFileFailure);
		}
		if (s[0] === "projects" && s[1] && s[2] === "file" && s.length === 3 && method === "GET") {
			const media = new URL(req.url).searchParams.get("media") !== "0";
			return await projectFileStream(safeId(s[1]), { media }).then((file) => downloadResponse(file, "application/octet-stream"), projectFileFailure);
		}
		// The recorded takes as one zip: a sound file per script line and a list of them (#2034).
		if (s[0] === "projects" && s[1] && s[2] === "repair" && s.length === 3 && method === "POST")
			return Response.json({ repaired: await repairProject(safeId(s[1])) });
		if (s[0] === "projects" && s[1] && s[2] === "takes" && s.length === 3 && method === "GET") {
			return await takesZip({ workspace: WORKSPACE, projectId: safeId(s[1]) }).then((zip) => downloadResponse(zip, "application/zip"), (error) => {
				if (error instanceof TakeFilesError) return Response.json({ error: error.message }, { status: error.status });
				throw error;
			});
		}
		// The timeline for Premiere Pro or DaVinci Resolve, with what stays behind (#415, #1879).
		if (s[0] === "projects" && s[1] && s[2] === "editor-timeline" && s.length === 3 && method === "GET") {
			const target = new URL(req.url).searchParams.get("for");
			if (!isEditorTarget(target)) return Response.json({ error: "for must be premiere or resolve" }, { status: 400 });
			const { readEditorTimeline } = await import("@/agent/editor-timeline-server");
			return Response.json(await readEditorTimeline({ projectId: safeId(s[1]), target, signal: req.signal }), { headers: { "Cache-Control": "no-store" } });
		}
		if (s[0] === "projects" && s[1]) {
			const id = safeId(s[1]);
			if (s.length === 2 && method === "GET") {
				const project = await readProject(id);
				return project
					? Response.json(project.value, { headers: { ETag: project.etag } })
					: new Response(null, { status: 404 });
			}
			if (s.length === 2 && method === "PUT")
				return await withProjectLock(id, async () => {
					const body = await jsonUpTo<SerializedProject>(req, MAX_PROJECT_BYTES);
					if (body instanceof Response) return body;
					const value = body.value;
					if (value?.metadata?.id !== id)
						return Response.json(
							{ error: "Project ID mismatch" },
							{ status: 400 },
						);
					const stored = await readStoredProject(id);
					const current = stored?.project ?? null;
					const migrating = req.headers.get("x-migration") === "1";
					if (migrating && (current || (await readJson(marker(id)))))
						return Response.json({ skipped: true });
					const expected = req.headers.get("if-match");
					if (!migrating && !current && expected === "new" && (await readJson(marker(id)))?.deleted)
						return new Response(null, { status: 404 });
					// A tab with live sync saves "based on event N": merged with what other tabs changed since.
					const syncBase = req.headers.get("x-sync-base");
					const syncTab = req.headers.get("x-sync-tab");
					if (!migrating && current && syncBase !== null && /^\d{1,12}$/.test(syncBase) && syncTab && /^[\w-]{1,64}$/.test(syncTab) && liveSyncEnabled()) {
						const merged = await mergeSaveLocked(id, { base: Number(syncBase), tab: syncTab, value, current, currentRevision: stored?.revision });
						if ("reload" in merged)
							return Response.json({ error: "Project changed" }, {
								status: 409,
								headers: { "x-sync-reload": "1", ...(merged.revision && { ETag: merged.revision }) },
							});
						return new Response(encodeSyncJson({ skipped: false, sync: { seq: merged.seq, refused: merged.refused, missed: merged.missed, ...(merged.project && { project: merged.project }), ...(merged.notes && { notes: merged.notes }), ...(merged.notesLost && { notesLost: merged.notesLost }) } }), {
							headers: { "Content-Type": "application/json", ETag: merged.revision },
						});
					}
					const currentRevision = stored ? stored.revision : "new";
					if (!migrating && expected !== currentRevision)
						return Response.json({ error: "Project changed" }, {
							status: 409,
							...(current && { headers: { ETag: currentRevision } }),
						});
					return await saveWhole({ id, value, current, currentRevision, migrating });
				});
			// The changes of a save since the copy it names (If-Match), when the whole project is too big to
			// send as the page closes: put together with the stored timeline, then saved as a PUT of it is.
			if (s.length === 2 && method === "PATCH")
				return await withProjectLock(id, async () => {
					const text = await readTextLimited(req, MAX_PROJECT_BYTES);
					if (text === null) return tooLargeResponse();
					let patch: { ops?: unknown; project?: Partial<SerializedProject> };
					try {
						patch = decodeSyncJson(text);
					} catch {
						return Response.json({ error: "Invalid JSON" }, { status: 400 });
					}
					const ops = patch?.ops;
					if (!Array.isArray(ops) || ops.some((op) => !TIMELINE_OP_KINDS.has((op as { op?: unknown })?.op as string)) || !patch.project || typeof patch.project !== "object")
						return Response.json({ error: "Send {ops, project}." }, { status: 400 });
					if (patch.project.metadata?.id !== id)
						return Response.json({ error: "Project ID mismatch" }, { status: 400 });
					const stored = await readStoredProject(id);
					// Deleted (or never saved): answered as a PUT based on a copy is, so the tab learns it is gone.
					if (!stored) return Response.json({ error: "Project changed" }, { status: 409 });
					if (req.headers.get("if-match") !== stored.revision)
						return Response.json({ error: "Project changed" }, { status: 409, headers: { ETag: stored.revision } });
					const applied = applyOps(scenesFromStored(stored.project.scenes), ops as TimelineOp[]);
					// Never a partial save: the tab sends the whole project instead.
					if (applied.conflicts.length)
						return Response.json({ error: "The changes do not fit the saved timeline" }, {
							status: 409,
							headers: { ETag: stored.revision, "X-Patch-Conflict": "1" },
						});
					const value = { ...patch.project, scenes: scenesToStored(applied.scenes) } as SerializedProject;
					return await saveWhole({ id, value, current: stored.project, currentRevision: stored.revision, migrating: false });
				});
			if (s.length === 2 && method === "DELETE")
				return await withProjectLock(id, async () => {
					await deleteProjectFiles(id);
					// Its open tabs show that it is gone instead of a timeline that can no longer be saved.
					tellProjectTabs(id, "project", { deleted: true });
					return Response.json({ ok: true });
				});
			if (s[2] === "migration" && s.length === 3 && method === "GET")
				return Response.json({
					exists:
						!!(await statFile(projectFile(id))) ||
						!!(await statFile(marker(id))),
				});
			if (s[2] === "navigation" && s.length === 3 && method === "PUT") {
				const body = await jsonUpTo<ProjectNavigation>(req, MAX_SMALL_BYTES);
				if (body instanceof Response) return body;
				const navigation = body.value;
				return await withProjectLock(id, async () =>
					(await statFile(projectFile(id)))
						? writeProjectNavigation(id, navigation)
						: new Response(null, { status: 404 }),
				);
			}
			if (s[2] === "versions" && s.length <= 4) return await versionsResponse(req, id, s[3]);
			if (s[2] === "thumbnail" && s.length === 3) {
				if (method === "GET") return await readProjectThumbnail(id, req.headers.get("if-none-match"));
				if (method === "PUT") {
					const bytes = await readBytesLimited({ req, max: MAX_THUMBNAIL_BYTES });
					if (bytes === null) return tooLargeResponse();
					return await withProjectLock(id, async () =>
						(await statFile(projectFile(id)))
							? writeProjectThumbnail(id, bytes)
							: new Response(null, { status: 404 }),
					);
				}
			}
			if (s[2] === "media" && s.length === 3 && method === "GET") {
				// Opening the project: media removed for Undo more than a day ago goes (not waited for).
				void withProjectLock(id, () => purgeRemovedMedia(id))
					.catch((error) => console.warn("Could not delete media removed earlier:", error));
				const dir = path.join(projectDir(id), "media", "_metadata");
				const files = (await names(dir)).filter((name) => /^[a-zA-Z0-9_-]{1,128}\.json$/.test(name));
				const manifest = [];
				let committedRefs: Promise<Set<string>> | undefined;
				for (let index = 0; index < files.length; index += 32) {
					const batch = await Promise.all(files.slice(index, index + 32).map(async (name) => {
						const file = path.join(dir, name);
						let metadata = await readJson(file).catch((error) => {
							console.error(`Unreadable media metadata ${name}:`, error);
							return null;
						});
						const mediaId = name.slice(0, -5);
						if (metadata?.staged === true) {
							committedRefs ??= readProjectMediaRefs(id).catch(() => new Set<string>());
							if ((await committedRefs).has(mediaId)) delete metadata.staged;
							// The last reference may have been removed while we read the project. Re-read its metadata.
							else metadata = await readJson(file).catch(() => null);
						}
						if (typeof metadata?.name !== "string" || typeof metadata.type !== "string") return null;
						metadata.thumbnailUrl = await resolveMediaThumbnailReference(id, mediaId, metadata);
						return metadata;
					}));
					for (const metadata of batch) if (metadata) manifest.push(metadata);
				}
				return Response.json(manifest);
			}
			// Which media files are on disk now (folder listings, no file is opened): the editor asks
			// when its tab comes back into view, before an export and on Retry, to see files gone or back.
			// A file kept only for the Undo of its removal (see removeMedia) is not listed.
			if (s[2] === "media-files" && s.length === 3 && method === "GET") {
				const media = path.join(projectDir(id), "media");
				const idsIn = async (dir: string, pattern: RegExp) => (await names(dir))
					.map((name) => pattern.exec(name)?.[1])
					.filter((mediaId): mediaId is string => !!mediaId);
				const [files, kept] = await Promise.all([
					idsIn(media, /^([a-zA-Z0-9_-]{1,128})\.[a-z0-9]{1,10}$/),
					idsIn(path.join(media, "_removed"), /^([a-zA-Z0-9_-]{1,128})\.json$/),
				]);
				// The metadata folder (one entry per media) is read only when something is kept.
				const stored = new Set(kept.length ? await idsIn(path.join(media, "_metadata"), /^([a-zA-Z0-9_-]{1,128})\.json$/) : []);
				const removed = new Set(kept.filter((mediaId) => !stored.has(mediaId)));
				const ids = files.filter((mediaId) => !removed.has(mediaId));
				return Response.json({ ids }, { headers: { "Cache-Control": "no-store" } });
			}
			if (s[2] === "media" && s.length === 3 && method === "DELETE")
				return await withProjectLock(id, async () => {
					await fs.rm(path.join(projectDir(id), "media"), {
						recursive: true,
						force: true,
					});
					return Response.json({ ok: true });
				});
			if (s[2] === "media" && s[3] && s[4] === "thumbnail" && method === "GET") {
				const inline = req.headers.get("accept") === "text/plain";
				if (s.length === 6 || (s.length === 5 && inline)) {
					return await readMediaThumbnail(id, safeId(s[3]), s[5], req.headers.get("if-none-match"), inline);
				}
			}
			if (s[2] === "media" && s[3] && s[4] === "thumbnail" && s.length === 5 && method === "POST") {
				const text = await readTextLimited(req, MAX_THUMBNAIL_BYTES);
				if (text === null) return tooLargeResponse();
				return await storeMissingMediaThumbnail(id, safeId(s[3]), req.headers.get("x-media-revision"), text, req.signal);
			}
			// The sound waveform summary of one audio track of a saved video or sound (see media-waveforms.ts).
			if (s[2] === "media" && s[3] && s[4] === "waveform" && s.length === 6) {
				if (method === "GET") return await readMediaWaveform(id, safeId(s[3]), s[5], req.headers.get("x-media-revision"));
				if (method === "PUT") return await storeMediaWaveform(id, safeId(s[3]), s[5], req);
			}
			// The full quality of an online video, fetched under the files root, in the place of its light version.
			if (s[2] === "media" && s[3] && s[4] === "full-version" && s.length === 5 && method === "POST") {
				const body = await jsonUpTo<Record<string, unknown>>(req, MAX_SMALL_BYTES);
				if (body instanceof Response) return body;
				return await takeFullVersion({ id, mediaId: safeId(s[3]), body: body.value ?? {}, filesRoot: agentFilesRoot() });
			}
			if (s[2] === "media" && s[3] && s.length === 4) {
				const mediaId = safeId(s[3]);
				if (method === "HEAD") {
					const dir = path.join(projectDir(id), "media");
					const metadata = await readJson(path.join(dir, "_metadata", `${mediaId}.json`));
					if (!metadata || (metadata.staged && !await projectUsesMedia(id, mediaId)) || typeof metadata.name !== "string" ||
						typeof metadata.type !== "string" ||
						!new RegExp(`^${mediaId}\\.[a-z0-9]{1,10}$`).test(metadata.diskFile) ||
						!(await statFile(path.join(dir, metadata.diskFile)))) {
						return new Response(null, { status: 404 });
					}
					return new Response(null, { status: 204 });
				}
				if (method === "GET")
					return await mediaResponse(id, mediaId, req.headers.get("range"), req.signal);
				if (method === "PUT" && req.headers.get("x-media-restore-kept") === "1") {
					// Undo of a removal: the file never left (see removeMedia), so no body comes; 409 asks for it.
					return await withProjectLock(id, async () => {
						if (!(await statFile(projectFile(id))) && (await readJson(marker(id)))?.deleted)
							return new Response(null, { status: 404 });
						const savedRevision = await restoreKeptMedia(id, mediaId);
						return savedRevision === null
							? new Response(null, { status: 409 })
							: Response.json({ ok: true }, { headers: { "X-Media-Revision": savedRevision } });
					});
				}
				if (method === "PUT") {
					const named = req.headers.get("x-media-agent-file");
					const from = req.headers.get("x-media-from-project");
					if (!req.body && !named && !from) return new Response(null, { status: 400 });
					const metadata = JSON.parse(
						decodeURIComponent(req.headers.get("x-media-metadata") ?? ""),
					);
					// The body streams without the project lock: timeline saves do not wait for a large upload.
					let received: Awaited<ReturnType<typeof receiveMedia>>;
					try {
						received = named || from
							? await receiveMediaCopy(id, mediaId, metadata, await (named ? agentFile(named) : projectMediaFile(safeId(from!), mediaId)))
							: await receiveMedia(id, mediaId, metadata, req.body as ReadableStream<Uint8Array>, declaredBodyBytes(req.headers));
					} catch (error) {
						if (error instanceof SourceChanged) return Response.json({ error: error.message }, { status: 409 });
						if (isDiskFull(error)) return Response.json({ error: await diskFullMessage() }, { status: 507 });
						// The client's media save fails with this message, rather than a cut file being kept as whole.
						if (error instanceof UploadIncomplete) return Response.json({ error: error.message }, { status: 400 });
						throw error;
					}
					try {
						return await withProjectLock(id, async () => {
							// A delayed upload or Undo write must not recreate a deleted project.
							if (!(await statFile(projectFile(id))) && (await readJson(marker(id)))?.deleted)
								return new Response(null, { status: 404 });
							const restore = req.headers.get("x-media-restore") === "1";
							let savedRevision: string | undefined;
							try {
								savedRevision = await commitMedia(id, mediaId, metadata, received, restore);
							} catch (error) {
								if (restore && error instanceof MediaUploadNeedsBody) return new Response(null, { status: 409 });
								throw error;
							}
							return Response.json({ ok: true }, {
								headers: savedRevision ? { "X-Media-Revision": savedRevision } : undefined,
							});
						});
					} finally {
						await discardReceivedMedia(received);
					}
				}
				if (method === "POST") {
					const body = await jsonUpTo<Record<string, unknown>>(req, MAX_MEDIA_METADATA_BYTES);
					if (body instanceof Response) return body;
					const metadata = body.value;
					if (metadata?.id !== mediaId) return new Response(null, { status: 400 });
					return await withProjectLock(id, async () => {
						const dir = path.join(projectDir(id), "media", "_metadata");
						const file = path.join(dir, `${mediaId}.json`);
						const old = await readJson(file);
						if (!old) return new Response(null, { status: 400 });
						const firstMetadata = typeof old.name !== "string";
						const restore = req.headers.get("x-media-restore") === "1";
						if (firstMetadata || !restore) {
							for (const field of Object.keys(mediaEditorFields)) {
								// The first metadata write may stage an upload. Later writes can only clear the flag.
								if (field !== "staged" || firstMetadata || metadata.staged !== true) old[field] = metadata[field];
							}
							if (metadata.thumbnailUrl === null) delete old.thumbnailUrl;
							else if (isEmbeddedMediaThumbnail(metadata.thumbnailUrl)) old.thumbnailUrl = metadata.thumbnailUrl;
							await atomicWrite(file, JSON.stringify(old), undefined, { sync: true });
						}
						const picture = storedThumbnail(old);
						const reference = mediaThumbnailReference(id, mediaId, picture);
						return Response.json({ ok: true, ...(restore && {
							media: { ...old, thumbnailUrl: reference ?? picture },
						}) }, {
							headers: reference && reference !== picture
								? { "X-Media-Thumbnail": reference }
								: undefined,
						});
					});
				}
				if (method === "DELETE")
					return await withProjectLock(id, async () => {
						if (await projectUsesMedia(id, mediaId))
							return Response.json({ error: "The saved project still uses this media" }, { status: 409 });
						await removeMedia(id, mediaId, req.headers.get("x-media-preserve-for-undo") === "1");
						// Media removed for Undo more than a day ago goes too, after this answer (not waited for).
						void withProjectLock(id, () => purgeRemovedMedia(id))
							.catch((error) => console.warn("Could not delete media removed earlier:", error));
						return Response.json({ ok: true });
					});
			}
		}
		return new Response(null, { status: 404 });
	} catch (error) {
		console.error("Storage:", error);
		return Response.json({ error: String(error) }, { status: 400 });
	}
}
const agentFilesRoot = () => path.resolve(process.env.AGENT_FILES_ROOT ?? WORKSPACE);

/** The file an import names in X-Media-Agent-File (see DiskAdapter.copyAgentFile): one `/api/agent/file` serves too. */
async function agentFile(header: string): Promise<{ file: string; size: number; modified: number; kept: boolean }> {
	const { path: named, size, modified } = JSON.parse(decodeURIComponent(header)) as Record<string, unknown>;
	if (typeof named !== "string" || typeof size !== "number" || typeof modified !== "number") throw new Error("Invalid file");
	const file = await servedFile(insidePath(agentFilesRoot(), named));
	if (!file) throw new Error("Invalid file");
	// What bopcut fetched is named by its link and part, and never written over (see full-version.ts).
	return { file, size, modified, kept: contains(await realPathOf(path.join(agentFilesRoot(), "retrieved")), file) };
}

/** The file another project has under this media id (see DiskAdapter.copyProjectFile). */
async function projectMediaFile(projectId: string, mediaId: string): Promise<{ file: string; size: number; modified: number; kept: true }> {
	const stored = await storedMediaFile(projectId, mediaId);
	const stat = stored && await statFile(stored.file);
	if (!stat) throw new Error("The file to copy is missing");
	return { file: stored.file, size: stat.size, modified: Math.floor(stat.mtimeMs), kept: true };
}

/** Says which disk is full, and what is left on it. */
async function diskFullMessage(): Promise<string> {
	const root = dataRoot();
	const free = await fs.statfs(root).then((stats) => ` (${Math.round((stats.bavail * stats.bsize) / 1024 ** 2)} MB free)`, () => "");
	return `The disk with the projects folder is full${free}: ${root}. Free some space, then import the file again.`;
}

/** A file made while it is sent, for the browser to save under its name. */
function downloadResponse({ fileName, size, stream }: { fileName: string; size: number; stream: ReadableStream<Uint8Array> }, type: string): Response {
	return new Response(stream, {
		headers: {
			"Content-Type": type,
			"Content-Length": String(size),
			"Content-Disposition": `attachment; filename="${fileName.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
			"Cache-Control": "no-store",
		},
	});
}

/** A project file refused: its reason, or the error as other storage errors are told. */
function projectFileFailure(error: unknown): Response {
	if (error instanceof ProjectFileError) return Response.json({ error: error.message }, { status: error.status });
	throw error;
}

export const GET = handle;
export const PUT = handle;
export const DELETE = handle;
export const PATCH = handle;

export const POST = handle;
export const HEAD = handle;
