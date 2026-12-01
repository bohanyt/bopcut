import { validateElementTrackCompatibility } from "@/timeline/placement/compatibility";
import { buildSplitLayout, gameCrop, SPLIT_LIMITS } from "@/reframe/split-layout";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { keepTiming, mergeHumanFields, takeHumanFields, validateKeptFit } from "./human-conflicts";
import { withHumanFields, isHumanFieldPath, equalHumanValue } from "@/timeline/human-fields";
// Agent draft ops applied to a copy of the project's scenes. Pure: the bridge loads assets first,
// then wraps the resulting scene list in one command, so the whole draft is one Undo step even
// when it touches several scenes (the root timeline and compound clip contents).
import type { ParamValues } from "@/params";
import { type ElementRecord, StaleError, assertNoteNotStale, assertNotStale, assertRippleNotStale, fieldsMapOf, humanFieldsSince, touchedFields } from "./stale";
import { calculateTotalDuration, type Bookmark, type SceneTracks, type TScene, type TimelineElement, type TimelineTrack } from "@/timeline";
import { buildGraphicElement } from "@/timeline/element-utils";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { type MediaTime, TICKS_PER_SECOND, roundMediaTime } from "@/wasm";
import { getGraphicDefinition } from "@/graphics";
import { getFrameTime } from "@/timeline/bookmarks/utils";
import { buildCompoundFromElements, isCompoundElement, relocateVisualCompounds, sceneHasVisualContent, syncCompoundDurations, ungroupCompoundElement } from "@/timeline/compound";
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";
import type { FrameRate } from "opencut-wasm";
import { generateUUID } from "@/utils/id";
import { noteId, validNote } from "./notes";
import { type AgentElement, type AgentKeyframe, type AgentTrackRef, type LoadedMedia, checkAgentDuration, checkAgentTrim, createAgentTrack, secs } from "./elements";
import { type BuildContext, applyAgentKeyframes, cloneTracks, easeAgentKeyframe, placeAgentElement, upsertAgentKeyframe } from "./compound-content";
import { type AgentMatch, type ElementHit, addressOf, getReachableScenes, getScenePaths, orderedTracks, resolveCompoundTarget, resolveMatch } from "./scene-graph";
import { updateAgentCaption, type AgentCaption } from "./captions";
import { reconcileCaptionEdit } from "@/text/caption";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { type WordRef, cutAtWords, cutWarnings, snapCutsToWords, sourceEnd } from "@/timeline/word-cuts";
import { cutRange, cutRangeBookmarks } from "@/timeline/range-cut";
import { evidenceImage, planEvidence, type EvidenceOp } from "./evidence";
import { freezePoint, freezeStill, type FreezeOp } from "./freeze";
import { replacementOf, type ReplaceMediaOp } from "./replace-media-op";
import { motionKeyframes, type MotionOp } from "./motions";
import { isMediaClip, replaceMediaInScenes } from "@/timeline/replace-media";
import { type BannedSpan, bannedHits } from "./asset-facts";
import { freezeFrameTracks } from "@/timeline/freeze-frame";
import { isLockedElement, lockedClipError, lockedElementIds } from "@/timeline/lock";
import { type AgentAnimateSide, animateAgentElement, animateParams, parseAgentAnimate, readAnimationPresets } from "./animate";
import { PRESET_PARAM, checkPresetParams, presetLayerAt, readPresetSettings } from "@/animation/presets";

/** `compound` = add into that compound clip's content (times relative to it). */
export type DraftTrackRef = AgentTrackRef & { compound?: AgentMatch };
type ConflictPolicy = "keep" | "refuse";
export type DraftOp = { onConflict?: ConflictPolicy; take?: string[] } & (
	| {
		op: "set"; match: AgentMatch; start?: number; duration?: number; trimStart?: number; params?: Record<string, unknown>; caption?: Partial<AgentCaption>;
		/** `"words"`: after the change, a start or end inside a spoken word moves out of it (see word-cuts). */
		cut?: "words";
		/** Starts the clip where this word starts / ends it where this word ends (see word-cuts `cutAtWords`). */
		startAtWord?: WordRef; endAfterWord?: WordRef;
		/** `merge` (default) upserts these keys; `replace` first drops every keyframe of the element. */
		keyframes?: AgentKeyframe[]; keyframesMode?: "merge" | "replace";
	}
	| { op: "delete"; match: AgentMatch }
	/** Deletes the matched element and puts `element` in its place, as one op (all or nothing). */
	| { op: "replace"; match: AgentMatch; element: Partial<AgentElement>; track?: AgentTrackRef }
	/** Clips show a new file and keep their place, length, trim, keyframes and effects (see agent/replace-media-op). */
	| ReplaceMediaOp
	/** A ready-made motion of a character's parts, as keyframes on the clip (see agent/motions). */
	| (Omit<MotionOp, "match"> & { match: AgentMatch })
	| { op: "note"; text: string; start: number; end?: number; match?: AgentMatch[] }
	| { op: "resolve-note"; id: string; sceneId?: string }
	| { op: "delete-note"; id: string; sceneId?: string }
	| { op: "reply-note"; id: string; sceneId?: string; text: string }
	| { op: "add"; track: DraftTrackRef; element: AgentElement }
	| { op: "group"; agent_id?: string; name?: string; match: AgentMatch[] }
	| { op: "ungroup"; match: AgentMatch }
	/** Spoken words of a project media file (source seconds), kept with it; later ops of the draft use them. */
	| { op: "words"; mediaId: string; words: SourceWord[] }
	/** Cuts [start, end) (root timeline seconds) out of every track; everything after moves up. */
	| { op: "cut"; start: number; end: number }
	/** A screenshot zoomed to each box in turn, with a highlighter stroke across it (see agent/evidence). */
	| EvidenceOp
	/** A video clip holds the frame at `at` for `duration` seconds (see agent/freeze). */
	| FreezeOp
	/**
	 * A transition into the matched clip from the clip before it on its track, made of editable parts:
	 * `flash`/`dip` a full-canvas colour that fades in and out over the cut; `crossfade` the end of the
	 * clip before, continued on a track just above and fading out; `slide-left` that continuation sliding
	 * out left while the matched clip slides in from the right.
	 */
	| { op: "transition"; match: AgentMatch; type: TransitionType; duration?: number; color?: string }
	/** The game on top and the facecam below, from one video clip (a vertical canvas): see AGENT.md, *Split layout*. */
	| { op: "split-layout"; match: AgentMatch; facecam: { x: number; y: number; width: number; height: number }; split?: number; gameX?: number }
	/** In and out animation presets on the matched clip (see agent/animate). */
	| { op: "animate"; match: AgentMatch; in?: AgentAnimateSide; out?: AgentAnimateSide }
	| ({ op: "compound"; track?: DraftTrackRef; agent_id?: string; name: string; start: number; duration?: number; trimStart?: number }
		& Pick<AgentElement, "params" | "keyframes" | "group"> & NonNullable<AgentElement["compound"]>));
export const TRANSITION_TYPES = ["crossfade", "slide-left", "flash", "dip"] as const;
export type TransitionType = (typeof TRANSITION_TYPES)[number];
/** `atomic: true`: if any op fails, the draft changes nothing. */
export type Draft = { schema: string; rev: string; label?: string; projectId?: string; atomic?: boolean; basedOn?: string; onConflict?: ConflictPolicy; ops: DraftOp[] };
export type Touched = { sceneId: string; elementId: string };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const INTERPOLATIONS: unknown[] = ["linear", "hold", "bezier"];
const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;
const wordCutFields = ["start", "duration", "trimStart"] as const;

function checkDraftStart({ start, agent_id, name }: { start?: number; agent_id?: string; name: string }): void {
	if (start != null && !(start >= 0 && Number.isFinite(start))) throw new Error(`start must be 0 or more (${agent_id ?? name})`);
}

/** Existing overlaps can remain, but closing a gap must not create another one. */
function assertRippleFits(before: SceneTracks, after: SceneTracks): void {
	const tracks = new Map(orderedTracks(before).map((track) => [track.id, track]));
	for (const track of orderedTracks(after)) {
		const previous = tracks.get(track.id);
		const old = new Map(previous?.elements.map((element) => [element.id, element]));
		const sorted = [...track.elements].sort((a, b) => a.startTime - b.startTime);
		for (const [i, left] of sorted.entries()) {
			for (let j = i + 1; j < sorted.length; j++) {
				const right = sorted[j];
				if (right.startTime >= left.startTime + left.duration) break;
				if (left.startTime >= right.startTime + right.duration) continue;
				const a = old.get(left.id);
				const b = old.get(right.id);
				if (a && b && a.startTime < b.startTime + b.duration && b.startTime < a.startTime + a.duration) continue;
				throw new Error(`ripple would cause ${left.name || left.id} and ${right.name || right.id} to overlap on ${track.name}`);
			}
		}
	}
}

