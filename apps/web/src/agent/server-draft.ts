// Drafts for a project no editor tab has open, applied by the server instead of a hidden editor (with live
// sync on). Only drafts a timeline takes without a browser: moves, deletes, cuts, settings, clips of media
// already in the project, text, transitions, animations, notes, Mixes, split layouts, compound clips, and clips
// that follow a face or a point (the frames read with ffmpeg). The draft engine runs on the stored timeline, with the stale checks of
// the snapshot the draft is based on; its change goes in as the agent's ops, so the person's edits stay theirs;
// and a new snapshot is written, so the agent's next draft can be based on it. Imports of new files, icons,
// caption presets, words, freeze frames and evidence still open the hidden editor. With a tab open the tab
// applies drafts (one Undo step).
import { promises as fs } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import path from "node:path";
import { isModelFile } from "@/media/media-utils";
import { parseSourceWords } from "@/media/words";
import { diffScenes } from "@/sync/ops";
import { liveSyncEnabled, postOps, syncScenesAt, syncSnapshot } from "@/sync/op-log-server";
import type { TScene } from "@/timeline";
import { getRootScene, resolveMatch } from "./scene-graph";
import { atomicWrite, statFile, storedMediaFile } from "@/services/storage/server/files";
import { deleteVersion, keepVersionQuietly, noteDraft } from "@/services/storage/server/versions";
import { canFollowFace, type FollowedClip } from "@/reframe/follow-trace";
import { ffmpegGrayFrames, fileGray } from "@/reframe/read-frames-server";
import { followForDraft } from "./face-follow-prep";
import { pointForDraft, type PointSeen } from "./point-follow-prep";
import { fillScreenColors } from "./key-color-prep";
import { fillLuts, namesLutFile } from "./lut-prep";
import { guessKeyColor } from "@/effects/green-screen/key-color";
import { ffmpegPicture } from "@/effects/green-screen/picture-server";
import { shotsForDraft, type ShotPlan } from "./split-shots-prep";
import { lineUpsForDraft } from "./line-up-prep";
import { modelPartsForDraft } from "./model-parts";
import { ownTemplatesForDraft } from "./own-templates";
import { namesPictureFile, templateMediaType } from "./picture-prep";
import { readOwnTemplate } from "@/templates/template-files";
import { recordingElements } from "./multicam-media";
import { lineUpMedia } from "@/multicam/line-up-server";
import { ffmpegSceneSignal } from "@/timeline/scene-cut-frames-server";
import { type BannedMedia, bannedMediaOf } from "./asset-facts-server";
import { compoundContentElements, walkAgentElements } from "./compound-content";
import { computeAgentDraft, type DraftOp } from "./draft";
import { cutsIn } from "./draft-cuts";
import { checksOrNone } from "./after-draft-checks";
import type { ReviewMedia } from "./review-checks";
import { frameRateToFloat } from "@/fps/utils";
import { draftResultFile, recordDraftResult } from "./draft-store";
import { claimDraftRev, releaseDraftClaim } from "./draft-claims";
import { putAwayDraft, readWorkspaceJson, waitingDraft } from "./draft-queue";
import type { AgentElement, LoadedMedia } from "./elements";
import { nextSnapshotTime } from "./history";
import { fileInside } from "./inside";
import { snapshotNotes } from "./notes";
import { stagedDraft } from "./staged-draft";
import { buildSceneSnapshot } from "./snapshot";
import { fieldsMapOf } from "./stale";
import { readReviewableProject } from "./transcript-view-server";
import { mixCanvas } from "@/timeline/mixes";
import { getUserScenes } from "@/timeline/compound";

/** The ops the server applies by itself; any other op in a draft sends it to the hidden editor. */
const SERVER_OPS = new Set(["set", "delete", "cut", "add", "replace", "group", "ungroup", "transition", "animate", "note", "resolve-note", "reply-note", "delete-note", "mix", "split-layout", "compound", "face-follow", "follow-point", "split-shots", "line-up", "multicam", "angles", "template", "rules", "roll", "slip", "slide"]);

