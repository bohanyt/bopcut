// Agent drafts: reads `draft.json`, loads its assets, applies it as one Undo step and reports the result.
import { getDraftRejectionDescription, localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
import { appliedSummary, changedOutOfView, unchangedSummary } from "./applied-summary";
import { showAppliedDraft } from "./applied-draft";
import { draftHistory, snapshotHistory } from "./history";
import { answeredRevs, markAnswered, wasAnswered } from "./answered";
import { evidenceImage } from "./evidence";
import { replacementOf } from "./replace-media-op";
import type { BannedMedia } from "./asset-facts-server";
import { freezePoint, freezeStill } from "./freeze";
import { getFontsForElements } from "@/timeline/element-utils";
import { readFrameImage } from "@/timeline/freeze-frame-action";
import { stillFileName } from "@/timeline/freeze-frame";
import { canFollowFace, type FollowedClip } from "@/reframe/follow-trace";
import { openGray, readGrayFrames } from "@/reframe/read-frames";
import { followForDraft } from "./face-follow-prep";
import { pointForDraft, type PointSeen } from "./point-follow-prep";
import { fillScreenColors } from "./key-color-prep";
import { fillLuts } from "./lut-prep";
import { screenColorOf } from "@/effects/green-screen/clip-picture";
import { isAgentPage } from "./editing-client";
import { shotsForDraft, type ShotPlan } from "./split-shots-prep";
import { coverForDraft, type CoverParts } from "./cover-prep";
import { readSubjectBox } from "@/cover/make-cover";
import { type MediaFile, readMediaBytes } from "@/media/media-file";
import { askClipTool, loadClipTool, readToolFile, safeFileName, useClipTools } from "@/editing/clip-tool";
import { lineUpsForDraft } from "./line-up-prep";
import { useTakeWordsStatus, wordsServiceAvailable } from "@/recording/take-words";
import { wordsFromScript } from "@/revoice/script-words";
import { ownTemplatesForDraft } from "./own-templates";
import { fillPictureFields, templateMediaType } from "./picture-prep";
import { ownTemplate } from "@/templates/own";
import { TemplateGone } from "@/templates/own-types";
import { addTemplatePictures } from "@/templates/pictures";
import { modelPartsForDraft } from "./model-parts";
import { recordingElements } from "./multicam-media";
import { requestLineUp } from "@/multicam/line-up-request";
import { readSceneSignal } from "@/timeline/scene-cut-frames";
import { EditorCore } from "@/core";
import { storageService } from "@/services/storage/service";
import { isModelFile } from "@/media/media-utils";
import { type SourceWord, parseSourceWords } from "@/media/words";
import { loadedGroundHeight } from "@/model3d/graphics";
import { audioTrackOf } from "@/media/audio-track";
import { countAudioTracks } from "@/media/audio-track-choice";
import { isAudioTrackIndex } from "./draft-ops/media";
import { toast } from "sonner";
import { loadElementIcon } from "./icons";
import { type AgentElement, type LoadedMedia, assetKey, fittedTextFamily } from "./elements";
import { AssetLoadError, checkExistingMediaReadable, existingAgentMedia, loadAgentAsset } from "./asset-loading";
import { assetFailureReport, type UndecodableVideo } from "./asset-failures";
import { walkAgentElements } from "./compound-content";
import { type Draft, type DraftOp, computeAgentDraft } from "./draft";
import type { TypingSounds } from "./draft-ops/typing-sound";
import { typingFile, typingName } from "@/editing/typing-sound";
import { type TextTyping, typingSeconds } from "@/sounds/text-typing";
import type { TimelineElement, TScene } from "@/timeline";
import { AgentDraftCommand } from "./draft-command";
import { cutsIn } from "./draft-cuts";
import { checksOrNone } from "./after-draft-checks";
import { frameRateToFloat } from "@/fps/utils";
import { stagedDraft } from "./staged-draft";
import { captionsForDraft } from "./captions-prep";
import { applyRestoreVersion, restoresVersion } from "./restore-version-draft";
import { keepVersion } from "@/project/versions";
import { rememberVisit } from "@/project/last-visits";
import { getReachableScenes, resolveMatch, selectionInScene } from "./scene-graph";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import type { SaveSession } from "@/core/managers/save-manager";
import type { TProject } from "@/project/types";
import { loadTextPresets } from "@/text/presets";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { waitAtMost, waitWithAbort } from "@/utils/abort";
import { resolveCaptionPreset } from "./captions";
import { mixCanvas, sceneCanvas } from "@/timeline/mixes";
import { getUserScenes } from "@/timeline/compound";
import { MORE_DRAFTS_HEADER } from "./inbox-types";
import { REQUEST_WAIT_MS, agentReadiness, agentRootScene, errorText, mediaNames, mediaWords, stateMeta, timelineBusy, whenAgentReady, whenPreviewEnds, withoutEditLog } from "./bridge-core";

// An agent draft is a list of per-item operations, protecting human edits (see AGENT.md and draft.ts).
// Times are in seconds; inside a compound clip they are relative to its content. The whole draft is one Undo step.
/** Draft results that did not reach the server (it was restarting, or failed to store them): posted again by later polls. */
const unpostedDrafts: Record<string, unknown>[] = [];

/**
 * A result too large for the server to store (a draft of very many ops): its outcome without the result of
 * each op, and how many there were, so the agent still learns how the draft went.
 */
export function withoutOpResults(body: Record<string, unknown>): Record<string, unknown> {
	const { results, ...outcome } = body;
	return { ...outcome, results: [], resultsTooLarge: Array.isArray(results) ? results.length : 0 };
}

/** Posts a result; false when it should be posted again (no server, a server error, or no answer in time). */
async function postDraftResult(body: Record<string, unknown>): Promise<boolean> {
	const post = (value: Record<string, unknown>) => fetch("/api/agent/applied", {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
		signal: AbortSignal.timeout(REQUEST_WAIT_MS),
	}).then((response) => response.status, () => 0);
	let status = await post(body);
	// Refused as too large: posting it again would be refused again, so it goes without what Reject needs of the
	// draft, then also without the op results.
	const { staged, ...result } = body;
	if (status === 413 && staged) status = await post(result);
	if (status === 413) status = await post(withoutOpResults(result));
	return status > 0 && status < 500;
}

/**
 * Project sessions whose draft (read by the poller) is being applied. A poll waits only for its own
 * session's: once another project is open, an earlier project's draft has only that project's work left.
 */
const applyingIn = new Set<number>();
/**
 * Revs this tab applied or is applying, in any project session. draft.json keeps a draft until its result
 * is posted, so a draft without a projectId that is still finishing in a closed project, or whose result
 * waits to be posted, must not apply again in the next one. A rev whose result is posted stays claimed
 * until the reads of draft.json that started before that are done: they may still hold it.
 */
const claimed = new Set<string>();
const finished = new Set<string>();
let reads = 0;
const isClaimed = (rev: string) => claimed.has(rev) || unpostedDrafts.some((body) => body.rev === rev);
function releaseFinished() {
	if (reads) return;
	for (const rev of finished) claimed.delete(rev);
	finished.clear();
}
let flushing = false;
async function reportResult(body: Record<string, unknown>): Promise<void> {
	// It was shown here, so the next visit does not tell of it (while-away.ts). Not yet in a tab nobody is looking at:
	// its card goes when the browser drops the tab, and leaving it once seen counts as the visit (playhead-memory.ts).
	if (body.applied === true && !globalThis.document?.hidden && typeof body.projectId === "string" && !isAgentPage() && EditorCore.getInstance().project.getActiveOrNull()?.metadata.id === body.projectId) rememberVisit(body.projectId);
	if (!(await postDraftResult(body)) && applyingIn.size) unpostedDrafts.push(body);
}

/** Picks up the next waiting draft of the open project (when woken, and every 2 s while busy; exported for tests). */
export async function pollDraft() {
	const editor = EditorCore.getInstance();
	if (applyingIn.has(editor.project.getSession()) || flushing) return;
	if (unpostedDrafts.length) {
		// Each result is posted again first, but one the server keeps refusing holds up neither the others
		// nor new drafts: the server orders results by when their drafts were queued, and an unposted rev is
		// not applied again.
		flushing = true;
		try {
			for (const body of [...unpostedDrafts]) {
				if (!(await postDraftResult(body))) continue;
				unpostedDrafts.splice(unpostedDrafts.indexOf(body), 1);
				if (typeof body.rev === "string") {
					claimed.add(body.rev);
					finished.add(body.rev);
				}
			}
		} finally {
			flushing = false;
			releaseFinished();
		}
	}
	const project = editor.project.getActiveOrNull();
	if (!project) return;
	if (timelineBusy()) return; // a human is dragging: wait until release
	if (!agentReadiness().ready) return; // media still loading or a save pending: the draft waits
	reads++;
	let claim: Awaited<ReturnType<typeof claimDraft>>;
	try {
		claim = await claimDraft(project.metadata.id);
	} finally {
		reads--;
		releaseFinished();
	}
	if (!claim) return;
	const { draft, session, rootSceneId, more } = claim;
	try {
		await applyDraft(draft, { session, rootSceneId });
	} finally {
		applyingIn.delete(session.session);
		finished.add(draft.rev);
		releaseFinished();
		// Another agent's draft waits behind it: no wake-up comes for that one any more. Read once this one is saved.
		if (more) void whenAgentReady().then(pollDraft);
	}
}

const claimTab = globalThis.crypto.randomUUID();

/** Whether this tab may apply the draft: no other editor took it. A server that does not answer leaves it to the tab. */
async function claimOnServer(rev: string, projectId: string): Promise<boolean> {
	try {
		const response = await fetch("/api/agent/draft-claim", {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rev, tab: claimTab, ...(isAgentPage() && { hiddenFor: projectId }) }), signal: AbortSignal.timeout(REQUEST_WAIT_MS),
		});
		const answer: unknown = response.ok ? await response.json() : null;
		return !(answer && typeof answer === "object" && "claimed" in answer && answer.claimed === false);
	} catch {
		return true;
	}
}