/** Identify newly invalid audio wrappers using the same predicate as final scene relocation. */
function protectedCompoundRelocation(before: TScene[], after: TScene[]): ElementHit | undefined {
	const previousVisuals = new Map<string, boolean>();
	const currentVisuals = new Map<string, boolean>();
	for (const { id: sceneId, tracks } of after) {
		for (const track of tracks.audio) {
			for (const [index, element] of track.elements.entries()) {
				if (!isCompoundElement(element) || !element.agentId || !element.humanFields?.includes("track")) continue;
				if (!sceneHasVisualContent({ scenes: after, sceneId: element.sceneId, cache: currentVisuals })) continue;
				const old = before.find((scene) => scene.id === sceneId)?.tracks.audio
					.flatMap((lane) => lane.elements).find((clip) => clip.id === element.id);
				// An earlier op with the legacy policy may already have caused this relocation.
				if (old && isCompoundElement(old) &&
					sceneHasVisualContent({ scenes: before, sceneId: old.sceneId, cache: previousVisuals })) continue;
				return { sceneId, track, index, element };
			}
		}
	}
}

/** Property paths (and values) one `set` keyframe writes: `scale` = both axes, relative to the element's own scale. */
function keyframeTargets(el: any, k: AgentKeyframe): { propertyPath: string; value: number | string }[] {
	if (!k || typeof k !== "object" || typeof k.path !== "string" || !k.path || typeof k.time !== "number" || !Number.isFinite(k.time)
		|| !((typeof k.value === "number" && Number.isFinite(k.value)) || typeof k.value === "string")
		|| (k.interpolation !== undefined && !INTERPOLATIONS.includes(k.interpolation))) {
		throw new Error(`invalid keyframe: ${JSON.stringify(k)} (${el.agentId ?? el.name})`);
	}
	if (k.path === "scale") {
		return ["transform.scaleX", "transform.scaleY"].map((propertyPath) => ({ propertyPath, value: Number(k.value) * (typeof el.params?.[propertyPath] === "number" ? el.params[propertyPath] : 1) }));
	}
	if (el.type === "graphic" && el.definitionId && getGraphicDefinition({ definitionId: el.definitionId }).params.some((p) => p.key === k.path)) {
		return [{ propertyPath: `params.${k.path}`, value: k.value }];
	}
	return [{ propertyPath: k.path, value: k.value }];
}