/** The elements an add, replace or compound builds (compound contents included), and the recordings of a multicam clip made from Media. */
function elementsOf(op: DraftOp): AgentElement[] {
	if (op.op === "add") return op.element ? [...walkAgentElements([op.element])] : [];
	if (op.op === "replace") return op.element && typeof op.element === "object" ? [...walkAgentElements([op.element as AgentElement])] : [];
	if (op.op === "compound") {
		const { main, overlay, audio, elements } = op;
		return [...walkAgentElements(compoundContentElements({ main, overlay, audio, elements }))];
	}
	if (op.op === "multicam") return recordingElements(op);
	return [];
}

/**
 * Whether the server can apply these ops without a browser: only the ops above, and no element that
 * imports a file, loads an icon or a caption preset, or is a 3D model (those load in the editor). A template that
 * brings pictures goes to the editor too (see applyDraftOnServer).
 */
export function serverDraftable(ops: unknown): ops is DraftOp[] {
	return Array.isArray(ops) && ops.length > 0 && ops.every((op) => {
		if (!op || typeof op !== "object" || !SERVER_OPS.has(String((op as { op?: unknown }).op))) return false;
		if (namesLutFile((op as { effects?: unknown }).effects) || namesPictureFile(op as DraftOp)) return false;
		return elementsOf(op as DraftOp).every((element) => element && typeof element === "object" && element.asset === undefined && !namesLutFile(element.effects) &&
			element.icon === undefined && element.model3d === undefined && !(element.caption as { preset?: unknown } | undefined)?.preset);
	});
}

type Snapshot = { projectId?: unknown; syncedAt?: unknown; seq?: unknown; pendingSave?: unknown };
type Draft = { rev: string; projectId: string; label?: string; sceneId?: string; basedOn?: string; atomic?: boolean; onConflict?: "keep" | "refuse"; ops: DraftOp[] };

const readSnapshot = async (workspace: string, projectId: string): Promise<Snapshot | null> => {
	const file = await fileInside(workspace, "sync", `${projectId.replace(/[^a-zA-Z0-9-]/g, "")}.json`);
	if (!file) return null;
	return fs.readFile(file, "utf8").then((text) => JSON.parse(text) as Snapshot, () => null);
};

/**
 * Writes a snapshot of the stored timeline, as an open tab syncs one (with the live-sync event it is),
 * so `status` reads it and a draft can be based on it. `editor: "server"` says no tab made it.
 */
export async function writeServerSnapshot(workspace: string, projectId: string, signal?: AbortSignal) {
	const stored = await syncSnapshot(projectId);
	if (!stored) return null;
	const { project, root, activeSceneId, media } = await readReviewableProject(projectId, signal ?? new AbortController().signal);
	const scene = root && getRootScene(stored.scenes, root.id);
	if (!scene) return null;
	const words = new Map(media.flatMap((asset) => {
		const parsed = parseSourceWords(asset.words);
		return parsed ? [[asset.id, parsed] as const] : [];
	}));
	const view = buildSceneSnapshot({ scenes: stored.scenes, rootSceneId: scene.id, mediaName: new Map(media.map((asset) => [asset.id, asset.name])), wordsOf: (id) => words.get(id) });
	const canvas = mixCanvas(scene, project.settings.canvasSize);
	const snapshot = {
		schema: "opencut-agent-sync-1", projectId, projectName: project.metadata.name, projectMode: project.metadata.mode ?? null,
		editor: "server", ready: true, mediaLoaded: true, mediaCount: media.length, missingMedia: [], pendingSave: false, saveError: null,
		savedAt: new Date().toISOString(), syncedAt: nextSnapshotTime(), seq: stored.seq,
		canvas, fps: project.settings.fps,
		note: "Times are in seconds. transform.positionX/Y = pixels from the canvas center. Overlay index 0 = topmost. Inside compounds, start/end are relative to the compound's content; visible = intervals in the root timeline.",
		sceneId: scene.id, activeSceneId: activeSceneId ?? scene.id,
		notes: snapshotNotes(scene, stored.scenes, canvas, []),
		tracks: view.tracks, compounds: view.compounds, selection: null,
	};
	const text = JSON.stringify(snapshot);
	await atomicWrite(path.join(workspace, "sync", `${projectId.replace(/[^a-zA-Z0-9-]/g, "")}.json`), text);
	await atomicWrite(path.join(workspace, "project.json"), text);
	return snapshot;
}