/** The timeline a draft edits: the Mix it names (`sceneId`), else the root timeline of the editor. */
function draftRoot(draft: Draft | null | undefined) {
	if (typeof draft?.sceneId !== "string") return agentRootScene();
	return getUserScenes({ scenes: EditorCore.getInstance().scenes.getScenes() }).find(({ id }) => id === draft.sceneId) ?? null;
}

/** Reads the project's next draft and claims it for the open session, or null when there is none to apply there. `more`: others wait behind it. */
async function claimDraft(projectId: string): Promise<{ draft: Draft; session: DraftSession; rootSceneId: string | null; more: boolean } | null> {
	// The session is taken before the fetch: a project opened while the draft is read is not the
	// one this poll was for, and the draft is left for the next poll (not marked seen, not refused).
	const session = currentSession();
	const openRoot = agentRootScene()?.id ?? null;
	const key = `agent-draft-${projectId}`;
	const query = new URLSearchParams({ projectId, tab: claimTab });
	// Those this tab answered already may still wait there: they do not hold up the ones behind them.
	for (const rev of new Set([...claimed, ...unpostedDrafts.map((body) => String(body.rev)), ...answeredRevs(key)])) query.append("skip", rev);
	let draft: Draft | null = null;
	let more = false;
	try {
		const response = await fetch(`/api/agent/draft?${query}`, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_WAIT_MS) });
		more = response.headers.has(MORE_DRAFTS_HEADER);
		draft = await response.json();
	} catch {
		return null;
	}
	if (!draft?.rev || (draft.projectId && draft.projectId !== projectId)) return null;
	if (!session || draftSessionError({ draft, queued: session, now: currentSession() })) return null;
	// A root switch can also make the editor unready. Refuse this draft before a later poll can retarget it.
	if (openRoot === (agentRootScene()?.id ?? null) && !agentReadiness().ready) return null;
	const rootSceneId = typeof draft.sceneId === "string" ? draft.sceneId : openRoot;
	// The person's tab and a hidden editor are separate browsers: the server hands the draft to one of them.
	if (!(await claimOnServer(draft.rev, projectId))) return null;
	// Another poll that ran meanwhile applied a draft, or this tab applied this one (in any project): this one was read before that.
	if (applyingIn.has(session.session) || flushing || isClaimed(draft.rev) || wasAnswered(key, draft.rev)) return null;
	markAnswered(key, draft.rev);
	applyingIn.add(session.session);
	claimed.add(draft.rev);
	return { draft, session, rootSceneId, more };
}

// Drafts run one at a time, whoever calls applyDraft (the poller or the console). Once the project a draft
// was queued in is closed, all that is left of it is that project's own work (an upload to finish, its
// rollback, its save and result): drafts for other projects stop waiting for it then. A later draft for
// the same project still waits for all of it, so an old rollback never runs after a newer draft there.
let draftQueue: Promise<void> = Promise.resolve();
const projectQueues = new Map<string, Promise<void>>();

/** Resolves once `done` settles or `signal` aborts, whichever is first. */
function releasedBy(done: Promise<void>, signal: AbortSignal): Promise<void> {
	if (signal.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const release = () => resolve();
		signal.addEventListener("abort", release, { once: true });
		void done.then(() => {
			signal.removeEventListener("abort", release);
			resolve();
		});
	});
}

/** Elements an op builds (with compound content), whose icons and assets load before the timeline changes. */
function elementsOf(op: DraftOp): AgentElement[] {
	if (op?.op === "add") return op.element ? [...walkAgentElements([op.element])] : [];
	if (op?.op === "replace") return op.element && typeof op.element === "object" ? [...walkAgentElements([op.element as AgentElement])] : [];
	if (op?.op === "compound") return [...walkAgentElements([...(op.main ?? []), ...(op.overlay ?? []).flatMap((t) => t.elements ?? []), ...(op.audio ?? []), ...(op.elements ?? [])])];
	if (op?.op === "multicam" || op?.op === "replace-voice") return recordingElements(op);
	// The screenshot loads like an add's asset; its highlighters are graphics and need nothing loaded.
	if (op?.op === "evidence") return [evidenceImage(op)];
	// The new file of a replace-media loads like an add's asset (or is a file of the project).
	if (op?.op === "replace-media") return [replacementOf(op)];
	// The frozen frame is read from the clip's own media (below), not loaded as an asset.
	return [];
}

const opLabel = (op: DraftOp) => (op?.op === "add" ? { name: op.element?.name } : { agentId: (op as { agent_id?: string })?.agent_id });

/**
 * Applies a draft as one Undo step; drafts run one after another. Every icon and asset (and every
 * `mediaId`) is loaded before the timeline changes, and imported assets stay private (staged) until
 * the draft commits: if anything fails, nothing is applied, the staged imports are deleted (nothing
 * can be using them), and every failure is reported, including files that could not be removed.
 * Once applied, the project is saved before the result is written, so `draft-result.json` with
 * `saved: true` means the change is in project.json on disk.
 */