export function computeAgentDraft({ scenes, rootSceneId, ops, mediaFor, canvas, fps, ripple, atomic = false, results: initial = [], base, wordsOf, onConflict, sizeOf, bannedOf }: {
	scenes: TScene[]; rootSceneId: string; ops: DraftOp[]; mediaFor: (e: AgentElement) => LoadedMedia | undefined;
	/** The picture size of a project media file, if known. */
	sizeOf?: (mediaId: string) => { width: number; height: number } | undefined;
	canvas: { width: number; height: number }; fps: FrameRate; ripple: boolean; atomic?: boolean; results?: any[];
	/** Element state at the draft's `basedOn` snapshot: set/replace/delete on fields changed since then are stale. */
	base?: ReadonlyMap<string, ElementRecord>;
	/** Spoken words of a project media file, if known. */
	wordsOf?: (mediaId: string) => SourceWord[] | undefined;
	onConflict?: ConflictPolicy;
	/** Spans of a project media file that must not be shown (asset facts): an op that makes a clip play one fails, unless `force`. */
	bannedOf?: (mediaId: string) => { name: string; banned: BannedSpan[] } | undefined;
}): { scenes: TScene[]; results: any[]; touched: Touched[]; applied: boolean; words: Map<string, SourceWord[]> } {
	let list = scenes;
	// Words set by `words` ops of this draft (the bridge stores them once it commits).
	const draftWords = new Map<string, SourceWord[]>();
	const wordsFor = (mediaId: unknown) => (typeof mediaId === "string" ? draftWords.get(mediaId) ?? wordsOf?.(mediaId) : undefined);
	const elementIn = (sceneId: string, elementId: string) =>
		orderedTracks(sceneOf(sceneId).tracks).flatMap((track): TimelineElement[] => track.elements).find((e) => e.id === elementId);
	/**
	 * The banned spans that clips this op touched play now but did not play before it (a clip already
	 * playing one is not refused for an unrelated change), as an error message, or null.
	 */
	const bannedPlacement = (before: TScene[], refs: Touched[]): string | null => {
		if (!bannedOf) return null;
		const span = (element: TimelineElement) => {
			const { trimStart = 0, duration, retime } = element as { trimStart?: number; duration: number; retime?: { rate?: number } };
			const rate = typeof retime?.rate === "number" && retime.rate > 0 ? retime.rate : 1;
			return { start: trimStart / TICKS_PER_SECOND, end: (trimStart + duration * rate) / TICKS_PER_SECOND };
		};
		const earlier = (sceneId: string, elementId: string) => {
			const scene = before.find(({ id }) => id === sceneId);
			return scene ? orderedTracks(scene.tracks).flatMap((track): TimelineElement[] => track.elements).find((e) => e.id === elementId) : undefined;
		};
		// The clips the op touched, and every clip in a scene it created (the contents of a new compound clip).
		const created = list.filter((scene) => !before.some(({ id }) => id === scene.id))
			.flatMap((scene) => orderedTracks(scene.tracks).flatMap((track) => track.elements.map((element) => ({ sceneId: scene.id, elementId: element.id }))));
		for (const { sceneId, elementId } of [...refs, ...created]) {
			const element = elementIn(sceneId, elementId) as (TimelineElement & { mediaId?: unknown }) | undefined;
			if (!element || typeof element.mediaId !== "string") continue;
			const facts = bannedOf(element.mediaId);
			if (!facts?.banned.length) continue;
			const now = span(element);
			const was = earlier(sceneId, elementId);
			const already = new Set(was && (was as { mediaId?: unknown }).mediaId === element.mediaId ? bannedHits(span(was), facts.banned) : []);
			const hits = bannedHits(now, facts.banned).filter((hit) => !already.has(hit));
			if (!hits.length) continue;
			const bounds = (hit: BannedSpan) => hit.start === undefined && hit.end === undefined ? "the whole file" : `${hit.start ?? 0}–${hit.end ?? "end"} s`;
			const r = (seconds: number) => Math.round(seconds * 1000) / 1000;
			return `banned: ${element.agentId ?? element.name} would play ${r(now.start)}–${r(now.end)} s of ${facts.name}, where ${hits.map((hit) => `${bounds(hit)} must not be shown (${hit.reason})`).join("; ")}; use another part of the file, or force:true when the person agreed`;
		}
		return null;
	};
	const checkCut = (cut: unknown) => {
		if (cut !== undefined && cut !== "words") throw new Error('cut must be "words"');
		return cut === "words";
	};
	const needWords = (words: SourceWord[] | undefined) => {
		if (!words) throw new Error('cut: "words" needs the media\'s words (asset.words or a words op)');
		return words;
	};
	/**
	 * Moves the cuts of an element just placed out of spoken words; fails if its end would then run into
	 * the next clip on its track. Returns the element as it is now.
	 */
	const snapPlaced = (sceneId: string, elementId: string, words: SourceWord[], at?: { startWord?: WordRef; endWord?: WordRef; result: any }) =>
		editTracks(sceneId, (tracks) => {
			for (const track of orderedTracks(tracks) as any[]) {
				const index = track.elements.findIndex((e: TimelineElement) => e.id === elementId);
				if (index < 0) continue;
				const el = track.elements[index];
				// What was built (a text or compound with a mediaId has no cuts to snap).
				if (el.type !== "video" && el.type !== "audio") throw new Error(`cut: "words" is for video and audio clips (${el.agentId ?? el.name})`);
				let snapped = null;
				if (at) {
					const cut = cutAtWords(el, words, fps, { startWord: at.startWord, endWord: at.endWord });
					if (typeof cut === "string") throw new Error(cut);
					snapped = cut.patch;
					if (cut.start) at.result.startWord = cut.start;
					if (cut.end) at.result.endWord = cut.end;
				} else snapped = snapCutsToWords(el, words, fps);
				const next = snapped ? { ...el, ...snapped } : el;
				// The clip was just placed in a free spot: its new span must not reach any other clip.
				const end = next.startTime + next.duration;
				const clash = track.elements.find((other: TimelineElement, j: number) => j !== index && other.startTime < end && other.startTime + other.duration > next.startTime);
				if (clash) throw new Error(`the clip cut at its words would overlap ${clash.name || clash.id}; make room first`);
				track.elements[index] = next;
				return next;
			}
			throw new Error(`element not found: ${elementId}`);
			// The clip was just added: rounding it a hair shorter must not pull the clips after it.
		}, { noRipple: true });
	/** A clip snapped longer must not run into the next clip on its track (ripple only closes gaps). */
	const assertRoomForEnd = (elements: TimelineElement[], index: number, requestedEnd: number, end: number) => {
		const blocked = elements.find((other, j) => j !== index && other.startTime >= requestedEnd && other.startTime < end);
		if (blocked) throw new Error(`snapping to the word's end would overlap ${blocked.name || blocked.id}; make room for the whole word first`);
	};
	/** `cut` only on a top-level add or set (inside a compound it would not be applied). */
	const refuseNestedCut = (elements: unknown[]) => {
		for (const e of elements as AgentElement[]) {
			if (!e || typeof e !== "object") continue;
			if (e.cut !== undefined || e.startAtWord !== undefined || e.endAfterWord !== undefined) throw new Error("cut, startAtWord and endAfterWord work on a top-level add or set, not inside a compound or a replace");
			const content = e.compound;
			if (content) refuseNestedCut([...(content.main ?? []), ...(content.overlay ?? []).flatMap((t) => t.elements ?? []), ...(content.audio ?? []), ...(content.elements ?? [])]);
		}
	};
	// The timeline before this draft: stale checks compare the snapshot with it, never with the draft's own edits.
	const now = base ? fieldsMapOf(scenes) : undefined;
	const results: any[] = [...initial];
	const touched: Touched[] = [];
	const finish: (() => void)[] = [];
	const sceneOf = (sceneId: string) => {
		const scene = list.find((s) => s.id === sceneId);
		if (!scene) throw new Error(`scene not found: ${sceneId}`);
		return scene;
	};
	const compoundSourceDuration = (element: TimelineElement, workingScenes = list) => {
		if (!isCompoundElement(element)) return undefined;
		const nested = workingScenes.find((scene) => scene.id === element.sceneId);
		return nested && calculateTotalDuration({ tracks: nested.tracks });
	};
	const replace = (scene: TScene) => { list = list.map((s) => (s.id === scene.id ? scene : s)); };
	/** Edits one scene's tracks; plain edits ripple like a timeline edit when ripple editing is on. */
	const editTracks = <T>(sceneId: string, edit: (tracks: SceneTracks) => T, { noRipple = false }: { noRipple?: boolean } = {}): T => {
		const scene = sceneOf(sceneId);
		const tracks = cloneTracks(scene.tracks);
		const out = edit(tracks);
		if (out === false) return out;
		let next = ripple && !noRipple ? applyRippleAdjustments({ tracks, adjustments: computeRippleAdjustments({ beforeTracks: scene.tracks, afterTracks: tracks }) }) : tracks;
		if (next !== tracks && activeKeep) {
			const starts = new Map(orderedTracks(tracks).flatMap((track) => track.elements
				.filter((element) => element.id === operation.fixedStartId || (element.agentId && element.humanFields?.includes("start")))
				.map((element) => [element.id, element.startTime] as const)));
			if (orderedTracks(next).some((track) => track.elements.some((element) =>
				starts.has(element.id) && starts.get(element.id) !== element.startTime))) next = tracks;
		}
		if (next !== tracks && operation.keep) assertRippleFits(scene.tracks, next);
		// A clip this edit moves (explicitly or by ripple) must not be one the user moved after basedOn.
		if (!activeKeep || next !== tracks) {
			assertRippleNotStale({ base, now, sceneId, before: activeKeep ? tracks : scene.tracks, after: next,
				startReleased: activeKeep ? (id) => !!released.get(id)?.has("start") : undefined });
		}
		replace({ ...scene, tracks: next, updatedAt: new Date() });
		return out;
	};
	// Every op that finds a clip changes it: a locked clip (or one on a locked track) is refused.
	const find = (match: unknown): ElementHit => {
		const resolved = resolveMatch(list, rootSceneId, match);
		if ("error" in resolved) throw new Error(resolved.error);
		if (isLockedElement(resolved.hit.track as { locked?: boolean }, resolved.hit.element)) throw lockedClipError(resolved.hit.element);
		return resolved.hit;
	};
	// Addresses are resolved once the draft is complete, against the final scenes (paths computed once).
	let paths: Map<string, string[]> | undefined;
	const at = (sceneId: string, elementId: string) => addressOf(list, rootSceneId, sceneId, elementId, (paths ??= getScenePaths(list, rootSceneId)));
	const address = (result: any, key: string, sceneId: string, elementId: string) => {
		finish.push(() => { result[key] = at(sceneId, elementId); });
	};
	const addresses = (result: any, key: string, refs: Touched[]) => {
		finish.push(() => { result[key] = refs.map((ref) => at(ref.sceneId, ref.elementId)); });
	};
	const bookmarksOfRoot = () => [...sceneOf(rootSceneId).bookmarks];
	const setRootBookmarks = (bookmarks: Bookmark[]) => replace({ ...sceneOf(rootSceneId), bookmarks });
	const findNote = ({ id, sceneId }: { id: string; sceneId?: string }) => {
		const hits = getReachableScenes(list, rootSceneId)
			.filter((scene) => sceneId === undefined || scene.id === sceneId)
			.flatMap((scene) => scene.bookmarks.flatMap((bookmark, index) =>
				noteId(bookmark) === id && bookmark.note?.trim() ? [{ scene, index }] : []));
		if (hits.length > 1) throw new Error("note ID is ambiguous; include sceneId");
		if (!hits.length) throw new Error("note not found");
		return hits[0];
	};

	const add = (track: DraftTrackRef | undefined, element: AgentElement, result: any) => {
		if (!track || typeof track.name !== "string") throw new Error("add needs track:{name}");
		if (!element || typeof element !== "object") throw new Error("add needs an element");
		checkDraftStart(element);
		checkAgentDuration(element);
		let sceneId = rootSceneId;
		if (track.compound !== undefined) {
			const target = resolveCompoundTarget(list, rootSceneId, track.compound);
			if ("error" in target) throw new Error(target.error);
			sceneId = target.sceneId;
		}
		const lockedTrack = orderedTracks(sceneOf(sceneId).tracks).find((t) => (t.id === track.id || t.name === track.name) && (t as { locked?: boolean }).locked);
		if (lockedTrack) throw new Error(`locked: track ${lockedTrack.name} is locked in the editor; ask the person to unlock it`);
		const cutWords = checkCut(element.cut);
		const content = element.compound;
		if (content) refuseNestedCut([...(content.main ?? []), ...(content.overlay ?? []).flatMap((t) => t.elements ?? []), ...(content.audio ?? []), ...(content.elements ?? [])]);
		let words: SourceWord[] | undefined;
		const atWords = element.startAtWord !== undefined || element.endAfterWord !== undefined;
		const addTag = element.agent_id ?? element.name;
		if (atWords && cutWords) throw new Error(`startAtWord/endAfterWord already cut at words (no cut needed) (${addTag})`);
		if (element.startAtWord !== undefined && element.trimStart !== undefined) throw new Error(`startAtWord replaces trimStart (${addTag})`);
		if (element.endAfterWord !== undefined && element.duration !== undefined) throw new Error(`endAfterWord replaces duration (${addTag})`);
		if (cutWords || atWords) {
			const loaded = mediaFor(element);
			if (!loaded || (loaded.type !== "video" && loaded.type !== "audio")) throw new Error(`cut: "words" is for video and audio clips (${addTag})`);
			words = needWords(draftWords.get(loaded.id) ?? loaded.words ?? wordsOf?.(loaded.id));
		}
		const ctx: BuildContext = { canvas, keyframes: [], mediaFor, existing: list, created: [] };
		// Placed as usual first (defaults, track, place), then its cuts move out of words.
		const placed = editTracks(sceneId, (tracks) => placeAgentElement({
			tracks, sceneId, e: element, ref: track, ctx,
			prepare: words ? undefined : (candidate, target) => {
				if (!canPlaceTimeSpansOnTrack({ track: target, timeSpans: [candidate] })) {
					throw new Error(`the added clip would overlap another clip on ${target.name}`);
				}
				return candidate;
			},
		}));
		if (words) placed.element = snapPlaced(sceneId, placed.element.id, words, atWords ? { startWord: element.startAtWord, endWord: element.endAfterWord, result } : undefined);
		placedElement(sceneId, track.name, placed, ctx, result);
	};
	/** Keyframes, nested scenes, selection, and result addresses of an element just placed. */
	const placedElement = (sceneId: string, trackName: string, placed: { element: any }, ctx: BuildContext, result: any) => {
		list = applyAgentKeyframes({ scenes: [...list, ...ctx.created], keyframes: ctx.keyframes, defaultSceneId: sceneId });
		touched.push({ sceneId, elementId: placed.element.id });
		result.track = trackName;
		address(result, "element", sceneId, placed.element.id);
		if (isCompoundElement(placed.element)) {
			result.sceneId = placed.element.sceneId;
			const nested = ctx.created.flatMap((scene) => orderedTracks(scene.tracks).flatMap((t) => t.elements.map((e) => ({ sceneId: scene.id, elementId: e.id }))));
			addresses(result, "elements", nested);
		}
	};

	let activeKeep = false;
	const released = new Map<string, Set<string>>();
	let operation: { keep: boolean; hit?: ElementHit; fixedStartId?: string; release?: { id: string; fields: ReadonlySet<string> } };
	const run = (op: DraftOp, result: any) => {
		const keep = operation.keep;
		activeKeep = false;
		const take = keep ? takeHumanFields(op.take) : new Set<string>();
		const kept = new Set<string>();
		const reportKept = () => { if (kept.size) result.kept = [...kept].sort(); };
		const staleFor = (hit: ElementHit) => keep && hit.element.agentId
			? humanFieldsSince(base, now, hit.sceneId, hit.element).filter((field) => !released.get(hit.element.id)?.has(field))
			: [];
		const protection = (hit: ElementHit, stale: readonly string[]) => new Set(
			keep && hit.element.agentId
				? [...(hit.element.humanFields ?? []), ...stale].filter((field) => !take.has(field))
				: [],
		);
		const merge = (hit: ElementHit, candidate: TimelineElement, staleFields = staleFor(hit)) => {
			if (staleFields.some((field) => {
				const path = field.slice(10);
				return field.startsWith("keyframes.") && !isHumanFieldPath(field) &&
					!equalHumanValue(hit.element.animations?.[path], candidate.animations?.[path]);
			})) {
				assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: ["keyframes"], scenes: list });
			}
			const protectedFields = staleFields.filter(isHumanFieldPath);
			const outcome = mergeHumanFields({ before: hit.element, candidate, keep, take, stale: protectedFields });
			for (const field of outcome.kept) kept.add(field);
			reportKept();
			if (keep && hit.element.agentId) {
				operation.release = { id: hit.element.id, fields: take };
				if (protection(hit, staleFields).has("start")) operation.fixedStartId = outcome.element.id;
			}
			return kept.size && outcome.element !== hit.element
				? withHumanFields(outcome.element, [...(outcome.element.humanFields ?? []), ...kept])
				: outcome.element;
		};
		switch (op.op) {
			case "add":
				result.agentId = op.element?.agent_id;
				add(op.track, op.element, result);
				return;
			case "compound": {
				const { op: _op, track, agent_id, name, start, duration, trimStart, params, keyframes, group, main, overlay, audio, elements } = op;
				checkAgentDuration({ agent_id, name, duration });
				result.agentId = agent_id;
				add(track ?? { name: "Compound clips" }, { agent_id, name, start, duration: duration as number, trimStart, params, keyframes, group, compound: { main, overlay, audio, elements } }, result);
				finish.push(() => { result.compound = result.element; });
				return;
			}
			case "set": {
				const cutWords = checkCut(op.cut);
				const hit = find(op.match);
				const keepSet = keep && !!hit.element.agentId;
				activeKeep = keepSet;
				if (keepSet) operation.hit = hit;
				let setWords: SourceWord[] | undefined;
				const atWords = op.startAtWord !== undefined || op.endAfterWord !== undefined;
				if (atWords && (op.trimStart !== undefined || op.duration !== undefined || cutWords)) throw new Error(`startAtWord/endAfterWord replace trimStart, duration and cut (${hit.element.agentId ?? hit.element.name})`);
				const target = { agent_id: hit.element.agentId, name: hit.element.name };
				checkDraftStart({ ...target, start: op.start });
				checkAgentTrim({ ...target, trimStart: op.trimStart });
				checkAgentDuration({ ...target, duration: op.duration });
				const stale = staleFor(hit);
				const protectedFields = protection(hit, stale);
				if (cutWords || atWords) {
					if (hit.element.type !== "video" && hit.element.type !== "audio") throw new Error(`cut: "words" is for video and audio clips (${hit.element.agentId ?? hit.element.name})`);
					for (const field of wordCutFields) if (protectedFields.has(field)) kept.add(field);
					if (kept.size) {
						reportKept();
						throw new Error(`word cuts cannot change protected timing; take the protected fields or cut without keep (${hit.element.agentId ?? hit.element.name})`);
					}
					setWords = needWords(wordsFor((hit.element as { mediaId?: unknown }).mediaId));
				}
				const fields = touchedFields(op);
				const checked = keep && hit.element.agentId
					? fields.filter((field) => field.startsWith("params.") && (hit.element.type === "effect" || !isHumanFieldPath(field)))
					: fields;
				if (checked.length || !keep || !hit.element.agentId) assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: checked, scenes: list });
				editTracks(hit.sceneId, (tracks) => {
					const track = orderedTracks(tracks).find((t) => t.id === hit.track.id) as any;
					const el = track.elements[hit.index];
					const patch: any = {};
					const timing = keepTiming({ start: op.start, duration: op.duration, trimStart: op.trimStart }, el, protectedFields, kept);
					reportKept();
					if (timing.start !== undefined) patch.startTime = secs(timing.start);
					if (timing.duration !== undefined) patch.duration = secs(timing.duration);
					if (timing.trimStart !== undefined) patch.trimStart = secs(timing.trimStart);
					if (!keepSet && el.sourceDuration !== undefined && (patch.duration !== undefined || patch.trimStart !== undefined)) {
						patch.trimEnd = Math.max(0, el.sourceDuration - (patch.trimStart ?? el.trimStart) - (patch.duration ?? el.duration));
					}
					// Animation presets written as raw params are checked like an animate op.
					try {
						checkPresetParams(el, op.params as ParamValues | undefined);
					} catch (error) {
						throw new Error(`${message(error)} (${el.agentId ?? el.name})`);
					}
					if (op.params) patch.params = { ...el.params, ...op.params };
					if (op.caption && el.type !== "text") throw new Error(`caption can only update a text element (${el.agentId ?? el.name})`);
					let next = { ...el, ...patch };
					const applyWordCut = (wordPatch: Pick<TimelineElement, "duration" | "trimStart" | "trimEnd">) => {
						if (!keepSet) assertRoomForEnd(track.elements, hit.index, next.startTime + next.duration, next.startTime + wordPatch.duration);
						return { ...next, ...wordPatch };
					};
					const applyWords = () => {
						if (!setWords) return;
						if (atWords) {
							const cut = cutAtWords(next, setWords, fps, { startWord: op.startAtWord, endWord: op.endAfterWord, limit: sourceEnd(el) });
							if (typeof cut === "string") throw new Error(cut);
							next = applyWordCut(cut.patch);
							if (cut.start) result.startWord = cut.start;
							if (cut.end) result.endWord = cut.end;
						} else {
							const snapped = snapCutsToWords(next, setWords, fps, { limit: sourceEnd(el) });
							if (snapped) next = applyWordCut(snapped);
						}
					};
					if (keepSet) applyWords();
					if (op.keyframes !== undefined || op.keyframesMode !== undefined) {
						if (!Array.isArray(op.keyframes)) throw new Error(`set: keyframes must be a list (${hit.element.agentId ?? hit.element.name})`);
						const mode = op.keyframesMode ?? "merge";
						if (mode !== "merge" && mode !== "replace") throw new Error(`set: unknown keyframesMode ${mode} (${hit.element.agentId ?? hit.element.name})`);
						if (mode === "replace") {
							const { animations: _dropped, ...rest } = next;
							next = rest;
						}
						// Every key is checked against its animation target (strict) before the op counts:
						// one invalid key fails the op, so a `replace` never ends with keys dropped.
						for (const k of op.keyframes) {
							for (const target of keyframeTargets(next, k)) {
								try {
									next = upsertAgentKeyframe(next, { ...target, time: k.time, interpolation: k.interpolation }, { strict: true });
								} catch (error) {
									throw new Error(`${message(error)} (${el.agentId ?? el.name})`);
								}
							}
						}
						// Easings once every key is in: each one shapes the curve to the next key of its path.
						for (const k of op.keyframes) {
							if (k.easing === undefined) continue;
							for (const target of keyframeTargets(next, k)) {
								try {
									next = easeAgentKeyframe(next, { propertyPath: target.propertyPath, time: k.time, easing: k.easing });
								} catch (error) {
									throw new Error(`${message(error)} (${el.agentId ?? el.name})`);
								}
							}
						}
					}
					if (!keepSet) applyWords();
					let captionEdit = op.caption;
					if (captionEdit && el.caption && protectedFields.has("caption")) {
						const { text, words, ...style } = captionEdit;
						if ((text !== undefined && text !== el.params.content) ||
							(words !== undefined && !equalHumanValue(words, el.caption.words))) kept.add("caption");
						captionEdit = style;
					}
					const candidate = el.type === "text" && next.type === "text"
						? captionEdit ? updateAgentCaption(reconcileCaptionEdit(el, next), captionEdit) : reconcileCaptionEdit(el, next)
						: next;
					let merged = merge(hit, candidate, stale);
					if (keepSet) {
						const trimChanged = merged.duration !== el.duration || merged.trimStart !== el.trimStart;
						let source: number | undefined;
						if (isCompoundElement(merged) && (op.duration !== undefined || op.trimStart !== undefined)) {
							source = compoundSourceDuration(merged);
							if (source === undefined) throw new Error(`cannot check the compound's source range because its content is missing (${hit.element.agentId ?? hit.element.name})`);
						} else if (trimChanged && (el.type === "video" || el.type === "audio")) {
							source = el.sourceDuration ?? secs(sourceEnd(el));
						}
						merged = validateKeptFit({ before: el, element: merged, track, originalTrack: hit.track, source });
					}
					if (keep && equalHumanValue(el, merged)) return false;
					track.elements[hit.index] = merged;
				});
				touched.push({ sceneId: hit.sceneId, elementId: hit.element.id });
				address(result, "element", hit.sceneId, hit.element.id);
				return;
			}
			case "animate": {
				const hit = find(op.match);
				const request = parseAgentAnimate({ in: op.in, out: op.out });
				// Stale when the user changed these presets since the snapshot.
				if (!keep || !hit.element.agentId) assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: animateParams(request).map((key) => `params.${key}`), scenes: list });
				const animated = merge(hit, animateAgentElement(hit.element, request));
				editTracks(hit.sceneId, (tracks) => {
					const track = orderedTracks(tracks).find((t) => t.id === hit.track.id) as any;
					track.elements[hit.index] = animated;
				}, { noRipple: true });
				result.animate = readAnimationPresets(animated);
				touched.push({ sceneId: hit.sceneId, elementId: hit.element.id });
				address(result, "element", hit.sceneId, hit.element.id);
				return;
			}
			case "split-layout": {
				const hit = find(op.match);
				if (hit.sceneId !== rootSceneId) throw new Error("split-layout works on the root timeline");
				if (hit.element.type !== "video") throw new Error("split-layout needs a video clip");
				if (canvas.height <= canvas.width) throw new Error("split-layout needs a vertical canvas such as 1080×1920; the project is landscape");
				const size = sizeOf?.(hit.element.mediaId);
				if (!size?.width || !size.height) throw new Error("split-layout: the clip's picture size is not known yet; retry once its media has loaded");
				const facecam = op.facecam;
				const fraction = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
				if (!facecam || ![facecam.x, facecam.y, facecam.width, facecam.height].every(fraction) ||
					facecam.width < 0.02 || facecam.height < 0.02 || facecam.x + facecam.width > 1.0001 || facecam.y + facecam.height > 1.0001) {
					throw new Error("split-layout: facecam must be {x, y, width, height} in fractions of the picture, inside it");
				}
				if (op.split !== undefined && !(typeof op.split === "number" && op.split >= SPLIT_LIMITS.min && op.split <= SPLIT_LIMITS.max)) {
					throw new Error(`split-layout: split is the game's share of the height, from ${SPLIT_LIMITS.min} to ${SPLIT_LIMITS.max}`);
				}
				if (op.gameX !== undefined && !fraction(op.gameX)) throw new Error("split-layout: gameX is the left edge of the game's crop, from 0 to 1");
				if (keep && hit.element.agentId) assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: ["params.transform.positionX", "params.transform.positionY", "params.transform.scaleX", "params.transform.scaleY", "params.transform.rotate"], scenes: list });
				const camId = `${hit.element.agentId ?? hit.element.id}~facecam`;
				const layout = editTracks(rootSceneId, (tracks) => {
					const built = buildSplitLayout({
						tracks, clip: { trackId: hit.track.id, elementId: hit.element.id }, facecam: { ...facecam }, split: op.split,
						game: gameCrop({ media: size, canvas, split: op.split, facecam, gameX: op.gameX }),
						media: size, canvas, names: { facecamTrack: "Facecam", facecamClip: (name) => `${name} (facecam)` }, facecamAgentId: camId,
					});
					if (!built) throw new Error("split-layout: the clip could not be split");
					Object.assign(tracks, built.tracks);
					return built;
				}, { noRipple: true });
				touched.push({ sceneId: rootSceneId, elementId: layout.game.elementId }, { sceneId: rootSceneId, elementId: layout.facecam.elementId });
				result.facecam = { agentId: camId, trackId: layout.facecam.trackId };
				address(result, "element", rootSceneId, layout.game.elementId);
				return;
			}
			case "transition": {
				const hit = find(op.match);
				if (hit.sceneId !== rootSceneId) throw new Error("transitions work on the root timeline");
				const type = op.type;
				if (!TRANSITION_TYPES.includes(type)) throw new Error(`transition type must be one of ${TRANSITION_TYPES.join(", ")}`);
				const wanted = op.duration ?? 0.5;
				if (typeof wanted !== "number" || !Number.isFinite(wanted) || wanted <= 0 || wanted > 5) throw new Error("transition duration must be above 0 and at most 5 seconds");
				const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
				const wholeFrames = (ticks: number) => Math.floor(ticks / frameTicks + 1e-9) * frameTicks;
				const incoming = hit.element;
				const cut = incoming.startTime;
				const lane = hit.track;
				if ("hidden" in lane && lane.hidden) throw new Error("transition: the source is on a hidden track");
				if ("hidden" in incoming && incoming.hidden) throw new Error("transition: the incoming clip is a hidden clip");
				const partAgentId = `${incoming.agentId ?? incoming.id}~${type}`;
				const partExists = getReachableScenes(list, rootSceneId).some((scene) =>
					orderedTracks(scene.tracks).some((track) => track.elements.some((element) => element.agentId === partAgentId)),
				);
				if (partExists) throw new Error(`transition: part ${partAgentId} already exists`);
				const tracksNow = sceneOf(hit.sceneId).tracks;
				// The overlay position just above the clip's track (overlay index 0 = topmost).
				const laneIndex = lane.id === tracksNow.main.id ? tracksNow.overlay.length : tracksNow.overlay.findIndex((t) => t.id === lane.id);
				if (laneIndex < 0) throw new Error("transitions are for clips on video and overlay tracks");
				// Never longer than the clip it leads into (it would cover the next edit).
				let duration = Math.round(Math.min(Math.max(2 * frameTicks, Math.round(secs(wanted) / frameTicks) * frameTicks), wholeFrames(incoming.duration)));
				if (duration < 2 * frameTicks) throw new Error(`transition: ${incoming.name} is shorter than two frames`);
				const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;
				/**
				 * Puts a generated part on a track of `type` named `name` just above the clip's track: the track
				 * there is reused when it is that kind, visible (and muted, for video) and free at that time,
				 * else a new one is made there.
				 */
				const placeAbove = (tracks: SceneTracks, name: string, trackType: "video" | "graphic" | "text", element: TimelineElement) => {
					const above = tracks.overlay[laneIndex - 1] as (TimelineTrack & { hidden?: boolean; muted?: boolean }) | undefined;
					const from = element.startTime;
					const to = element.startTime + element.duration;
					const fits = !!above && above.name === name && above.type === trackType && !above.hidden && (trackType !== "video" || above.muted !== false)
						&& !above.elements.some((e) => e.startTime < to && e.startTime + e.duration > from);
					if (fits) (above!.elements as TimelineElement[]).push(element);
					else tracks.overlay.splice(laneIndex, 0, { ...createAgentTrack(trackType, name), elements: [element] });
				};
				if (type === "flash" || type === "dip") {
					const color = op.color ?? (type === "flash" ? "#ffffff" : "#000000");
					if (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error("transition color must be like #ffffff");
					// Centred on the cut, on whole frames: of an odd number of frames the extra one comes before
					// the cut. At the start of the timeline only the part after the cut is left.
					const from = wholeFrames(cut - duration / 2);
					const start = Math.max(0, from);
					const length = Math.round(Math.max(frameTicks, from + duration - start));
					const base = Math.min(canvas.width, canvas.height);
					let shape = {
						...buildGraphicElement({ definitionId: "rectangle", name: type === "flash" ? "Flash" : "Dip", startTime: start as MediaTime, params: { fill: color, strokeWidth: 0, cornerRadius: 0, "transform.scaleX": canvas.width / base, "transform.scaleY": canvas.height / base } }),
						id: generateUUID(), agentId: partAgentId, duration: length as MediaTime, trimStart: 0 as MediaTime, trimEnd: 0 as MediaTime,
					} as TimelineElement;
					const peak = seconds(cut - start);
					// At the very start of the timeline it starts at full strength (a peak at 0 and a fade after it).
					if (peak > 0) shape = upsertAgentKeyframe(shape, { propertyPath: "opacity", time: 0, value: 0 }, { strict: true });
					shape = upsertAgentKeyframe(shape, { propertyPath: "opacity", time: peak, value: 1 }, { strict: true });
					shape = upsertAgentKeyframe(shape, { propertyPath: "opacity", time: seconds(length), value: 0 }, { strict: true });
					editTracks(hit.sceneId, (tracks) => placeAbove(tracks, "Transition flashes", "graphic", shape), { noRipple: true });
					touched.push({ sceneId: hit.sceneId, elementId: shape.id });
					address(result, "element", hit.sceneId, shape.id);
					duration = length;
				} else {
					// The clip that shows at the cut and ends there (of overlapping ones, the one drawn on top), and
					// its footage after its end.
					const previous = lane.elements
						.filter((e) =>
							e.id !== incoming.id &&
							!("hidden" in e && e.hidden) &&
							Math.abs(e.startTime + e.duration - cut) <= frameTicks / 2
						)
						.sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))
						.at(-1);
					if (!previous) throw new Error("transition: no clip ends where this one starts on its track");
					const rate = (previous as { retime?: { rate?: number } }).retime?.rate ?? 1;
					const playedSource = previous.duration * rate;
					const after = previous.sourceDuration !== undefined ? previous.sourceDuration - previous.trimStart - playedSource : previous.type === "video" || previous.type === "audio" ? previous.trimEnd : Number.POSITIVE_INFINITY;
					duration = Math.min(duration, wholeFrames(Math.max(0, after) / rate));
					if (duration < 2 * frameTicks) throw new Error(`transition: ${previous.name} has no footage after its end to ${type === "crossfade" ? "fade out" : "slide"} (use flash or dip)`);
					// The continuation starts as the clip ended: its animated values at its last frame become the
					// copy's own (no jump at the cut); its keyframes stay with the clip.
					// The clip's last drawn frame.
					const lastFrame = Math.max(0, previous.duration - frameTicks);
					const at = (path: string, fallback: number) => resolveAnimationPathValueAtTime({ animations: previous.animations, propertyPath: path, localTime: lastFrame, fallbackValue: fallback });
					const param = (key: string, fallback: number) => (typeof previous.params?.[key] === "number" ? (previous.params[key] as number) : fallback);
					// Its animation presets as drawn on that frame too (an out preset may have faded or moved it).
					const shown = presetLayerAt(readPresetSettings(previous.params), lastFrame, previous.duration, canvas.height);
					const ended: Record<string, number> = {
						opacity: at("opacity", param("opacity", 1)) * shown.opacity,
						"transform.positionX": at("transform.positionX", param("transform.positionX", 0)),
						"transform.positionY": at("transform.positionY", param("transform.positionY", 0)) + shown.offsetY,
						"transform.scaleX": at("transform.scaleX", param("transform.scaleX", 1)) * shown.scale,
						"transform.scaleY": at("transform.scaleY", param("transform.scaleY", 1)) * shown.scale,
						"transform.rotate": at("transform.rotate", param("transform.rotate", 0)) + shown.rotate,
					};
					let tail: TimelineElement = {
						...previous,
						humanFields: undefined,
						id: generateUUID(),
						agentId: partAgentId,
						name: `${previous.name} (${type})`,
						startTime: cut as MediaTime,
						duration: Math.round(duration) as MediaTime,
						trimStart: Math.round(previous.trimStart + playedSource) as MediaTime,
						trimEnd: Math.max(0, Math.round(previous.trimEnd - duration * rate)) as MediaTime,
						params: { ...previous.params, ...ended, fadeIn: 0, fadeOut: 0, [PRESET_PARAM.in]: "none", [PRESET_PARAM.out]: "none" },
						animations: undefined,
						...(previous.type === "video" ? { isSourceAudioEnabled: false } : {}),
					} as TimelineElement;
					const length = seconds(duration);
					if (type === "crossfade") {
						tail = upsertAgentKeyframe(tail, { propertyPath: "opacity", time: 0, value: ended.opacity }, { strict: true });
						tail = upsertAgentKeyframe(tail, { propertyPath: "opacity", time: length, value: 0 }, { strict: true });
					} else {
						tail = upsertAgentKeyframe(tail, { propertyPath: "transform.positionX", time: 0, value: ended["transform.positionX"] }, { strict: true });
						tail = upsertAgentKeyframe(tail, { propertyPath: "transform.positionX", time: length, value: ended["transform.positionX"] - canvas.width }, { strict: true });
					}
					// The copy goes on a track of its kind (a title on a text track, a shape on a graphic track).
					const trackType = previous.type === "text" ? "text" : previous.type === "graphic" || previous.type === "sticker" ? "graphic" : "video";
					// slide-left also moves the clip itself in from the right: not over keyframes the user set.
					if (type === "slide-left") assertNotStale({ base, now, sceneId: hit.sceneId, element: incoming, fields: ["keyframes"], scenes: list });
					editTracks(hit.sceneId, (tracks) => {
						placeAbove(tracks, "Transitions", trackType, tail);
						if (type === "slide-left") {
							const track = orderedTracks(tracks).find((t) => t.id === lane.id) as any;
							const index = track.elements.findIndex((e: TimelineElement) => e.id === incoming.id);
							let moving = track.elements[index] as TimelineElement;
							if ((moving.animations as Record<string, unknown> | undefined)?.["transform.positionX"]) throw new Error(`transition: ${moving.name} already animates its position (slide-left would replace it)`);
							const x = typeof moving.params?.["transform.positionX"] === "number" ? (moving.params["transform.positionX"] as number) : 0;
							moving = upsertAgentKeyframe(moving, { propertyPath: "transform.positionX", time: 0, value: x + canvas.width }, { strict: true });
							moving = upsertAgentKeyframe(moving, { propertyPath: "transform.positionX", time: length, value: x }, { strict: true });
							track.elements[index] = moving;
						}
					}, { noRipple: true });
					touched.push({ sceneId: hit.sceneId, elementId: tail.id });
					if (type === "slide-left") touched.push({ sceneId: hit.sceneId, elementId: incoming.id });
					address(result, "element", hit.sceneId, tail.id);
				}
				result.type = type;
				result.duration = duration / TICKS_PER_SECOND;
				return;
			}
			case "cut": {
				if (typeof op.start !== "number" || typeof op.end !== "number" || !Number.isFinite(op.start) || !Number.isFinite(op.end) || op.start < 0 || op.end <= op.start) {
					throw new Error("cut needs start and end in seconds, start < end");
				}
				// On whole frames: the start rounds up and the end down, so what stays on either side is never cut
				// into (and notes and clips after the cut stay on frames).
				const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
				const start = Math.round(Math.ceil(secs(op.start) / frameTicks - 1e-9) * frameTicks) as MediaTime;
				const end = Math.round(Math.floor(secs(op.end) / frameTicks + 1e-9) * frameTicks) as MediaTime;
				if (end <= start) throw new Error("cut: the range is shorter than a frame");
				let lockedShifted = 0;
				const cut = editTracks(rootSceneId, (tracks) => {
					const out = cutRange({ tracks, start, end, newId: generateUUID });
					// A locked clip may move up with the timeline, but is never cut away or trimmed.
					const locked = lockedElementIds(tracks);
					const touchedLocked = [...out.removed, ...out.trimmed].find(({ id }) => locked.has(id));
					if (touchedLocked) throw lockedClipError(touchedLocked);
					lockedShifted = out.shifted.filter(({ id }) => locked.has(id)).length;
					// What the user changed since basedOn is never cut away or trimmed by an older draft.
					for (const element of out.removed) assertNotStale({ base, now, sceneId: rootSceneId, element, fields: "all", scenes: list });
					// Trimming rewrites fades, keyframes and timing: a clip the user changed in any way is left alone.
					for (const element of out.trimmed) assertNotStale({ base, now, sceneId: rootSceneId, element, fields: "all", scenes: list });
					tracks.overlay = out.tracks.overlay;
					tracks.main = out.tracks.main;
					tracks.audio = out.tracks.audio;
					return out;
				}, { noRipple: true });
				setRootBookmarks(cutRangeBookmarks(bookmarksOfRoot(), start, end, Math.round(frameTicks) as MediaTime));
				result.start = start / TICKS_PER_SECOND;
				result.end = end / TICKS_PER_SECOND;
				for (const element of cut.kept) touched.push({ sceneId: rootSceneId, elementId: element.id });
				result.removed = cut.removed.length;
				result.trimmed = cut.trimmed.length;
				result.shifted = cut.shifted.length;
				if (lockedShifted) result.lockedShifted = lockedShifted;
				addresses(result, "kept", cut.kept.map((element) => ({ sceneId: rootSceneId, elementId: element.id })));
				return;
			}
			case "freeze": {
				const hit = find(op.match);
				if (hit.sceneId !== rootSceneId) throw new Error("freeze works on the root timeline");
				if (hit.element.type !== "video") throw new Error("freeze needs a video clip");
				const clip = hit.element;
				const point = freezePoint({ op, clip, fps });
				const still = freezeStill(op);
				const loaded = mediaFor(still);
				if (!loaded || loaded.type !== "image" || still.sourceSeconds === undefined) throw new Error("freeze: the frame was not read");
				// The frame was read before the timeline was read again: the clip must still show it there.
				if (Math.abs(still.sourceSeconds - point.sourceSeconds) * fps.numerator / fps.denominator > 0.5) {
					throw new Error("freeze: the clip changed while its frame was read; resend");
				}
				// Splitting rewrites the clip's span, fades and keyframes: a clip the user changed is left alone.
				assertNotStale({ base, now, sceneId: rootSceneId, element: clip, fields: "all", scenes: list });
				const frozen = editTracks(rootSceneId, (tracks) => {
					const out = freezeFrameTracks({
						tracks, trackId: hit.track.id, elementId: clip.id, at: point.at, duration: point.duration, mediaId: loaded.id, newId: generateUUID, ripple,
					});
					if (!out) throw new Error("freeze: the clip could not be split there");
					// Later ops can tell the parts apart: the still and the part after get their own agentIds.
					const ids = new Map<string, string>(clip.agentId ? [[out.stillId, `${clip.agentId}~freeze`], ...(out.afterId !== clip.id ? [[out.afterId, `${clip.agentId}~after`] as [string, string]] : [])] : []);
					const named = <T extends { elements: TimelineElement[] }>(track: T): T => ({ ...track, elements: track.elements.map((element) => ids.has(element.id) ? { ...element, agentId: ids.get(element.id) } : element) });
					tracks.main = named(out.tracks.main);
					tracks.overlay = out.tracks.overlay.map(named);
					tracks.audio = out.tracks.audio.map(named);
					return out;
				}, { noRipple: true });
				touched.push({ sceneId: rootSceneId, elementId: frozen.stillId });
				result.at = point.at / TICKS_PER_SECOND;
				result.duration = point.duration / TICKS_PER_SECOND;
				result.sourceTime = Math.round(point.sourceSeconds * 1000) / 1000;
				address(result, "element", rootSceneId, frozen.stillId);
				address(result, "after", rootSceneId, frozen.afterId);
				return;
			}
			case "evidence": {
				const image = evidenceImage(op);
				const loaded = mediaFor(image);
				if (!loaded || loaded.type !== "image") throw new Error("evidence needs an image (a screenshot or still)");
				const plan = planEvidence({ op, media: loaded, canvas });
				image.keyframes = plan.keyframes;
				result.agentId = op.agent_id;
				add(op.track ?? { name: "Evidence" }, image, result);
				const highlights: unknown[] = [];
				result.highlights = highlights;
				for (const { track, element } of plan.highlights) {
					const placed: any = {};
					add(track, element, placed);
					finish.push(() => { highlights.push(placed.element); });
				}
				return;
			}
			case "words": {
				if (typeof op.mediaId !== "string") throw new Error("words needs mediaId");
				const words = parseSourceWords(op.words);
				if (!words) throw new Error("words must be a list of {text, start, end} in seconds");
				draftWords.set(op.mediaId, words);
				result.mediaId = op.mediaId;
				result.words = words.length;
				return;
			}
			case "replace": {
				const hit = find(op.match);
				const old = hit.element;
				const given = op.element;
				const sameIdentity = !!old.agentId && (given?.agent_id ?? old.agentId) === old.agentId;
				const keepReplacement = keep && sameIdentity;
				activeKeep = keepReplacement;
				if (!keepReplacement) assertNotStale({ base, now, sceneId: hit.sceneId, element: old, fields: "all", scenes: list });
				if (keepReplacement) operation.hit = hit;
				if (!given || typeof given !== "object") throw new Error("replace needs an element");
				checkAgentDuration({ agent_id: given.agent_id ?? old.agentId, name: given.name ?? old.name, duration: given.duration });
				refuseNestedCut([given]);
				if (op.track !== undefined && (typeof op.track?.name !== "string" || "compound" in op.track)) throw new Error("replace: track needs {name} and stays in the element's scene");
				if (keepReplacement && isCompoundElement(old) && getReachableScenes(list, old.sceneId).some(
					(scene) => orderedTracks(scene.tracks).some((track) => track.elements.some((child) => child.agentId && child.humanFields?.length)),
				)) {
					kept.add("content");
					reportKept();
					throw new Error(`the compound contains protected elements; edit its children instead (${old.agentId ?? old.name})`);
				}
				if (keepReplacement) assertNotStale({
					base, now, sceneId: hit.sceneId, element: old, fields: ["unmanaged", "content", "trackSettings"], scenes: list,
				});
				const stale = keepReplacement ? staleFor(hit) : [];
				const protectedFields = keepReplacement ? protection(hit, stale) : new Set<string>();
				const keptTrack = protectedFields.has("track");
				if (keptTrack && op.track && (op.track.id ? op.track.id !== hit.track.id : op.track.name !== hit.track.name)) kept.add("track");
				// Unset fields keep the replaced element's agentId, name, and span.
				const timing = keepTiming({
					start: given.start ?? seconds(old.startTime),
					duration: given.duration ?? seconds(old.duration),
					trimStart: given.trimStart ?? (keepReplacement ? 0 : undefined),
				}, old, protectedFields, kept);
				reportKept();
				const element = {
					...given, agent_id: given.agent_id ?? old.agentId, name: given.name ?? old.name,
					...timing,
				} as AgentElement;
				if (element.caption?.words && old.type === "text" && old.caption && protectedFields.has("caption")) {
					if (!equalHumanValue(element.caption.words, old.caption.words)) kept.add("caption");
					element.caption = { ...element.caption, words: undefined };
					reportKept();
				}
				result.agentId = element.agent_id;
				const ref = keptTrack ? { name: hit.track.name, id: hit.track.id, type: hit.track.type } : op.track ?? { name: hit.track.name, id: hit.track.id };
				// Media were loaded for the element as given; `element` is a new object built from it.
				const ctx: BuildContext = { canvas, keyframes: [], mediaFor: (e) => mediaFor(e === element ? given as AgentElement : e), existing: list, created: [] };
				// One edit: ripple editing sees a replacement, not a removal followed by an insertion.
				const placed = editTracks(hit.sceneId, (tracks) => {
					(orderedTracks(tracks).find((t) => t.id === hit.track.id) as any).elements.splice(hit.index, 1);
					return placeAgentElement({ tracks, sceneId: hit.sceneId, e: element, ref, ctx, prepare: keepReplacement ? (candidate, track) => {
						const compatibility = validateElementTrackCompatibility({
							element: candidate, track, scenes: [...list, ...ctx.created],
						});
						if (!compatibility.isValid) throw new Error(compatibility.errorMessage ?? "the merged clip is incompatible with its track");
						const ownKeys = ctx.keyframes.filter((key) => key.elementId === candidate.id);
						ctx.keyframes = ctx.keyframes.filter((key) => key.elementId !== candidate.id);
						const animated = ownKeys.reduce((clip, key) => upsertAgentKeyframe(clip, key), candidate);
						const next = merge(hit, animated, stale);
						if (next === old) throw new Error("the merged clip type cannot preserve the protected fields");
						const fitted = validateKeptFit({ before: old, element: next, track, originalTrack: hit.track, source: next.sourceDuration });
						return track.id === hit.track.id ? fitted : withHumanFields(fitted, (fitted.humanFields ?? []).filter((field) => field !== "track"));
					} : undefined });
				});
				result.replaced = { sceneId: hit.sceneId, id: old.id };
				placedElement(hit.sceneId, ref.name, placed, ctx, result);
				if (!keep && sameIdentity && old.humanFields?.length) {
					editTracks(hit.sceneId, (tracks) => {
						const track = orderedTracks(tracks).find((item) => item.id === placed.trackId);
						if (!track) return false;
						const index = track.elements.findIndex((item) => item.id === placed.element.id);
						const current = track.elements[index];
						if (!current) return false;
						const merged = merge(hit, current);
						(track.elements as TimelineElement[])[index] = placed.trackId === hit.track.id
							? merged : withHumanFields(merged, (merged.humanFields ?? []).filter((field) => field !== "track"));
					}, { noRipple: true });
				}
				return;
			}
			case "motion": {
				// The motion's keyframes go on the clip as a set op's would (merged with its other keys).
				const { op: _op, match, voice, ...motion } = op;
				let words: { start: number; end: number }[] | undefined;
				if (voice !== undefined) {
					if (motion.motion !== "talk") throw new Error("motion voice: only talk follows a voice");
					// The voice clip is only read, so a locked one is fine.
					const heard = resolveMatch(list, rootSceneId, voice);
					if ("error" in heard) throw new Error(`motion voice: ${heard.error}`);
					const character = find(match);
					if (heard.hit.sceneId !== character.sceneId) throw new Error("motion voice: the voice clip must be in the character's scene");
					const clip = heard.hit.element as TimelineElement & { mediaId?: unknown; retime?: { rate?: number } };
					const spoken = wordsFor(clip.mediaId);
					if (!spoken?.length) throw new Error("motion voice: the voice clip's media has no words (send a words op, or get its words first)");
					const rate = clip.retime?.rate ?? 1;
					const clipStart = seconds(clip.startTime);
					const clipEnd = clipStart + seconds(clip.duration);
					// Source seconds to the timeline, then relative to the character's clip; words cut off by the voice clip are left out.
					const onTimeline = (source: number) => clipStart + (source - seconds(clip.trimStart)) / rate;
					words = spoken
						.map((word) => ({ start: onTimeline(word.start), end: onTimeline(word.end) }))
						.filter((word) => word.start >= clipStart - 1e-6 && word.end <= clipEnd + 1e-6)
						.map((word) => ({ start: word.start - seconds(character.element.startTime), end: word.end - seconds(character.element.startTime) }));
				}
				const keyframes = motionKeyframes({ ...motion, ...(words ? { words } : {}) });
				run({ op: "set", match, keyframes, keyframesMode: "merge" }, result);
				result.motion = op.motion;
				result.keyframes = keyframes.length;
				return;
			}
			case "replace-media": {
				const byMedia = op.mediaId !== undefined;
				if (byMedia === (op.match !== undefined)) throw new Error("replace-media needs mediaId (every clip showing that file) or match (one clip), not both");
				const loaded = mediaFor(replacementOf(op));
				if (!loaded) throw new Error("replace-media: the new file did not load");
				let fromId: string;
				let clips: string[] | undefined;
				if (byMedia) {
					if (typeof op.mediaId !== "string") throw new Error("replace-media: mediaId must be a string");
					fromId = op.mediaId;
				} else {
					const hit = find(op.match);
					if (!isMediaClip(hit.element)) throw new Error(`replace-media: ${hit.element.agentId ?? hit.element.name} shows no file of the project`);
					fromId = hit.element.mediaId;
					clips = [hit.element.id];
				}
				if (fromId === loaded.id) throw new Error("replace-media: the clips already show this file");
				const reachable = new Set(getReachableScenes(list, rootSceneId).map((scene) => scene.id));
				const { scenes: next, outcome } = replaceMediaInScenes({
					scenes: list.filter((scene) => reachable.has(scene.id)), fromId, clips, fps,
					media: { id: loaded.id, type: loaded.type, duration: loaded.duration },
				});
				// Every op that finds a clip changes it: with a locked one among them, none changes.
				if (outcome.locked) throw new Error(`locked: ${outcome.locked} ${outcome.locked === 1 ? "clip showing this file is" : "clips showing this file are"} locked in the editor; ask the person to unlock ${outcome.locked === 1 ? "it" : "them"}, or replace the others one by one with match`);
				if (!outcome.replaced.length) throw new Error(`no clip shows media ${fromId}`);
				for (const scene of next) if (scene !== sceneOf(scene.id)) replace(scene);
				const refs = outcome.replaced.map(({ sceneId, elementId }) => ({ sceneId, elementId }));
				touched.push(...refs);
				result.mediaId = loaded.id;
				result.from = fromId;
				addresses(result, "elements", refs);
				// Per element: kept (the same part plays), moved-trim (the trim moved back), shortened (the file is shorter than the clip).
				result.fits = outcome.replaced.map(({ fit }) => fit);
				return;
			}
			case "delete": {
				const hit = find(op.match);
				assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: "all", scenes: list });
				editTracks(hit.sceneId, (tracks) => {
					(orderedTracks(tracks).find((t) => t.id === hit.track.id) as any).elements.splice(hit.index, 1);
				});
				result.element = { sceneId: hit.sceneId, id: hit.element.id };
				return;
			}
			case "group": {
				if (!Array.isArray(op.match) || op.match.length === 0) throw new Error("group needs match:[...]");
				const hits = op.match.map(find);
				const hostSceneId = hits[0].sceneId;
				if (hits.some((hit) => hit.sceneId !== hostSceneId)) throw new Error("group: all elements must be in the same scene");
				// Grouping moves clips off their tracks: not ones the user moved to another track (or whose track
				// they changed) since basedOn.
				for (const hit of hits) assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: ["track"], scenes: list });
				const built = buildCompoundFromElements({
					scenes: list, hostSceneId, name: op.name,
					elements: hits.map((hit) => ({ trackId: hit.track.id, elementId: hit.element.id })),
				});
				list = built.scenes;
				if (op.agent_id) {
					const host = sceneOf(hostSceneId);
					const tracks = cloneTracks(host.tracks);
					const track = orderedTracks(tracks).find((t) => t.id === built.compound.trackId) as any;
					track.elements = track.elements.map((e: any) => (e.id === built.compound.elementId ? { ...e, agentId: op.agent_id } : e));
					replace({ ...host, tracks });
				}
				result.agentId = op.agent_id;
				result.sceneId = built.sceneId;
				touched.push({ sceneId: hostSceneId, elementId: built.compound.elementId });
				address(result, "compound", hostSceneId, built.compound.elementId);
				addresses(result, "elements", hits.map((hit) => ({ sceneId: built.sceneId, elementId: hit.element.id })));
				return;
			}
			case "ungroup": {
				const hit = find(op.match);
				if (!isCompoundElement(hit.element)) throw new Error(`ungroup: not a compound clip (${hit.element.agentId ?? hit.element.name})`);
				// Ungrouping can give the content new ids (later ops would see it as new) and drops the content
				// scene with its notes: refused if the user changed the compound or anything in it since basedOn.
				assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: "all", scenes: list });
				const restored = ungroupCompoundElement({ scenes: list, hostSceneId: hit.sceneId, ref: { trackId: hit.track.id, elementId: hit.element.id }, fps });
				list = restored.scenes;
				const refs = restored.elements.map((ref) => ({ sceneId: hit.sceneId, elementId: ref.elementId }));
				touched.push(...refs);
				addresses(result, "elements", refs);
				return;
			}
			case "note": {
				if (!validNote(op.text, op.start, op.end) || (op.match !== undefined && !Array.isArray(op.match))) throw new Error("invalid note");
				const bookmarks = bookmarksOfRoot();
				const time = getFrameTime({ time: secs(op.start), fps });
				if (bookmarks.some((b) => b.time === time)) throw new Error("bookmark already exists at this time");
				const hits = (op.match ?? []).map(find);
				const id = generateUUID();
				bookmarks.push({ id, time, note: op.text, duration: op.end === undefined ? undefined : roundMediaTime({ time: Math.max(0, secs(op.end) - time) }), elementIds: hits.map((hit) => hit.element.id), author: "agent", resolved: false, createdAt: new Date().toISOString() });
				setRootBookmarks(bookmarks);
				result.id = id;
				return;
			}
			case "reply-note": {
				const { scene, index } = findNote(op);
				const bookmarks = [...scene.bookmarks];
				result.id = op.id;
				if (typeof op.text !== "string" || !op.text.trim()) throw new Error("invalid note or reply");
				assertNoteNotStale({ base, now, sceneId: scene.id, noteId: op.id });
				const reply = { id: generateUUID(), text: op.text, author: "agent" as const, createdAt: new Date().toISOString() };
				bookmarks[index] = { ...bookmarks[index], replies: [...(bookmarks[index].replies ?? []), reply] };
				replace({ ...scene, bookmarks });
				result.replyId = reply.id;
				return;
			}
			case "resolve-note": {
				const { scene, index } = findNote(op);
				const bookmarks = [...scene.bookmarks];
				result.id = op.id;
				// Not a note the user reopened (or changed) since basedOn.
				assertNoteNotStale({ base, now, sceneId: scene.id, noteId: op.id });
				bookmarks[index] = { ...bookmarks[index], resolved: true };
				replace({ ...scene, bookmarks });
				return;
			}
			case "delete-note": {
				const { scene, index } = findNote(op);
				const note = scene.bookmarks[index];
				result.id = op.id;
				// Only a note the agent wrote and the person has not answered: the person's notes and replies stay.
				if (note.author !== "agent" || note.replies?.some((reply) => reply.author !== "agent")) {
					throw new Error("only a note the agent wrote, without the person's replies, can be deleted");
				}
				assertNoteNotStale({ base, now, sceneId: scene.id, noteId: op.id });
				replace({ ...scene, bookmarks: scene.bookmarks.filter((_, i) => i !== index) });
				return;
			}
			default:
				throw new Error(`unknown op: ${(op as { op?: unknown })?.op}`);
		}
	};

	for (const [i, op] of ops.entries()) {
		if (results[i]) continue;
		const result: any = { op: op?.op };
		if (op && "match" in op && op.match !== undefined) result.match = op.match;
		const saved = { list, touched: touched.length, finish: finish.length };
		operation = { keep: (op?.onConflict ?? onConflict) === "keep" };
		try {
			run(op, result);
			if ((op as { force?: unknown })?.force !== true) {
				const banned = bannedPlacement(saved.list, touched.slice(saved.touched));
				if (banned) throw new Error(banned);
			}
			if (list !== saved.list && operation.keep) {
				const relocation = protectedCompoundRelocation(saved.list, list);
				if (relocation) {
					operation.hit = relocation;
					result.kept = ["track"];
					throw new Error(`the edit would move ${relocation.element.name || relocation.element.id} off its protected track`);
				}
			}
			result.ok = true;
			// Cuts this op left inside a spoken word (video and audio clips whose media has words).
			const warnings = touched.slice(saved.touched).flatMap(({ sceneId, elementId }) => {
				const element = elementIn(sceneId, elementId) as (TimelineElement & { mediaId?: unknown }) | undefined;
				if (!element || (element.type !== "video" && element.type !== "audio")) return [];
				const fromAsset = op?.op === "add" || op?.op === "replace" ? mediaFor(op.element as AgentElement)?.words : undefined;
				const words = (typeof element.mediaId === "string" ? draftWords.get(element.mediaId) : undefined) ?? fromAsset ?? wordsFor(element.mediaId);
				return words ? cutWarnings(element, words).map((warning) => ({ elementId, ...warning })) : [];
			});
			if (warnings.length) result.cutWarnings = warnings;
			const release = operation.release;
			if (release?.fields.size) released.set(release.id, new Set([...(released.get(release.id) ?? []), ...release.fields]));
		} catch (error) {
			// An op that fails changes nothing; the rest of the draft still applies.
			list = saved.list;
			touched.length = saved.touched;
			finish.length = saved.finish;
			for (const key of Object.keys(result)) if (key !== "op" && key !== "match" && key !== "id" && key !== "agentId" && key !== "kept") delete result[key];
			if (op?.op === "add") result.name = op.element?.name;
			result.ok = false;
			result.error = message(error);
			if (error instanceof StaleError) {
				result.stale = true;
				result.fields = error.fields;
				result.current = error.current;
			} else if (operation.hit) {
				const { element, track } = operation.hit;
				const sourceDuration = isCompoundElement(element) ? compoundSourceDuration(element) : element.sourceDuration;
				result.current = { start: seconds(element.startTime), duration: seconds(element.duration),
					trimStart: seconds(element.trimStart), trackId: track.id,
					sourceDuration: sourceDuration === undefined ? undefined : seconds(sourceDuration) };
			}
		}
		results[i] = result;
	}
	if (atomic && results.some((r) => !r?.ok)) {
		// All or nothing: the ops that would have applied are reported as skipped; nothing changes.
		const skipped = (r: any) => ({ op: r.op, ...(r.match !== undefined ? { match: r.match } : {}), ...(r.agentId !== undefined ? { agentId: r.agentId } : {}), ok: false, skipped: true, error: "not applied: another op of this atomic draft failed" });
		return { scenes, touched: [], applied: false, results: results.map((r) => (r?.ok ? skipped(r) : r)), words: new Map() };
	}
	// Derived compound state up front (track relocation, durations), so applying the draft adds no
	// side effects to other scenes and one undo restores exactly what it changed.
	list = syncCompoundDurations(relocateVisualCompounds(list));
	for (const fill of finish) fill();
	return { scenes: list, results, touched, applied: true, words: draftWords };
}