const turnStore = globalThis as typeof globalThis & { __bopcutServerDrafts?: Map<string, Promise<void>> };
/** The server among the editors that take drafts (see draft-claims.ts). */
const SERVER = "server";

/**
 * The draft waiting under `rev`, applied on the server when it can (else null). One at a time per project, so each
 * starts from the timeline the one before it left, and taken as an editor takes one: a tab that opens now leaves it.
 */
export function applyPendingDraftOnServer(workspace: string, projectId: string, rev: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
	const turns = (turnStore.__bopcutServerDrafts ??= new Map());
	const run = (turns.get(projectId) ?? Promise.resolve()).then(async () => {
		signal.throwIfAborted();
		const draft = await waitingDraft(workspace, projectId, rev) as Draft | null;
		// Applied in the turn before this one (the agent asked for its result meanwhile).
		if (!draft) return readWorkspaceJson(workspace, draftResultFile(rev));
		if (!claimDraftRev({ rev, tab: SERVER })) return null;
		let result: Record<string, unknown> | null = null;
		try {
			result = await applyDraftOnServer({ workspace, draft, signal });
			return result;
		} finally {
			if (!result) releaseDraftClaim({ rev, tab: SERVER });
		}
	});
	const settled = run.then(() => {}, () => {});
	turns.set(projectId, settled);
	void settled.then(() => {
		if (turns.get(projectId) === settled) turns.delete(projectId);
	});
	return run;
}

/**
 * Applies a draft for a project no tab has open, when the server can (live sync on, ops it takes by
 * itself): writes `draft-result.json` and a new snapshot, puts the draft away, and
 * answers the result. Answers null when the draft is for the hidden editor.
 */