export function applyDraft(draft: Draft, { session = currentSession(), rootSceneId = typeof draft?.sceneId === "string" ? draft.sceneId : agentRootScene()?.id ?? null }: { session?: DraftSession | null; rootSceneId?: string | null } = {}): Promise<void> {
	// A queued draft keeps its project session and root. Its result is ordered by when it was queued.
	const startedAt = queueTime();
	const now = currentSession();
	// For a session that is closed already (or none), the draft is refused at once and changes nothing:
	// it neither waits in the queue nor holds it up.
	if (!session || now?.projectId !== session.projectId || now.session !== session.session) {
		return applyDraftNow(draft, session, rootSceneId, startedAt);
	}
	const project = session.projectId;
	const run = Promise.all([draftQueue, projectQueues.get(project)]).then(() => applyDraftNow(draft, session, rootSceneId, startedAt));
	const done = run.then(() => {}, () => {});
	projectQueues.set(project, done);
	void done.then(() => {
		if (projectQueues.get(project) === done) projectQueues.delete(project);
	});
	draftQueue = releasedBy(done, EditorCore.getInstance().project.getSessionSignal());
	return run;
}

let lastQueued = 0;
/** When a draft was queued, strictly later than the one before it, so results order without ties. */
function queueTime(): string {
	lastQueued = Math.max(Date.now(), lastQueued + 1);
	return new Date(lastQueued).toISOString();
}

const usedMediaIds = mediaIdsInScenes;