export async function applyDraftOnServer({ workspace, draft, signal }: { workspace: string; draft: Draft; signal: AbortSignal }): Promise<Record<string, unknown> | null> {
	if (!liveSyncEnabled() || !serverDraftable(draft.ops)) return null;
	const { rev, projectId, ops } = draft;
	const stored = await syncSnapshot(projectId);
	if (!stored) return null;
	const { project, root, media } = await readReviewableProject(projectId, signal);
	// The Mix the draft names, else the root timeline of the saved project.
	const named = draft.sceneId === undefined ? null : getUserScenes({ scenes: stored.scenes }).find(({ id }) => id === draft.sceneId);
	const scene = draft.sceneId === undefined ? root && getRootScene(stored.scenes, root.id) : named;
	if (draft.sceneId !== undefined && !scene) {
		const error = `no scene ${String(draft.sceneId)} in this project (list_mixes lists them); nothing was applied`;
		const answer = { rev, label: draft.label, appliedAt: new Date().toISOString(), projectId, appliedOn: "server", ok: false, applied: false, error,
			results: ops.map((op) => ({ op: op.op, ok: false, skipped: true })) };
		await recordDraftResult(workspace, answer);
		await putAwayDraft(workspace, rev);
		return answer;
	}
	if (!scene) return null;
	let hasPictures = false;
	const templateOf = await ownTemplatesForDraft(ops, { scenes: stored.scenes, rootSceneId: scene.id }, async (id) => {
		const own = await readOwnTemplate(id, workspace);
		hasPictures ||= !!own?.file.pictures;
		return own;
	});
	// Those are put in the project by the editor, which reads them first.
	if (hasPictures) return null;
	const appliedAt = new Date().toISOString();
	const finish = async (result: Record<string, unknown>) => {
		const answer = { rev, label: draft.label, appliedAt, projectId, sceneId: scene.id, appliedOn: "server", ...result };
		// Stored before the draft is moved aside, so a reader never sees the draft gone without its result.
		await recordDraftResult(workspace, answer);
		await putAwayDraft(workspace, rev);
		return answer;
	};
	const notApplied = (error: string, extra: Record<string, unknown> = {}) => finish({
		ok: false, applied: false, error, ...extra,
		results: ops.map((op) => ({ op: op.op, ok: false, ...("stale" in extra ? { stale: true, error } : { skipped: true }) })),
	});

	// The base: the stored timeline at the event the snapshot was (a snapshot with nothing left to save).
	let base: ReturnType<typeof fieldsMapOf> | undefined;
	if (draft.basedOn !== undefined) {
		const snapshot = await readSnapshot(workspace, projectId);
		const seq = snapshot?.projectId === projectId && snapshot.syncedAt === draft.basedOn && snapshot.pendingSave !== true && typeof snapshot.seq === "number" ? snapshot.seq : null;
		const scenes = seq === null ? null : await syncScenesAt(projectId, seq);
		if (!scenes) {
			// No tab can make a newer snapshot: the server does, so reading it again is enough.
			await writeServerSnapshot(workspace, projectId, signal);
			return notApplied("basedOn is not the project's latest snapshot (or it is too old); re-read the snapshot and resend", { stale: true });
		}
		base = fieldsMapOf(scenes);
	}

	// Clips of project media: the media as the editor would load it (from its stored details).
	const assets = new Map(media.map((asset) => [asset.id, asset]));
	const loaded = new Map<AgentElement, LoadedMedia>();
	// Whether each media's file is in the project folder, asked once per draft: a clip of a file that is
	// gone would show and play nothing.
	const onDisk = new Map<string, boolean>();
	const isOnDisk = async (id: string) => {
		if (!onDisk.has(id)) {
			const file = await storedMediaFile(projectId, id);
			onDisk.set(id, !!file && !!(await statFile(file.file).catch(() => null)));
		}
		return onDisk.get(id) === true;
	};
	const noFile = ({ id, name }: { id: string; name: string }) => notApplied(`Media ${name} (${id}) has no file in the project folder; nothing was applied`);
	for (const op of ops) {
		for (const element of elementsOf(op)) {
			if (element.mediaId === undefined) continue;
			const asset = typeof element.mediaId === "string" ? assets.get(element.mediaId) : undefined;
			if (!asset || (asset.type !== "video" && asset.type !== "audio" && asset.type !== "image" && asset.type !== "lut")) {
				return notApplied(`Media not in project: ${String(element.mediaId)}; nothing was applied`);
			}
			if (!(await isOnDisk(asset.id))) return noFile(asset);
			const words = parseSourceWords(asset.words);
			loaded.set(element, {
				id: asset.id, type: asset.type, name: asset.name, width: asset.width, height: asset.height, duration: asset.duration,
				...(typeof asset.hasAudio === "boolean" ? { hasAudio: asset.hasAudio } : {}), ...(words ? { words } : {}),
			});
		}
	}
	for (const op of ops) {
		const luts = new Set<string>();
		const typeOf = (id: string) => {
			luts.add(id);
			return assets.get(id)?.type;
		};
		const problem = await fillLuts({ op, elements: elementsOf(op), typeOf }).then(() => null, (error) => (error instanceof Error ? error.message : String(error)));
		if (problem) return notApplied(`${problem}; nothing was applied`);
		for (const id of luts) {
			const asset = assets.get(id);
			if (asset && !(await isOnDisk(id))) return noFile(asset);
		}
	}
	const banned: BannedMedia = await bannedMediaOf({ workspace, projectId }).catch(() => ({}));
	const before: TScene[] = stored.scenes;
	const canvas = mixCanvas(scene, project.settings.canvasSize);
	const sizeOf = (id: string) => {
		const asset = assets.get(id);
		return asset?.width && asset.height ? { width: asset.width, height: asset.height } : undefined;
	};

	// Face follows: the clip's frames are read with ffmpeg and the point followed, as the editor does. A match
	// that is not such a clip is left to the op itself, which then fails alone.
	const follows = new Map<DraftOp, FollowedClip[] | string>();
	for (const op of ops) {
		if (op.op !== "face-follow") continue;
		const found = resolveMatch(before, scene.id, op.match);
		if (!("hit" in found) || found.hit.sceneId !== scene.id || !canFollowFace(found.hit.element)) continue;
		const { element: clip, track } = found.hit;
		const size = assets.get(clip.mediaId);
		const file = await storedMediaFile(projectId, clip.mediaId);
		const picture = size?.width && size.height ? { width: size.width, height: size.height } : undefined;
		follows.set(op, await followForDraft({
			op, clip, track, media: picture, canvas,
			readFrames: file && picture ? (request) => ffmpegGrayFrames({ ...request, file: file.file, media: picture, signal: request.signal ?? signal }) : null,
		}));
	}
	// Clips on a point of a video: its frames are read with ffmpeg, as the editor does.
	const points = new Map<DraftOp, PointSeen | string>();
	for (const [i, op] of ops.entries()) {
		if (op.op !== "follow-point") continue;
		const seen = await pointForDraft({
			op, earlier: ops.slice(0, i), scenes: before, rootSceneId: scene.id, fps: project.settings.fps, canvas, sizeOf, signal,
			open: async (id) => {
				const file = await storedMediaFile(projectId, id), media = sizeOf(id);
				return file && media ? fileGray({ file: file.file, media }) : null;
			},
		});
		if (seen !== undefined) points.set(op, seen);
	}
	// Shot splits: the clip's frames are read with ffmpeg and its shot changes found, as the editor does.
	const shots = new Map<DraftOp, ShotPlan | string>();
	for (const op of ops) {
		if (op.op !== "split-shots") continue;
		const found = resolveMatch(before, scene.id, op.match);
		const clip = "hit" in found && found.hit.sceneId === scene.id && found.hit.element.type === "video" ? found.hit.element : null;
		if (!clip) continue;
		const size = assets.get(clip.mediaId);
		const file = await storedMediaFile(projectId, clip.mediaId);
		const picture = size?.width && size.height ? { width: size.width, height: size.height } : undefined;
		shots.set(op, await shotsForDraft({
			op, clip, fps: project.settings.fps,
			read: file && picture ? (times) => ffmpegSceneSignal({ file: file.file, media: picture, times, signal }) : null,
		}));
	}
	const hasSound = (id: string) => assets.get(id)?.hasAudio !== false;
	const lineUps = await lineUpsForDraft({
		ops, scenes: before, rootSceneId: scene.id, mediaIdOf: (element) => loaded.get(element)?.id,
		hasSound, compare: (ids) => lineUpMedia(projectId, ids, signal),
	});
	// A green screen without a color takes the one in the clip's own picture, as in the editor.
	for (const op of ops) {
		await fillScreenColors({
			op, elements: elementsOf(op), mediaIdOf: (element) => loaded.get(element)?.id, scenes: before, rootSceneId: scene.id,
			read: async ({ mediaId, seconds }) => {
				const asset = assets.get(mediaId);
				const file = asset && await storedMediaFile(projectId, mediaId);
				if (!file || !asset.width || !asset.height) return null;
				return guessKeyColor(await ffmpegPicture({ file: file.file, media: { width: asset.width, height: asset.height }, video: asset.type === "video", seconds: asset.type === "video" ? seconds : 0, signal }));
			},
		});
	}
	const models = await modelPartsForDraft({
		ops, elementsOf, scenes: before, rootSceneId: scene.id, mediaIdOf: (element) => loaded.get(element)?.id,
		open: async (id) => {
			const name = assets.get(id)?.diskFile, stored = name && isModelFile({ name }) ? await storedMediaFile(projectId, id) : null;
			if (!name || !stored) return null;
			return { name, size: (await fs.stat(stored.file)).size, read: async (from, to) => {
				const disk = await fs.open(stored.file);
				try {
					const bytes = new Uint8Array(to - from);
					return bytes.subarray(0, (await disk.read(bytes, 0, bytes.length, from)).bytesRead);
				} finally {
					await disk.close();
				}
			} };
		},
	});
	const outcome = computeAgentDraft({
		scenes: before, rootSceneId: scene.id, ops, mediaFor: (element) => loaded.get(element),
		atomic: draft.atomic === true, onConflict: draft.onConflict, base,
		sizeOf,
		isModel: (id) => isModelFile({ name: assets.get(id)?.diskFile ?? "" }),
		mediaType: (id) => {
			const asset = assets.get(id);
			return asset?.type ? templateMediaType({ type: asset.type, name: asset.diskFile ?? asset.name ?? "" }) : undefined;
		},
		// A freshly opened editor has ripple off: so does the server.
		canvas, fps: project.settings.fps, ripple: false, followOf: (op) => follows.get(op), pointOf: (op) => points.get(op), shotsOf: (op) => shots.get(op), lineUpOf: (op) => lineUps.get(op), hasSound,
		templateOf, models,
		wordsOf: (id) => parseSourceWords(assets.get(id)?.words) ?? undefined,
		bannedOf: (id) => banned[id],
	});
	let error: string | null = outcome.applied ? null : "an op of this atomic draft failed; nothing was applied";
	const stale = outcome.results.some((result) => result?.stale === true);
	if (!error && outcome.results.length > 0 && !outcome.results.some((result) => result?.ok)) {
		error = stale ? "every op was stale; nothing was applied (re-read the snapshot and resend)" : "no op could be applied; nothing was applied";
	}
	if (error) return finish({ ok: false, applied: false, ...(stale && { stale: true }), error, results: outcome.results });

	// The change goes in as the agent's ops, with the same guard as apply_ops (the person's fields stay theirs).
	const change = diffScenes(before, outcome.scenes);
	// The timeline as it was can be gone back to, as with a draft an editor tab applies.
	const kept = change.length ? await keepVersionQuietly(projectId, { kind: "draft", label: draft.label }) : null;
	const posted = change.length ? await postOps(projectId, { tab: `draft-${rev}`.slice(0, 64), ops: change, actor: "agent", reviewed: true }) : { seq: stored.seq, refused: [] };
	if (!posted) return notApplied("the project is gone");
	if (posted.refused.length === change.length && change.length) {
		if (kept?.made) await deleteVersion(projectId, kept.version.id).catch((error) => console.error(`Could not delete the version kept for a draft (${projectId}):`, error));
		return finish({ ok: false, applied: false, error: "the timeline changed while the draft applied; nothing was applied (re-read the snapshot and resend)", stale: true, results: outcome.results });
	}
	// What Reject needs of a draft that staged edits for review. With a change refused, what it did is not known as a whole.
	const changes = outcome.results.filter((result) => result?.ok).length;
	const staged = kept && !posted.refused.length ? stagedDraft({ before, after: outcome.scenes, rootSceneId: scene.id, cuts: cutsIn(outcome.results), ripple: false, applied: changes }) : undefined;
	if (kept) await noteDraft(projectId, kept.version.id, { at: appliedAt, changes, staged }).catch((error) => console.error(`Could not note a draft with its version (${projectId}):`, error));
	await writeServerSnapshot(workspace, projectId, signal);
	// What the draft left to look at, as an editor tab says it (bridge-drafts.ts).
	const rootAfter = outcome.scenes.find(({ id }) => id === scene.id);
	const checks = change.length && rootAfter ? checksOrNone({
		before: { root: scene, scenes: before }, after: { root: rootAfter, scenes: outcome.scenes },
		// The stored type is the editor's media type.
		assets: media as ReviewMedia[], canvas, fps: frameRateToFloat(project.settings.fps), background: project.settings.background,
		measure: createCanvas(1, 1).getContext("2d") as unknown as CanvasRenderingContext2D,
	}) : [];
	return finish({
		ok: true, applied: true, saved: true, savedAt: new Date().toISOString(), seq: posted.seq, ...(kept && { versionBefore: kept.version.id }), ...(!change.length && { timelineChanged: false }),
		...(posted.refused.length && { refused: posted.refused }), ...(checks.length > 0 && { checks }), results: outcome.results,
	});
}