/** The project's media with banned spans, or null when the server could not say (the draft then goes on unchecked). */
async function loadBannedMedia(projectId: string): Promise<BannedMedia | null> {
	try {
		const response = await fetch(`/api/agent/banned?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_WAIT_MS) });
		if (response.ok) return (await response.json()) as BannedMedia;
	} catch {}
	console.warn("Banned spans could not be read; the draft is not checked against them.");
	return null;
}

/** The project session a draft was queued in: its project id and the project manager's session. */
export type DraftSession = { projectId: string; session: number };

/** The project session open now, or null. */
function currentSession(): DraftSession | null {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	return projectId ? { projectId, session: editor.project.getSession() } : null;
}

/** Why a draft cannot run in the session open now, or null when it can. */
export function draftSessionError({ draft, queued, now }: { draft: Pick<Draft, "projectId">; queued: DraftSession | null; now: DraftSession | null }): string | null {
	if (!queued) return "no project was open when the draft was queued";
	if (!now || now.projectId !== queued.projectId || now.session !== queued.session) return "another project was opened before the draft ran; nothing was applied";
	if (draft.projectId !== undefined && draft.projectId !== null && draft.projectId !== queued.projectId) return `the draft is for project ${String(draft.projectId)}, not the open one; nothing was applied`;
	return null;
}

async function applyDraftNow(draft: Draft, session: DraftSession | null, rootSceneId: string | null, startedAt: string) {
	const editor = EditorCore.getInstance();
	const reportDraft = (body: Record<string, unknown>) => reportResult({ ...body, startedAt });
	const project = editor.project.getActiveOrNull();
	const active = editor.scenes.getActiveSceneOrNull();
	const refused = draftSessionError({ draft, queued: session, now: currentSession() });
	if (refused) {
		const projectId = session?.projectId ?? project?.metadata.id;
		const ops: DraftOp[] = Array.isArray(draft?.ops) ? draft.ops : [];
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: localizeErrorDetail(refused, getBrowserTranslator()),
		});
		await reportDraft({ rev: draft.rev, label: draft.label, appliedAt: new Date().toISOString(), projectId, ok: false, applied: false, error: refused, results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}
	const rootBefore = draftRoot(draft)?.id;
	if (project && active && !rootBefore && typeof draft?.sceneId === "string") {
		// The draft names a Mix this project does not have (it may have been deleted).
		const error = `no scene ${draft.sceneId} in this project (list_mixes lists them); nothing was applied`;
		const ops: DraftOp[] = Array.isArray(draft?.ops) ? draft.ops : [];
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: localizeErrorDetail(error, getBrowserTranslator()),
		});
		await reportDraft({ rev: draft.rev, label: draft.label, appliedAt: new Date().toISOString(), projectId: project.metadata.id, ok: false, applied: false, error, results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}
	if (!project || !active || !rootBefore) {
		// The project is between its read and its timeline (opening): said, so the caller can resend.
		const error = "the project was still opening when the draft ran; nothing was applied, resend";
		const ops: DraftOp[] = Array.isArray(draft?.ops) ? draft.ops : [];
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: localizeErrorDetail(error, getBrowserTranslator()),
		});
		await reportDraft({ rev: draft.rev, label: draft.label, appliedAt: new Date().toISOString(), projectId: session?.projectId ?? project?.metadata.id, ok: false, applied: false, error, results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}
	const projectId = project.metadata.id;
	const importSession = { projectId, signal: editor.project.getSessionSignal() };
	const ops: DraftOp[] = Array.isArray(draft?.ops) ? structuredClone(draft.ops) : [];
	const report = (body: Record<string, unknown>) =>
		reportDraft({ rev: draft.rev, label: draft.label, appliedAt: new Date().toISOString(), projectId, ...body });

	// A draft's base must describe the target timeline before anything is imported.
	const snapshot = typeof draft.basedOn === "string" ? snapshotHistory.state(draft.basedOn) : null;
	const base = typeof draft.basedOn === "string" ? snapshotHistory.get(draft.basedOn) : undefined;
	// A draft for a named Mix may be planned from a snapshot of another (its base covers every scene).
	const otherRoot = snapshot?.rootSceneId !== rootBefore && typeof draft.sceneId !== "string";
	if (draft.basedOn !== undefined && (!snapshot || !base || snapshot.projectId !== projectId || otherRoot)) {
		const error = typeof draft.basedOn !== "string"
			? "basedOn must be the syncedAt string of a snapshot"
			: !snapshot || !base
				? "basedOn is unknown (the editor reloaded or the snapshot is too old); re-read the snapshot and resend"
				: "basedOn belongs to a different project or root scene; re-read the snapshot and resend";
		const results = ops.map((op) => ({ op: op?.op, ...opLabel(op), ...(op && "match" in op && op.match !== undefined ? { match: op.match } : {}), ok: false, stale: true, error }));
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: localizeErrorDetail(error, getBrowserTranslator()),
		});
		await report({ sceneId: rootBefore, ok: false, applied: false, stale: true, error, results });
		return;
	}
	if (rootBefore !== rootSceneId) {
		const error = "another scene was opened before the draft ran; nothing was applied, resend";
		await report({ sceneId: rootBefore, ok: false, applied: false, error, results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}

	if (restoresVersion(ops)) {
		return report({ sceneId: rootBefore, ...(await applyRestoreVersion({ draft, ops })) });
	}

	// Load icons and assets first (async), then change the timeline at once.
	const media = new Map<AgentElement, LoadedMedia>();
	const byPath = new Map<string, Promise<LoadedMedia>>();
	// Project media a draft places again: why each one's file can no longer be read (null when it can).
	const unreadable = new Map<string, Promise<Error | null>>();
	let presets: ReturnType<typeof loadTextPresets> | undefined;
	// Every import attempted, recorded before anything is written (also those whose save failed).
	const staged: string[] = [];
	/** The LUTs loaded for effects. */
	const luts = new Set<string>();
	/** What the files are that fill in templates, by their media id. */
	const pictures = new Map<string, string>();
	const failures: (string | undefined)[] = [];
	// Each op's videos the browser could not decode, by path: the codec, alpha and target as data.
	const undecodable: Map<string, UndecodableVideo>[] = [];
	// What following the face of each face-follow op found, or why not (the op then fails alone).
	const follows = new Map<DraftOp, FollowedClip[] | string>();
	// Where the point of each follow-point op was found, or why not (the op then fails alone).
	const points = new Map<DraftOp, PointSeen | string>();
	// Where each split-shots op's clip changes shot, or why not (the op then fails alone).
	const shots = new Map<DraftOp, ShotPlan | string>();
	// The frame and cut-out subject of each cover op, or why it has none (the op then fails alone).
	const covers = new Map<DraftOp, CoverParts | string>();
	// Element trees are walked once, before anything is imported: a malformed tree (e.g. a null element
	// inside a compound) fails its op instead of throwing after assets were staged.
	const opElements = ops.map((op): AgentElement[] | Error => {
		try {
			return elementsOf(op);
		} catch (error) {
			return error instanceof Error ? error : new Error(String(error));
		}
	});
	const elementsOfOp = (i: number): AgentElement[] => {
		const elements = opElements[i];
		return elements instanceof Error ? [] : elements;
	};
	// A file used several times is imported once: words given on any of its references go with it.
	const wordsByAsset = new Map<string, unknown>();
	for (const walked of opElements) {
		if (walked instanceof Error) continue;
		for (const e of walked) {
			if (e?.asset && typeof e.asset !== "string" && e.asset.words !== undefined && !wordsByAsset.has(assetKey(e.asset))) wordsByAsset.set(assetKey(e.asset), e.asset.words);
			// The file of each project media placed is asked for once, all of them together.
			const id = e?.mediaId;
			if (typeof id === "string" && !unreadable.has(id)) {
				unreadable.set(id, checkExistingMediaReadable(id).then(() => null, (error) => (error instanceof Error ? error : new Error(String(error)))));
			}
		}
	}
	// `words` ops are stored before the timeline changes (then a draft never reports words it could not
	// store); a draft that does not apply puts the previous words back.
	const previousWords = new Map<string, SourceWord[] | undefined>();
	/** Puts back the words of every media whose words this draft stored; what could not be put back. */
	// `audio-track` ops likewise, with the words they remove (in previousWords).
	const previousTracks = new Map<string, { track: number; tracks: number }>();
	const chosenTracks = new Map<string, { track: number; tracks: number }>();
	const restoreWords = async () => {
		const failed: { id: string; error: string }[] = [];
		for (const [id, { track, tracks }] of previousTracks) {
			try {
				await storageService.setMediaAudioTrack({ projectId, id, track, tracks });
				// The project may have been opened again meanwhile, and loaded the draft's track.
				const shown = editor.project.getActiveOrNull()?.metadata.id === projectId ? editor.media.getAssets().find((asset) => asset.id === id) : undefined;
				if (shown && audioTrackOf(shown) !== track) editor.media.setMediaAudioTrack({ id, track, tracks });
			} catch (error) {
				failed.push({ id: `track:${id}`, error: errorText(error) });
			}
		}
		for (const [id, words] of previousWords) {
			try {
				await storageService.setMediaWords({ projectId, id, words });
				// The project may have been opened again meanwhile, and loaded the draft's words.
				editor.media.storedMediaWords({ projectId, id, words });
			} catch (error) {
				failed.push({ id: `words:${id}`, error: errorText(error) });
			}
		}
		return failed;
	};
	for (const [i, op] of ops.entries()) {
		// The media of another project is not what the next ops are about (the draft is refused below).
		if (draftSessionError({ draft, queued: session, now: currentSession() })) break;
		const errors: string[] = [];
		const walked = opElements[i];
		if (walked instanceof Error) {
			failures[i] = `invalid elements: ${walked.message}`;
			continue;
		}
		if (op.op === "words") {
			const target = editor.media.getAssets().find((asset) => asset.id === op.mediaId);
			const words = parseSourceWords(op.words);
			if (!target) failures[i] = `media not in project: ${String(op.mediaId)}`;
			else if (!words) failures[i] = "words must be a list of {text, start, end} in seconds";
			else {
				const before = previousWords.has(target.id) ? previousWords.get(target.id) : target.words;
				try {
					await storageService.setMediaWords({ projectId, id: target.id, words });
					// Only words that were stored are put back.
					if (!previousWords.has(target.id)) previousWords.set(target.id, before);
				} catch (error) {
					failures[i] = `words not stored: ${errorText(error)}`;
				}
			}
			continue;
		}
		if (op.op === "audio-track") {
			const target = editor.media.getAssets().find((asset) => asset.id === op.mediaId);
			const { track } = op;
			if (!target) failures[i] = `media not in project: ${String(op.mediaId)}`;
			else if (!isAudioTrackIndex(track)) failures[i] = "track must be a whole number from 0 (the first audio track)";
			else {
				const tracks = target.type === "image" ? 0 : await countAudioTracks(target.file);
				if (track >= tracks) failures[i] = `${target.name} has ${tracks} audio ${tracks === 1 ? "track" : "tracks"} (track ${track} asked; the first is 0)`;
				else {
					const before = { track: audioTrackOf(target), tracks: target.audioTracks ?? tracks };
					const wordsBefore = previousWords.has(target.id) ? previousWords.get(target.id) : target.words;
					try {
						await storageService.setMediaAudioTrack({ projectId, id: target.id, track, tracks });
						// Only what was stored is put back.
						if (!previousTracks.has(target.id)) previousTracks.set(target.id, before);
						if (!previousWords.has(target.id)) previousWords.set(target.id, wordsBefore);
						chosenTracks.set(target.id, { track, tracks });
					} catch (error) {
						failures[i] = `audio track not stored: ${errorText(error)}`;
					}
				}
			}
			continue;
		}
		if (op.op === "face-follow") {
			// The clip's frames are read and the point followed now. A match that is not such a clip is left
			// to the op itself, which then fails alone.
			const found = resolveMatch(editor.scenes.getScenes(), rootBefore, op.match);
			if (!("hit" in found) || found.hit.sceneId !== rootBefore || !canFollowFace(found.hit.element)) continue;
			const { element: clip, track } = found.hit;
			const asset = editor.media.getAssets().find(({ id }) => id === clip.mediaId);
			const file = asset?.file;
			follows.set(op, await followForDraft({
				op, clip, track, media: asset, readFrames: file ? (request) => readGrayFrames({ ...request, file }) : null,
				canvas: sceneCanvas({ scenes: editor.scenes.getScenes(), sceneId: rootBefore, projectCanvas: project.settings.canvasSize }),
			}));
			continue;
		}
		if (op.op === "follow-point") {
			const assetOf = (id: string) => editor.media.getAssets().find((asset) => asset.id === id);
			const seen = await pointForDraft({
				op, earlier: ops.slice(0, i), scenes: editor.scenes.getScenes(), rootSceneId: rootBefore, fps: project.settings.fps, sizeOf: assetOf, signal: importSession.signal,
				canvas: sceneCanvas({ scenes: editor.scenes.getScenes(), sceneId: rootBefore, projectCanvas: project.settings.canvasSize }),
				open: async (id) => {
					const file = assetOf(id)?.file;
					return file ? openGray(file) : null;
				},
			});
			if (seen !== undefined) points.set(op, seen);
			continue;
		}
		if (op.op === "split-shots") {
			// The clip's frames are read and its shot changes found now; a match that is not a root video
			// clip is left to the op itself, which then fails alone.
			const found = resolveMatch(editor.scenes.getScenes(), rootBefore, op.match);
			const clip = "hit" in found && found.hit.sceneId === rootBefore && found.hit.element.type === "video" ? found.hit.element : null;
			if (!clip) continue;
			const file = editor.media.getAssets().find(({ id }) => id === clip.mediaId)?.file;
			shots.set(op, await shotsForDraft({ op, clip, fps: project.settings.fps, read: file ? (times) => readSceneSignal({ file, times }) : null }));
			continue;
		}
		if (op.op === "cover") {
			// The frame is read and imported (staged), and its subject cut out of it, as the menu's cover does.
			const save = async (file: Blob, name: string) => {
				const imported = await editor.media.importFile({ session: importSession, file: new File([file], `${safeFileName(name)}.png`, { type: "image/png" }), name, ratchetFps: false, stagedIds: staged });
				if (!imported) throw new Error("the picture could not be saved");
				return { mediaId: imported.id, name, width: imported.width, height: imported.height, file: imported.file };
			};
			const failed = "the server gave no cutout";
			const saved = new Map<string, MediaFile>();
			try {
				if (op.subject !== false) await loadClipTool("cutout");
				covers.set(op, await coverForDraft({
					op, scenes: editor.scenes.getScenes(), rootSceneId: rootBefore, assets: editor.media.getAssets(),
					canvas: sceneCanvas({ scenes: editor.scenes.getScenes(), sceneId: rootBefore, projectCanvas: project.settings.canvasSize }),
					saveFrame: async ({ name, asset, seconds }) => save(await readFrameImage({ file: asset.file, time: seconds }), `${name} cover ${seconds.toFixed(2)}s`),
					cutOut: useClipTools.getState().cutout ? async ({ mediaId, name }) => {
						const { cutout } = await askClipTool<{ cutout: string }>({ tool: "cutout", body: { projectId, mediaId }, signal: importSession.signal, failed });
						const { file, ...picture } = await save(await readToolFile({ path: cutout, signal: importSession.signal, failed }), `${name} subject`);
						saved.set(picture.mediaId, file);
						return picture;
					} : null,
					readBox: ({ mediaId }) => readSubjectBox(saved.get(mediaId)!),
				}));
			} catch (error) {
				failures[i] = `cover: ${errorText(error)}`;
			}
			continue;
		}
		if (op.op === "freeze") {
			// The frame at `at` is read and imported (staged) like an asset. A match or moment that does not
			// work is left to the op itself, which then fails alone (unless the draft is atomic).
			const found = resolveMatch(editor.scenes.getScenes(), rootBefore, op.match);
			const clip = "hit" in found && found.hit.sceneId === rootBefore && found.hit.element.type === "video" ? found.hit.element : null;
			let point: ReturnType<typeof freezePoint> | null = null;
			try {
				if (clip) point = freezePoint({ op, clip, fps: project.settings.fps });
			} catch {}
			if (!clip || !point) continue;
			try {
				const source = editor.media.getAssets().find(({ id }) => id === clip.mediaId);
				if (!source?.file) throw new Error("the clip's media is not loaded");
				const png = await readFrameImage({ file: source.file, time: point.sourceSeconds });
				const name = stillFileName(clip.name, point.sourceSeconds);
				const imported = await editor.media.importFile({ session: importSession, file: new File([png], name, { type: "image/png" }), ratchetFps: false, stagedIds: staged });
				if (!imported) throw new Error("the frame could not be saved");
				const still = freezeStill(op);
				still.sourceSeconds = point.sourceSeconds;
				media.set(still, { id: imported.id, type: "image", width: imported.width, height: imported.height });
			} catch (error) {
				failures[i] = `freeze: ${errorText(error)}`;
			}
			continue;
		}
		if (op.op === "set" && op.caption?.preset) {
			try {
				op.caption = resolveCaptionPreset(op.caption, await (presets ??= loadTextPresets()));
			} catch (error) {
				errors.push(`caption: ${errorText(error)}`);
			}
		}
		for (const e of walked) {
			if (!e || typeof e !== "object") {
				errors.push("an element is not an object");
				continue;
			}
			try {
				if (e.caption?.preset) e.caption = resolveCaptionPreset(e.caption, await (presets ??= loadTextPresets()));
				if (e.icon) await loadElementIcon(e);
				if (e.mediaId !== undefined) {
					if (typeof e.mediaId !== "string") throw new Error("mediaId must be a string");
					const loaded = existingAgentMedia(e);
					const failed = await unreadable.get(loaded.id);
					if (failed) throw failed;
					media.set(e, loaded);
				} else if (e.asset && typeof e.asset !== "string") {
					const asset = e.asset;
					const key = assetKey(asset);
					const withWords = wordsByAsset.has(key) ? { ...asset, words: wordsByAsset.get(key) as SourceWord[] } : asset;
					if (!byPath.has(key)) byPath.set(key, loadAgentAsset({ session: importSession, asset: withWords, stagedIds: staged }));
					media.set(e, await byPath.get(key)!);
				}
			} catch (error) {
				errors.push(`${e.agent_id ?? e.name}: ${errorText(error)}`);
				if (error instanceof AssetLoadError && error.video) (undecodable[i] ??= new Map()).set(error.path, { path: error.path, ...error.video });
			}
		}
		if (!errors.length) {
			try {
				await fillLuts({
					op, elements: walked, typeOf: (id) => editor.media.findAsset(id)?.type,
					load: async (asset) => {
						if (typeof asset === "string") throw new Error(`asset must be an object with path and name, not ${JSON.stringify(asset)}`);
						const key = assetKey(asset);
						if (!byPath.has(key)) byPath.set(key, loadAgentAsset({ session: importSession, asset, stagedIds: staged }));
						const loaded = await byPath.get(key)!;
						luts.add(loaded.id);
						return loaded;
					},
				});
			} catch (error) {
				errors.push(errorText(error));
			}
		}
		if (!errors.length) {
			try {
				await fillPictureFields(op, async (asset) => {
					const key = assetKey(asset);
					if (!byPath.has(key)) byPath.set(key, loadAgentAsset({ session: importSession, asset, stagedIds: staged }));
					const loaded = await byPath.get(key)!;
					pictures.set(loaded.id, templateMediaType({ type: loaded.type, name: loaded.retrieved?.path ?? asset.path ?? "" }));
					return loaded;
				});
			} catch (error) {
				errors.push(errorText(error));
			}
		}
		// A green screen without a color takes the one in the clip's own picture.
		if (!errors.length) await fillScreenColors({
			op, elements: walked, mediaIdOf: (e) => media.get(e)?.id, scenes: editor.scenes.getScenes(), rootSceneId: rootBefore,
			read: ({ mediaId, seconds }) => screenColorOf({ media: editor.media.findAsset(mediaId), seconds }),
		});
		if (errors.length) failures[i] = errors.join("; ");
	}
	/**
	 * Removes staged imports (all, or those `keep` does not need) and reports what could not be removed.
	 * Without `keep` the draft does not apply: stored words are put back too.
	 */
	const discard = async (keep?: Set<string>) => {
		const wordsFailed = keep ? [] : await restoreWords();
		const drop = staged.filter((id) => !keep?.has(id));
		if (drop.length === 0 && wordsFailed.length === 0) return null;
		const cleanup = drop.length ? await editor.media.discardStagedMediaAssets({ ids: drop }) : { removed: [], failed: [] };
		// Words that could not be put back count as not rolled back, like files that could not be removed.
		return { ...cleanup, failed: [...cleanup.failed, ...wordsFailed] };
	};
	const cleanupNote = (cleanup: Awaited<ReturnType<typeof discard>>) => {
		const failed = cleanup?.failed ?? [];
		const words = failed.filter((entry) => entry.id.startsWith("words:")).length;
		const tracks = failed.filter((entry) => entry.id.startsWith("track:")).length;
		const files = failed.length - words - tracks;
		return [
			files ? `; ${files} imported ${files === 1 ? "file" : "files"} could not be removed from storage` : "",
			words ? `; the words of ${words} ${words === 1 ? "media file" : "media files"} could not be put back` : "",
			tracks ? `; the audio track of ${tracks} ${tracks === 1 ? "media file" : "media files"} could not be put back` : "",
		].join("");
	};
	// Loading (for example a slow URL section) took a while. If another project is open now, its timeline
	// is not the one this draft was made for, and the staged imports belong to the first project: stop here.
	// Checked again after each wait below, since a wait can also outlast the project.
	const switched = () => draftSessionError({ draft, queued: session, now: currentSession() }) !== null;
	const stopSwitched = async () => {
		const cleanup = await discard();
		await report({ ok: false, applied: false, error: "another project was opened while the draft's assets were loading; nothing was applied" + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
	};
	if (switched()) return stopSwitched();
	// New text is fitted to the frame in its font: that font comes in first (at most FONT_WAIT_MS), as for
	// frames. Before the checks below, so a project switch or a drag during the wait still stops the draft.
	const textFamilies = new Set<string>();
	for (let i = 0; i < ops.length; i++) {
		for (const e of elementsOfOp(i)) {
			const family = fittedTextFamily(e);
			if (family) textFamilies.add(family);
		}
	}
	const captionPreps = failures.some(Boolean) ? undefined : await captionsForDraft(ops, projectId);
	for (const prep of captionPreps?.values() ?? []) if (typeof prep !== "string") textFamilies.add(prep.family);
	if (switched()) return stopSwitched();
	// Captions made again keep their edge, as measured in the fonts they show in.
	const captionFonts = ops.some((op) => op?.op === "words-per-caption")
		? getFontsForElements((editor.scenes.getScenes().find(({ id }) => id === rootBefore)?.tracks.overlay ?? []).flatMap((track): TimelineElement[] => track.elements).filter((element) => element.type === "text" && element.caption)) : [];
	if ((textFamilies.size || captionFonts.length) && !failures.some(Boolean)) {
		await waitWithAbort(waitAtMost(loadFonts({ families: [...textFamilies], fonts: captionFonts }), FONT_WAIT_MS), importSession.signal).catch(() => {});
	}
	if (switched()) return stopSwitched();
	// The recordings of each line-up op, compared once the draft's own imports are stored.
	const hasSound = (id: string) => editor.media.getAssets().find((asset) => asset.id === id)?.hasAudio !== false;
	const lineUps = failures.some(Boolean) ? new Map() : await lineUpsForDraft({
		ops, scenes: editor.scenes.getScenes(), rootSceneId: rootBefore, mediaIdOf: (element) => media.get(element)?.id, hasSound,
		compare: (ids) => requestLineUp({ projectId, media: ids, signal: importSession.signal }),
	});
	if (switched()) return stopSwitched();
	// Takes of the script that no service can hear: the script has their words.
	const hearing = failures.some(Boolean) || !ops.some((op) => op?.op === "replace-voice" || op?.op === "captions") ? null : { service: await wordsServiceAvailable(), status: useTakeWordsStatus.getState() };
	const scriptWords = hearing && await wordsFromScript({
		projectId, assets: [...editor.media.getAssets(), ...staged.flatMap((id) => editor.media.findAsset(id) ?? [])].filter(({ id }) => !hearing.service || hearing.status[id] === "failed"),
	});
	if (switched()) return stopSwitched();
	// Media whose files have banned spans (asset facts), read once the draft's own imports are stored.
	const bannedMedia = await loadBannedMedia(projectId);
	const templateOf = failures.some(Boolean) ? undefined : await ownTemplatesForDraft(ops, { scenes: editor.scenes.getScenes(), rootSceneId: rootBefore }, async (id) => {
		const own = await ownTemplate(id).catch((error: unknown) => {
			if (error instanceof TemplateGone) return null;
			throw error;
		});
		return own?.file.pictures ? { ...own, media: (await addTemplatePictures({ editor, file: own.file, stagedIds: staged })).media } : own;
	});
	// What the files say of the models whose parts the draft moves, or that it lights.
	const models = failures.some(Boolean) ? undefined : await modelPartsForDraft({
		ops, elementsOf, scenes: editor.scenes.getScenes(), rootSceneId: rootBefore, mediaIdOf: (element) => media.get(element)?.id,
		open: (id) => {
			const file = editor.media.findAsset(id)?.file;
			return file ? { name: file.name, size: file.size, read: (from, to) => readMediaBytes(file, from, to, importSession.signal) } : null;
		},
	});
	/** The scene the draft edits, once nothing is being dragged; "stopped" when the draft can no longer apply (reported). */
	const rootNow = async (): Promise<ReturnType<typeof draftRoot> | "stopped"> => {
		const stop = async (error: string) => {
			const cleanup = await discard();
			await report({ ok: false, applied: false, error: error + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
			return "stopped" as const;
		};
		const left = async () => {
			await stopSwitched();
			return "stopped" as const;
		};
		if (switched()) return left();
		// The user started dragging while assets loaded: committing now would cancel the drag, so the draft
		// waits for the release (at most a minute).
		if (timelineBusy() && !(await whenPreviewEnds({ timeoutMs: 60000 }))) {
			return switched() ? left() : stop("the user kept dragging on the timeline; nothing was applied, resend");
		}
		if (switched()) return left();
		const scene = draftRoot(draft);
		// Another root scene was opened while the draft loaded or waited: its ops were meant for the first one.
		if (scene && scene.id !== rootBefore) return stop("another scene was opened before the draft applied; nothing was applied, resend");
		return scene;
	};
	const ready = await rootNow();
	if (ready === "stopped") return;
	if (failures.some(Boolean) || !ready) {
		const cleanup = await discard();
		// The ops whose assets failed come first in the error, so the cause is the first thing an agent reads.
		const failedAssets = assetFailureReport(ops.map((op) => ({ op: op?.op, ...opLabel(op) })), failures, undecodable.map((videos) => videos && [...videos.values()]));
		const count = failedAssets.failed;
		const results = failedAssets.results;
		const error = (ready ? failedAssets.error : "no scene") + cleanupNote(cleanup);
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: [ready ? getBrowserTranslator()("agentToast.assetsFailed", { count }) : getBrowserTranslator()("agentToast.noScene"), cleanup?.failed.length ? getBrowserTranslator()("agentToast.cleanupFailed") : null].filter(Boolean).join(" "),
		});
		await report({ ...(ready ? { sceneId: ready.id } : {}), ok: false, applied: false, error, rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results });
		return;
	}

	const loadedWords = new Map<string, SourceWord[]>();
	for (const loaded of media.values()) if (loaded.words) loadedWords.set(loaded.id, loaded.words);
	// The sound of each typing a typing-sound op asked for (why there is none, as a message).
	const typings = new Map<string, LoadedMedia | string>();
	const typedMedia = (id: unknown) => [...typings.values()].find((sound): sound is LoadedMedia => typeof sound !== "string" && sound.id === id);
	const typingKey = (typing: TextTyping) => JSON.stringify(typing);
	const compute = (root: TScene, before: TScene[], typing: TypingSounds) => computeAgentDraft({
		scenes: before, rootSceneId: root.id, ops, mediaFor: (e) => media.get(e) ?? typedMedia(e.mediaId), atomic: draft.atomic === true, onConflict: draft.onConflict,
		sizeOf: (mediaId) => {
			const asset = editor.media.getAssets().find(({ id }) => id === mediaId);
			return asset?.width && asset.height ? { width: asset.width, height: asset.height } : undefined;
		},
		isModel: (mediaId) => [...media.values()].some(({ id, type }) => id === mediaId && type === "model") || editor.media.getAssets().some(({ id, file }) => id === mediaId && isModelFile(file)),
		mediaType: (mediaId) => {
			const asset = editor.media.getAssets().find(({ id }) => id === mediaId);
			return asset ? templateMediaType({ type: asset.type, name: asset.file.name }) : staged.includes(mediaId) ? pictures.get(mediaId) : undefined;
		},
		groundUnder: (mediaId, params) => loadedGroundHeight(mediaId, editor.media.getAssets().find(({ id }) => id === mediaId)?.file, params),
		canvas: mixCanvas(root, project.settings.canvasSize), fps: project.settings.fps, ripple: editor.command.rippleScope === "all", base,
		// Also the words of media this draft imports (a later set can cut by them).
		wordsOf: ((project) => (id: string) => loadedWords.get(id) ?? project(id))(mediaWords()),
		scriptWordsOf: (id) => scriptWords?.get(id),
		bannedOf: bannedMedia ? (id) => bannedMedia[id] : undefined,
		followOf: (op) => follows.get(op), pointOf: (op) => points.get(op),
		shotsOf: (op) => shots.get(op), coverOf: (op) => covers.get(op), captionsOf: (op) => captionPreps?.get(op),
		lineUpOf: (op) => lineUps.get(op), templateOf, models, hasSound, typing,
	});
	if (ops.some((op) => op?.op === "typing-sound")) {
		// The text may be new in this draft: it runs once to say which sounds it needs, and again below with them.
		const asked = new Map<string, { typing: TextTyping; name: string }>();
		compute(ready, editor.scenes.getScenes(), { nameOf: typingName, mediaOf: (typing, name) => {
			const id = typingKey(typing), sound: LoadedMedia = { id, type: "audio", duration: typingSeconds(typing), hasAudio: true };
			asked.set(id, { typing, name });
			typings.set(id, sound);
			return sound;
		} });
		typings.clear();
		for (const [key, { typing, name }] of asked) {
			// No words: captions leave it out, and nothing listens to it for them.
			const sound = await editor.media.importFile({ session: importSession, file: typingFile(typing, name), name, words: [], ratchetFps: false, stagedIds: staged }).catch(() => null);
			if (switched()) return stopSwitched();
			typings.set(key, sound ? { id: sound.id, type: "audio", duration: sound.duration, hasAudio: true } : "the sound could not be saved");
		}
	}

	// The project as it was can be gone back to once Undo no longer reaches it (the tab was closed). A copy
	// that could not be kept never stops the draft.
	const kept = await keepVersion({ editor, kind: "draft", label: draft.label }).catch((error) => {
		console.warn("No earlier version was kept before the draft:", error);
		return null;
	});
	/** The draft changed nothing: the copy made for it goes. */
	const dropKept = async () => {
		if (kept?.made) await storageService.deleteProjectVersion({ projectId, versionId: kept.version.id }).catch((error) => console.warn("The version kept for the draft could not be deleted:", error));
	};
	const root = await rootNow();
	if (root === "stopped") return dropKept();
	if (!root) {
		const cleanup = await discard();
		await dropKept();
		await report({ ok: false, applied: false, error: "no scene" + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}

	// Read the scenes after loading: the human may have edited meanwhile.
	const before = editor.scenes.getScenes();
	const openScene = editor.scenes.getActiveScene(), ripple = editor.command.rippleScope === "all";
	const outcome = compute(root, before, { nameOf: typingName, mediaOf: (typing) => typings.get(typingKey(typing)) ?? "the text changed while its sound was made; send the draft again" });
	// The open scene stays open unless the draft removed the compound being edited: then the root opens.
	// A draft for another Mix than the open one leaves the editor where it is.
	const stillOpen = typeof draft.sceneId === "string" && draft.sceneId !== agentRootScene()?.id
		? outcome.scenes.some((scene) => scene.id === openScene.id)
		: getReachableScenes(outcome.scenes, root.id).some((scene) => scene.id === openScene.id);
	const openAfter = stillOpen ? openScene.id : root.id;
	// Select changed or added items so they are visible on the timeline (inside history, so redo selects them again).
	const selection = selectionInScene(outcome.scenes, openAfter, outcome.touched);
	let error: string | null = outcome.applied ? null : "an op of this atomic draft failed; nothing was applied";
	// Every op failed (for example all were stale): nothing changed, so nothing is applied or saved.
	const stale = outcome.results.some((result) => result?.stale === true);
	if (!error && outcome.results.length > 0 && !outcome.results.some((result) => result?.ok)) {
		error = stale ? "every op was stale; nothing was applied (re-read the snapshot and resend)" : "no op could be applied; nothing was applied";
	}
	// Media reused (by `mediaId`, or a file named again) must still be in the project (the human may have
	// deleted it while assets loaded); the draft's own imports are staged, not in the bin yet.
	const present = new Set(editor.media.getAssets().map((asset) => asset.id));
	const gone = [...new Set([...[...media.values()].map(({ id }) => id), ...luts])].filter((id) => !present.has(id) && !staged.includes(id));
	if (!error && gone.length) error = `media no longer in the project: ${gone.join(", ")}; nothing was applied`;
	// Staged imports the result uses; the others (only used by failed ops) are removed.
	const used = usedMediaIds(outcome.scenes);
	const publish = staged.filter((id) => used.has(id));
	let saveSession: SaveSession | null = null;
	let revision = 0;
	let written: Promise<TProject | null> = Promise.resolve(null);
	let changedSceneIds: string[] = [];
	// The draft's step in Undo, once it is on the timeline: the card above the timeline undoes it.
	let draftStep: AgentDraftCommand | null = null;
	if (!error) {
		try {
			const command = new AgentDraftCommand({ before, after: outcome.scenes, selection, openBefore: openScene.id, openAfter, wrap: withoutEditLog });
			// Published in the same task as the commit (no await in between), so nothing else can
			// pick them up first, and the timeline never shows clips without their media.
			editor.media.publishStagedMediaAssets({ ids: publish });
			try {
				changedSceneIds = command.getChangedSceneIds();
				if (changedSceneIds.length) {
					editor.command.asAgent(() => editor.command.execute({ command }));
					draftStep = command;
				}
				// What the draft changed, for changes and before/after frames (`{draft: rev}`).
				draftHistory.record(draft.rev, { ...stateMeta(root.id), scenes: before }, { ...stateMeta(root.id), scenes: editor.scenes.getScenes() });
			} catch (e) {
				editor.media.unpublishMediaAssets({ projectId, ids: publish });
				throw e;
			}
			// Same task as the commit: the open session is the draft's project (checked above), and the
			// revision counts the commit even when saving cannot start yet.
			const current = editor.save.getCurrent();
			saveSession = current?.projectId === projectId && current.session === session?.session ? current : null;
			revision = saveSession?.markDirty({ force: true }) ?? 0;
			// Waited for from here: a write that lands while the cleanup below runs still counts.
			if (saveSession) written = saveSession.whenSaved(revision);
		} catch (e) {
			error = errorText(e);
		}
	}
	if (error) {
		const cleanup = await discard();
		await dropKept();
		const t = getBrowserTranslator();
		const description = getDraftRejectionDescription({ error, stale, cleanupFailed: Boolean(cleanup?.failed.length) }, t);
		toast.error(t("agentToast.notApplied", { name: draft.label ?? draft.rev }), { description });
		await report({ sceneId: root.id, ok: false, applied: false, ...(stale ? { stale: true } : {}), error: error + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: outcome.results });
		return;
	}
	if (!changedSceneIds.length) await dropKept();
	// `timelineChanged: false`: there is no Undo step either.
	const versionBefore = !changedSceneIds.length ? { timelineChanged: false } : kept ? { versionBefore: kept.version.id } : {};
	// Tracks and words the draft set (already stored) are the media's in the editor from now on.
	for (const [id, { track, tracks }] of chosenTracks) editor.media.setMediaAudioTrack({ id, track, tracks });
	for (const [i, op] of ops.entries()) {
		const chosen = op?.op === "audio-track" ? chosenTracks.get(op.mediaId) : undefined;
		if (chosen && outcome.results[i]?.ok) outcome.results[i] = { ...outcome.results[i], tracks: chosen.tracks };
	}
	for (const [mediaId, words] of outcome.words) editor.media.setMediaWords({ id: mediaId, words: words ?? undefined });
	const cleanup = await discard(new Set(publish));

	// Report where `url` and `sfx` assets were saved and their sources (for credits and reuse as `path`).
	for (const [i, op] of ops.entries()) {
		const retrieved = elementsOfOp(i).flatMap((e) => media.get(e)?.retrieved ?? []);
		const sfx = elementsOfOp(i).flatMap((e) => media.get(e)?.sfx ?? []);
		const music = elementsOfOp(i).flatMap((e) => media.get(e)?.music ?? []);
		if (outcome.results[i] && (retrieved.length || sfx.length || music.length)) {
			outcome.results[i] = { ...outcome.results[i], ...(retrieved.length ? { retrieved } : {}), ...(sfx.length ? { sfx } : {}), ...(music.length ? { music } : {}) };
		}
	}

	// The result is written once the change is on disk: a write of the draft's own project (its save
	// session) that contains the commit. A session is per opened project, so a project opened meanwhile
	// can neither make this look saved nor take its write.
	// What the draft left to look at, such as text outside the frame: a few lines of advice with the op that fixes each.
	const rootAfter = outcome.scenes.find((scene) => scene.id === root.id);
	const checks = changedSceneIds.length && rootAfter ? checksOrNone({
		// The root as the draft found it: `root` was read before the media loaded.
		before: { root: before.find(({ id }) => id === root.id) ?? root, scenes: before }, after: { root: rootAfter, scenes: outcome.scenes }, assets: editor.media.getAssets(),
		canvas: mixCanvas(rootAfter, project.settings.canvasSize), fps: frameRateToFloat(project.settings.fps), background: project.settings.background,
	}) : [];
	const advice = checks.length > 0 && { checks };
	if (!saveSession) {
		await report({ sceneId: root.id, applied: true, saved: false, saveError: "no save session for the project", ...versionBefore, ...(cleanup ? { cleanup } : {}), ...advice, results: outcome.results });
		return;
	}
	const ownSession: SaveSession = saveSession;
	// Promoted once a write that contains the commit is on disk, also if that is a later retry: before
	// that, another tab loading the project would see media its saved timeline does not use yet.
	// Only imports the written timeline uses: one undone before the write stays staged.
	const promotion = written.then(async (project) => {
		if (!project || publish.length === 0) return;
		const inUse = usedMediaIds(project.scenes ?? []);
		const ids = publish.filter((id) => inUse.has(id));
		if (ids.length === 0) return;
		const promoteError = await editor.media.promotePublishedMediaAssets({ projectId, ids });
		if (promoteError) console.warn("Staged media not promoted (they still load because the timeline uses them):", promoteError);
	});
	const saved = await ownSession.settle(revision);
	if (saved) await promotion;
	const failed = outcome.results.filter((r) => !r?.ok).length, cuts = cutsIn(outcome.results);
	// Changes that are not on the open timeline (another Mix, or the Mix around an open compound clip): the toast names where they went.
	const elsewhere = changedOutOfView({ scenes: outcome.scenes, openSceneId: openAfter, changedSceneIds });
	const description = !changedSceneIds.length ? unchangedSummary(failed, getBrowserTranslator()) : appliedSummary({
		count: outcome.results.length - failed, failed, selected: selection.length > 0, scene: elsewhere ? root.name : null,
	}, getBrowserTranslator());
	const saveError = saved ? null : (ownSession.lastError ?? (!editor.save.isRunning() ? "saving is off" : ownSession.isLoading() ? "the project is still loading" : editor.save.getCurrent() === ownSession ? "save did not finish" : "save did not finish; it is retried in the background"));
	if (!saved) toast.error(getBrowserTranslator()("agentToast.notSaved", { name: draft.label ?? draft.rev }), { description: saveError ? localizeErrorDetail(saveError, getBrowserTranslator()) : undefined });
	// Another project opened while the save settled: the card is about the open one, so the toast says it.
	if (draftStep && editor.project.getActiveOrNull()?.metadata.id === projectId) {
		// A card above the timeline that stays (#1724): what changed, Play changes and Undo, instead of a toast that passes.
		showAppliedDraft({
			projectId, label: draft.label?.trim() || null, applied: outcome.results.length - failed, failed,
			rootSceneId: root.id, elsewhere: elsewhere ? root.name : null,
			before, after: outcome.scenes, cuts, ripple, mediaName: mediaNames(), command: draftStep,
		});
	} else if (saved) {
		if (failed) toast.warning(getBrowserTranslator()("agentToast.partlyApplied", { name: draft.label ?? draft.rev }), { description });
		else toast(getBrowserTranslator()("agentToast.applied", { name: draft.label ?? draft.rev }), { description });
	}
	// The server keeps what Reject needs of a draft that staged edits for review beside the version from before it.
	const forReview = draftStep && kept ? stagedDraft({ before, after: outcome.scenes, rootSceneId: root.id, cuts, ripple, applied: outcome.results.length - failed }) : undefined;
	await report({ sceneId: root.id, applied: true, saved, savedAt: ownSession.savedAt?.toISOString() ?? null, ...(saved ? {} : { saveError }), ...versionBefore, ...(cleanup ? { cleanup } : {}), ...(forReview && { staged: forReview }), ...advice, results: outcome.results });
}

/** A draft is being applied, or results wait to be posted. */
export function isDraftWorkPending(): boolean {
	return applyingIn.size > 0 || flushing || unpostedDrafts.length > 0;
}
