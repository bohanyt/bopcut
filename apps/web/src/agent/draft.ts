import { validateElementTrackCompatibility } from "@/timeline/placement/compatibility";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { keepTiming, mergeHumanFields, takeHumanFields, validateKeptFit } from "./human-conflicts";
import { withHumanFields, isHumanFieldPath, equalHumanValue } from "@/timeline/human-fields";
// Agent draft ops applied to a copy of the project's scenes. Pure: the bridge loads assets first,
// then wraps the resulting scene list in one command, so the whole draft is one Undo step even
// when it touches several scenes (the root timeline and compound clip contents).
// Ops that need no keep policy (onConflict: keep) have their own handlers in draft-ops/; add, set,
// replace and animate stay here with the merge of what the person changed.
import type { ParamValues } from "@/params";
import { type ElementRecord, StaleError, assertNotStale, assertRippleNotStale, fieldsMapOf, humanFieldsSince, placePaths, touchedFields } from "./stale";
import { calculateTotalDuration, type Bookmark, type SceneTracks, type TScene, type TimelineElement } from "@/timeline";
import { mediaTime, type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { isCompoundElement, relocateVisualCompounds, sceneHasVisualContent, syncCompoundDurations } from "@/timeline/compound";
import { rippleEveryTrack } from "@/timeline/track-gaps";
import { elementsById } from "@/attach/follow";
import { hasPlace } from "@/attach/links";
import { ZOOM_EFFECT } from "@/effects/definitions/looks";
import { type AgentAttachTo, attachAgentClips, parseLink, type PendingAttachment } from "./attach";
import { type AgentPlace, leftByZooms, mirroredBy } from "./place";
import { followClipLinks } from "@/timeline/caption-link";
import { scenesUpToDate } from "@/timeline/property-follow";
import type { FrameRate } from "opencut-wasm";
import { noteId } from "./notes";
import { type AgentAsset, type AgentEasing, type AgentElement, type AgentKeyframe, type AgentSpace, type AgentTrackRef, type LoadedMedia, agentSpace, checkAgentDuration, checkAgentTrim, checkSeconds, secs } from "./elements";
import { applyElementUpdate } from "@/timeline/update-pipeline";
import { isRetimableElement } from "@/timeline/element-utils";
import { getSourceSpanAtClipTime, getTimelineDurationForSourceSpan } from "@/retime";
import { clipSourceEnd, isRetimed } from "@/retime/curve";
import { agentRetime } from "./speed";
import { paramWarnings } from "./added-fields";
import { checkOpFields, meantOp } from "./op-fields";
import { checkHeld, curveNamed, goWithHeld, withCurves } from "./held-field";
import { type ModelFacts, unknownParts, unlitModels } from "./model-parts";
import { type BuildContext, applyAgentKeyframes, checkAllAddedFields, cloneTracks, easeAgentKeyframe, placeAgentElement, upsertAgentKeyframe } from "./compound-content";
import { type AgentMatch, type ElementHit, addressOf, getReachableScenes, getScenePaths, orderedTracks, resolveCompoundTarget, resolveMatch } from "./scene-graph";
import { updateAgentCaption, type AgentCaption } from "./captions";
import { calledIn, refuseOnFollower } from "./follow";
import { type AgentRules, agentPaths, applyAgentRules, applyPendingRules, letGoByRules, refuseKeyedFollow } from "./rules";
import { agentKeyframeValue } from "./keyframe-value";
import { type AgentMask, buildAgentMasks, maskedSize } from "./masks";
import { keysOfMasks } from "@/masks/at-time";
import { type AgentEffect, type AgentEffectsMode, applyAgentEffects, checkNoEffectParams, layerSettings } from "./effects";
import { reconcileCaptionEdit } from "@/text/caption";
import { type SourceWord } from "@/media/words";
import { reviewConflict } from "@/timeline/bookmarks/review";
import { type WordRef, cutAtWords, cutWarnings, playedSpan, snapCutsToWords, sourceEnd, wordInside } from "@/timeline/word-cuts";
import { type EvidenceOp } from "./evidence";
import { type FreezeOp } from "./freeze";
import { type ReplaceMediaOp } from "./replace-media-op";
import { type MotionOp } from "./motions";
import { applyPendingMotions, clearKeyWindows, moveClip } from "./motion-clip";
import { type BannedSpan, bannedHits } from "./asset-facts";
import { isLockedElement, lockedClipError } from "@/timeline/lock";
import { type AgentAnimateSide, animateAgentElement, animateParams, parseAgentAnimate, readAnimationPresets } from "./animate";
import { buildGraphicParamPath } from "@/animation/graphic-param-channel";
import { checkPresetParams } from "@/animation/presets";
import type { DraftContext } from "./draft-ops/context";
import { TRANSITION_TYPES, type TransitionType, transitionOp } from "./draft-ops/transition";
import { splitLayoutOp } from "./draft-ops/split-layout";
import { faceFollowOp } from "./draft-ops/face-follow";
import { atSaid } from "./draft-ops/heard";
import { wholeTrack, wholeTrackOp } from "./draft-ops/whole-track";
import { followPointOp } from "./draft-ops/follow-point";
import { splitShotsOp } from "./draft-ops/split-shots";
import { lineUpOp } from "./draft-ops/line-up";
import { rulesOp } from "./draft-ops/rules";
import { plainTextWarning } from "./plain-text";
import { lateKeysWarning, scaleKeysWarning } from "./scale-keys";
import type { Shape } from "./shapes";
import { isSeparatedAudioOf } from "@/timeline/audio-separation";
import { anglesOp } from "./draft-ops/angles";
import { askedAngle, multicamOp } from "./draft-ops/multicam";
import type { LinedRecording } from "@/multicam/line-up-answer";
import { fineTrimOp, type FineTrimOp } from "./draft-ops/fine-trim";
import type { OwnTemplateOf } from "./own-templates";
import { checkSetMedia } from "./picture-prep";
import { takesPicture } from "@/space3d/lights";
import type { FollowPointOp, PointSeen } from "./point-follow-prep";
import type { ShotPlan } from "./split-shots-prep";
import type { CoverOp, CoverParts } from "./cover-prep";
import type { FollowedClip } from "@/reframe/follow-trace";
import { deleteNoteOp, noteOp, replyNoteOp, resolveNoteOp } from "./draft-ops/notes";
import { mixOp } from "./draft-ops/mix";
import { trackSoundOp, type TrackSoundOp } from "./draft-ops/track-sound";
import { typingSoundOp, type TypingSoundOp, type TypingSounds } from "./draft-ops/typing-sound";
import { coverOp } from "./draft-ops/cover";
import { cutOp, freezeOp } from "./draft-ops/cut";
import { deleteOp, groupOp, ungroupOp } from "./draft-ops/structure";
import { replaceVoiceOp, type ReplaceVoiceOp } from "./draft-ops/replace-voice";
import { framedLength, framedStart, overlapped, touching } from "./touching";
import { wordsPerCaptionOp, type WordsPerCaptionOp } from "./draft-ops/words-per-caption";
import { captionsOp, type CaptionsOp } from "./draft-ops/captions";
import { audioTrackOp, evidenceOp, motionOp, replaceMediaOp, wordsOp } from "./draft-ops/media";
import { fillTemplateFields, refuseFieldsAsParams, renewTemplate, templateOp } from "./draft-ops/template";
import { stretchedContent, stretchTemplate, wholeTemplatePatch } from "@/templates/stretch";
import { unknownOp } from "./guide/ops";

/** `compound` = add into that compound clip's content (times relative to it). */
export type DraftTrackRef = AgentTrackRef & { compound?: AgentMatch };
type ConflictPolicy = "keep" | "refuse";
/** `force: true`: the op may make a clip play a banned span (the person agreed; see bannedOf). */
export type DraftOp = { onConflict?: ConflictPolicy; take?: string[]; force?: boolean } & (
	| {
		op: "set"; match: AgentMatch; start?: number; duration?: number; trimStart?: number; params?: Record<string, unknown>; caption?: Partial<AgentCaption>;
		/** `"words"`: after the change, a start or end inside a spoken word moves out of it (see word-cuts). */
		cut?: "words";
		/** Starts the clip where this word starts / ends it where this word ends (see word-cuts `cutAtWords`). */
		startAtWord?: WordRef; endAfterWord?: WordRef;
		/** `merge` (default) upserts these keys; `replace` first drops every keyframe of the element. */
		keyframes?: AgentKeyframe[]; keyframesMode?: "merge" | "replace" | "window";
		/** What its properties do by themselves, after `keyframes`: each path given gets its rule, or loses it with null (see agent/rules). */
		rules?: AgentRules;
		/** Video and audio: plays at this rate, or on this speed ramp, keeping the source span (the clip gets longer or shorter), like the editor's speed. */
		speed?: AgentElement["speed"]; maintainPitch?: boolean; muteRamp?: boolean;
		/** Replaces the clip's masks (`[]` removes them); see AgentElement.masks. */
		masks?: AgentMask[];
		/** The clip's own effects: `merge` (default) changes the effect named or adds it, `replace` makes this the whole list (`[]` removes them). */
		effects?: AgentEffect[]; effectsMode?: AgentEffectsMode;
		/** The clip's new name, as the timeline shows it. */
		name?: string;
		/** Compound clips: its content becomes a 3D scene ("3d") or flat layers again ("flat"). */
		space?: AgentSpace;
		/** A piece of a multicam clip: the angle it shows, by number from 1. */
		angle?: number;
		/** The clip of the same timeline it follows from now on; null lets it go. It stays where it is seen at `at` (see agent/attach). */
		attachTo?: AgentAttachTo;
		/** A point of the clip goes on a point of another clip, which it follows from now on, or of the frame, this wide (see agent/place). */
		place?: AgentPlace;
		/** Templates: what is filled in, by field id, such as `{title: "Sari Wulandari"}` (see draft-ops/template). */
		fields?: Record<string, unknown>;
		/** Templates, before `fields`: laid out for the frame of the timeline, or made again from the newest version of their design (see draft-ops/template). */
		template?: "fit" | "update";
		/** Video: whether it plays the sound of its own file. */
		sourceAudio?: boolean;
	}
	| { op: "delete"; match: AgentMatch }
	/** Deletes the matched element and puts `element` in its place, as one op (all or nothing). */
	| { op: "replace"; match: AgentMatch; element: Partial<AgentElement>; track?: AgentTrackRef }
	/** Clips show a new file and keep their place, length, trim, keyframes and effects (see agent/replace-media-op). */
	| ReplaceMediaOp
	/** The voice read again: the clips, keyframes, captions and notes timed to the old words go to the same words of the new ones (see draft-ops/replace-voice). */
	| ReplaceVoiceOp
	/** Captions made again with another count of words each, from the times of their words (see draft-ops/words-per-caption). */
	| WordsPerCaptionOp
	/** Captions made from the words the timeline's clips have (see draft-ops/captions). */
	| CaptionsOp
	/** A ready-made motion of a character's parts, as keyframes on the clip (see agent/motions). */
	| (Omit<MotionOp, "match"> & { match: AgentMatch })
	/** `review: true` stages it for the person's review: what it covers is theirs until they Keep or Reject it. */
	| { op: "note"; text: string; start: number; end?: number; match?: AgentMatch | AgentMatch[]; review?: boolean }
	| { op: "resolve-note"; id: string; sceneId?: string }
	/** A new Mix (user scene) copied from `from` (default the root), with its own frame when width and height are given (see draft-ops/mix). */
	| { op: "mix"; name: string; from?: string; shape?: Shape; width?: number; height?: number; empty?: boolean }
	/** A cover picture as a new scene: the frame at `at`, its cut-out subject and big text (see agent/cover-prep). */
	| CoverOp
	| { op: "delete-note"; id: string; sceneId?: string }
	/** Goes back to an earlier version of the project (`list_versions`), as the draft's only op (see agent/restore-version-draft). */
	| { op: "restore-version"; id: string }
	| { op: "reply-note"; id: string; sceneId?: string; text: string }
	| { op: "add"; track: DraftTrackRef; element: AgentElement }
	/** `space: "3d"`: the clips become one 3D scene (see AgentCompoundContent). */
	| { op: "group"; agent_id?: string; name?: string; space?: AgentSpace; match: AgentMatch[] }
	| { op: "ungroup"; match: AgentMatch }
	/** Spoken words of a project media file (source seconds), kept with it; later ops of the draft use them. */
	| { op: "words"; mediaId: string; words: SourceWord[] }
	/** The audio track (from 0) a project media file is heard on; its stored words go (see audio-track). */
	| { op: "audio-track"; mediaId: string; track: number }
	/** The sound effects all clips of a track go through together (see draft-ops/track-sound). */
	| TrackSoundOp
	/** The clicks of a typed text as a sound under it (see draft-ops/typing-sound). */
	| TypingSoundOp
	/** Cuts [start, end) (root timeline seconds) out of every track; everything after moves up. */
	| { op: "cut"; start: number; end: number }
	/** A screenshot zoomed to each box in turn, with a highlighter stroke across it (see agent/evidence). */
	| EvidenceOp
	/** A video clip holds the frame at `at` for `duration` seconds (see agent/freeze). */
	| FreezeOp
	/**
	 * A transition into the matched clip from the clip before it on its track, made of editable parts:
	 * `flash`/`dip` a full-canvas colour that fades in and out over the cut; `crossfade` the end of the
	 * clip before, continued on a track just above and fading out; `slide-left` (`-right`, `-up`, `-down`)
	 * that continuation sliding out while the matched clip slides in from the other side; `whip` a slide
	 * left that blurs; `blur`, `zoom-in`, `zoom-out` and `spin` the continuation blurring, growing,
	 * shrinking or turning as it fades; `wipe`, `circle`, `glitch` and the other mixed kinds that continuation
	 * mixed with the matched clip by the compositor, with the kind's `params` (timeline/transition-types.ts).
	 * `easing` shapes every move of it. With `replace`, the transition the clip has is changed: what the op
	 * leaves out (the kind too) stays as it was. `type: "none"` removes it.
	 */
	| { op: "transition"; match: AgentMatch; type?: TransitionType | "none"; replace?: boolean; duration?: number; color?: string; easing?: AgentEasing; params?: Record<string, string | number> }
	/** The game on top and the facecam below, from one video clip (a vertical canvas): see AGENT.md, *Split layout*. `facecam` is in fractions of the clip's picture, `seen` in those of the frame at `at`. */
	| { op: "split-layout"; match: AgentMatch; facecam?: { x: number; y: number; width: number; height: number }; seen?: { x: number; y: number; width: number; height: number }; at?: number; split?: number; gameX?: number }
	/**
	 * The matched video clip follows the face at `point` (fractions of its picture, from the top left; or `seen`, in those of the frame) as
	 * seen at `at` (root seconds, default the clip's start): behind a canvas-locked window (split-layout's
	 * facecam) it moves inside the window, otherwise it fills the frame. See AGENT.md, *Following a face*.
	 * The frames are read before the draft runs: by the editor, or by the server with ffmpeg.
	 */
	| { op: "face-follow"; match: AgentMatch; point?: { x: number; y: number }; seen?: { x: number; y: number }; at?: number }
	/**
	 * The matched clip stays on the `point` of the `video` clip's picture (fractions of it, from the top left) as seen at
	 * `at` (root seconds, default the first moment both are there), as far from it as it is then, or by `offset` (canvas
	 * pixels); with `size` and `turn` it also grows and turns with the thing there. `from`: it follows a point of that video already, and its keyframes before that second stay. See AGENT.md,
	 * *Following a point*. The frames are read before the draft runs: by the editor, or by the server with ffmpeg.
	 */
	| FollowPointOp
	/**
	 * The matched video clip split where its picture changes shot (see AGENT.md, *Splitting into shots*).
	 * The frames are read before the draft runs: by the editor, or by the server with ffmpeg.
	 */
	| { op: "split-shots"; match: AgentMatch; sensitivity?: number; shortest?: number; skip?: number[] }
	/**
	 * Moves recordings of the same moment to where their sound matches; `move: false` only says where that is.
	 * The server compares the sound before the draft runs.
	 */
	| { op: "line-up"; match: AgentMatch[]; move?: boolean }
	/**
	 * Recordings of the same moment, lined up by their sound, as one multicam clip: an angle per camera, numbered
	 * from Main upward. `sound`: the recordings that are heard (default: the separate sounds, else one camera);
	 * `names`: the angles', in order; `lineUp: false` keeps the places the recordings have.
	 * `media` instead of `match`: recordings that are not on the timeline, by media id or as an add's `asset`; the
	 * clip goes at `start` (default 0) on `track` (default Main).
	 */
	| { op: "multicam"; agent_id?: string; name?: string; match?: AgentMatch[]; media?: (string | AgentAsset)[]; start?: number; track?: AgentTrackRef; sound?: (string | AgentMatch)[]; names?: string[]; lineUp?: boolean; fill?: boolean }
	/** Which angle of a multicam clip shows from each time on, until `to` (default its end): `[time, angle]` in seconds of the timeline (see draft-ops/angles). `fill`: every angle covers the frame, or (false) is whole inside it. */
	| { op: "angles"; match: AgentMatch; cuts?: [number, number][]; to?: number; fill?: boolean }
	/** Moves the cut at a clip, the recording inside it, or the clip between its neighbours; the timeline stays as long (see draft-ops/fine-trim). */
	| FineTrimOp
	/**
	 * A ready-made design (`list_templates`) as a clip, with what is filled in by field id, on a free layer above the
	 * pictures unless `track` names one. The clips inside are named `<agent_id>.<part>`, such as `guest.title`.
	 */
	| { op: "template"; template: string; agent_id?: string; name?: string; start?: number; when?: string; duration?: number; track?: DraftTrackRef; fields?: Record<string, unknown> }
	/** The same rules (see agent/rules) for a list of clips, each by a match or only its agentId or id; a wiggle goes its own way on each. */
	| { op: "rules"; match: (AgentMatch | string)[]; rules: AgentRules; /** Seconds that each next clip follows later than the one before. */ step?: number }
	/** In and out animation presets on the matched clip (see agent/animate). */
	| { op: "animate"; match: AgentMatch; in?: AgentAnimateSide; out?: AgentAnimateSide }
	| ({ op: "compound"; track?: DraftTrackRef; agent_id?: string; name: string; start: number; duration?: number; trimStart?: number }
		& Pick<AgentElement, "params" | "keyframes" | "rules" | "masks" | "group" | "attachTo" | "place"> & NonNullable<AgentElement["compound"]>));
export { TRANSITION_TYPES, type TransitionType };
/** `atomic: true`: if any op fails, the draft changes nothing. */
/** `sceneId`: the Mix (user scene) whose timeline the draft edits, instead of the one open in the editor. */
export type Draft = { schema: string; rev: string; label?: string; projectId?: string; sceneId?: string; atomic?: boolean; basedOn?: string; onConflict?: ConflictPolicy; ops: DraftOp[] };
export type Touched = { sceneId: string; elementId: string };
/** A clip a cut or freeze left with a new cut (`from`: the clip of the same scene it was split off), for its cut warnings. */
export type Piece = Touched & { from?: string };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const INTERPOLATIONS: unknown[] = ["linear", "hold", "bezier"];
const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;
const wordCutFields = ["start", "duration", "trimStart"] as const;
/**
 * A clip's end stays where it was to within this (source seconds) when only its start moved: a retimed
 * clip's span is rounded to whole ticks. A start is compared exactly (its trim is in ticks).
 */
const END_ROUNDING = 0.5 / TICKS_PER_SECOND + 1e-9;
/** A piece split off a clip keeps that clip's end (a split never moves it): to within its splits' rounding, far under a frame. */
const SPLIT_END = 1e-3;
/** How far (ticks) a clip's played span may reach past its file: the rounding of its splits and speed. */
const SOURCE_DRIFT = 1e-3 * TICKS_PER_SECOND;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

type SetOp = Extract<DraftOp, { op: "set" }>;
/** Every field a `set` op reads (the type keeps this list complete). */
const SET_FIELDS: Record<keyof SetOp, true> = {
	op: true, match: true, onConflict: true, take: true, force: true, start: true, duration: true, trimStart: true, name: true, params: true, caption: true,
	keyframes: true, keyframesMode: true, rules: true, speed: true, maintainPitch: true, muteRamp: true, masks: true, effects: true, effectsMode: true, cut: true, startAtWord: true, endAfterWord: true,
	space: true, angle: true, attachTo: true, place: true, fields: true, template: true, sourceAudio: true,
};
/** What to send instead, for snapshot fields that a `set` does not change. */
const SET_INSTEAD: Record<string, string> = {
	end: "send duration: end = start + duration",
	trimEnd: "trimEnd follows from trimStart and duration",
	mediaId: "another file: replace-media",
	media: "another file: replace-media",
	asset: "another file: replace-media",
	text: "send params.content, or caption.text for a caption",
	effectParams: "an effect's settings go in params on an adjustment layer, and in effects: [{type, params}] on a clip",
	animate: 'how it comes in and goes out has its own op: {"op": "animate", match, in, out}',
	type: "another kind of clip: replace",
	effectType: "another kind of clip: replace",
	id: "name the clip in match",
	agentId: "name the clip in match",
	agent_id: "name the clip in match",
};

/** A field a `set` does not read fails the op, so a typo or a snapshot-only field is never dropped unnoticed. */
function checkSetFields(op: SetOp, element: TimelineElement): void {
	const unknown = Object.keys(op).filter((key) => !Object.hasOwn(SET_FIELDS, key));
	if (!unknown.length) return;
	const hints = unknown.flatMap((key) => {
		if (Object.hasOwn(SET_INSTEAD, key)) return [SET_INSTEAD[key]];
		return Object.hasOwn(element.params, key) ? [`${key} goes in params: params.${key}`] : [];
	});
	const takes = Object.keys(SET_FIELDS).filter((key) => key !== "op" && key !== "match").join(", ");
	throw new Error(`set: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}${hints.length ? ` (${hints.join("; ")})` : ""}; set takes ${takes} (${element.agentId ?? element.name})`);
}

const ANIMATE_FIELDS: ReadonlySet<string> = new Set(["op", "match", "in", "out", "onConflict", "take", "force"]);

function checkDraftStart({ start, agent_id, name }: { start?: number; agent_id?: string; name: string }): void {
	checkSeconds({ start, agent_id, name });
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
	return relocatedCompounds(before, after).find(({ element }) => element.agentId && element.humanFields?.includes("track"));
}

/**
 * Compound clips on an audio track that hold pictures after an edit and did not before it: the draft's
 * end moves them to a video track (relocateVisualCompounds).
 */
function relocatedCompounds(before: TScene[], after: TScene[]): ElementHit[] {
	const previousVisuals = new Map<string, boolean>();
	const currentVisuals = new Map<string, boolean>();
	const hits: ElementHit[] = [];
	for (const { id: sceneId, tracks } of after) {
		for (const track of tracks.audio) {
			for (const [index, element] of track.elements.entries()) {
				if (!isCompoundElement(element)) continue;
				if (!sceneHasVisualContent({ scenes: after, sceneId: element.sceneId, cache: currentVisuals })) continue;
				const old = before.find((scene) => scene.id === sceneId)?.tracks.audio
					.flatMap((lane) => lane.elements).find((clip) => clip.id === element.id);
				// An earlier op with the legacy policy may already have caused this relocation.
				if (old && isCompoundElement(old) &&
					sceneHasVisualContent({ scenes: before, sceneId: old.sceneId, cache: previousVisuals })) continue;
				hits.push({ sceneId, track, index, element });
			}
		}
	}
	return hits;
}

/** Property paths (and values) one `set` keyframe writes: `scale` = both axes, relative to the element's own scale. */
function keyframeTargets(el: any, k: AgentKeyframe): { propertyPath: string; value: AgentKeyframe["value"] }[] {
	if (!k || typeof k !== "object" || typeof k.path !== "string" || !k.path || typeof k.time !== "number" || !Number.isFinite(k.time)
		|| !((typeof k.value === "number" && Number.isFinite(k.value)) || typeof k.value === "string" || typeof k.value === "boolean")
		|| (k.interpolation !== undefined && !INTERPOLATIONS.includes(k.interpolation))) {
		throw new Error(`invalid keyframe: ${JSON.stringify(k)} (${el.agentId ?? el.name})`);
	}
	return agentPaths(el, k.path).map((propertyPath) => ({ propertyPath, value: agentKeyframeValue({ params: el.params, propertyPath, keyframe: k }) }));
}

/**
 * A track the edit did not change keeps its original element list, so the ripple diff, the stale check and
 * the editor skip it by identity (`tracks` are the mutable copies of `before`, see cloneTracks).
 */
function keepUntouchedElements(before: SceneTracks, tracks: SceneTracks): void {
	const original = new Map(orderedTracks(before).map((track) => [track.id, track.elements] as const));
	for (const track of orderedTracks(tracks)) {
		const elements = original.get(track.id);
		if (elements && elements !== track.elements && elements.length === track.elements.length &&
			elements.every((element, index) => element === track.elements[index])) track.elements = elements as typeof track.elements;
	}
}

export function computeAgentDraft({ scenes, rootSceneId, ops, mediaFor: mediaOf, canvas, fps, ripple, atomic = false, results: initial = [], base, wordsOf, scriptWordsOf, onConflict, sizeOf: projectSizeOf, isModel = () => false, mediaType = () => undefined, groundUnder, bannedOf, followOf, pointOf, shotsOf, coverOf, captionsOf, typing, lineUpOf, templateOf, models, hasSound = () => true, textContext }: {
	scenes: TScene[]; rootSceneId: string; ops: DraftOp[]; mediaFor: (e: AgentElement) => LoadedMedia | undefined;
	/** What following the face of each `face-follow` op found (the editor reads the frames first), or why it could not. */
	followOf?: (op: DraftOp) => FollowedClip[] | string | undefined;
	/** Where the point of each `follow-point` op was found (the editor reads the frames first), or why it could not be followed. */
	pointOf?: (op: DraftOp) => PointSeen | string | undefined;
	/** Where each `split-shots` op's clip changes shot (the editor reads the frames first), or why it could not be found. */
	shotsOf?: (op: DraftOp) => ShotPlan | string | undefined;
	/** The frame and cut-out subject of each `cover` op (the editor makes them first), or why they could not be made. */
	coverOf?: (op: DraftOp) => CoverParts | string | undefined;
	/** The sounds of `typing-sound` ops, which the editor makes; none elsewhere. */
	typing?: TypingSounds;
	/** The text preset and the glossary for each `captions` op (the editor reads them first), or why it has none. */
	captionsOf?: DraftContext["captionsOf"];
	/** How the recordings of each `line-up` op line up (the server compares their sound first), or why it could not be found. */
	lineUpOf?: (op: DraftOp) => LinedRecording[] | string | undefined;
	/** The person's own templates that `template` ops name (read first), or why one cannot be used. */
	templateOf?: OwnTemplateOf;
	hasSound?: (mediaId: string) => boolean;
	/** What the files of the models the draft moves or lights say, by media id (read first). */
	models?: ReadonlyMap<string, ModelFacts>;
	/** The picture size of a project media file, if known. */
	sizeOf?: (mediaId: string) => { width: number; height: number } | undefined;
	/** What measures text for a `place`, where there is no browser. */
	textContext?: CanvasRenderingContext2D;
	/** Whether a project media file is a 3D model. */
	isModel?: (mediaId: string) => boolean;
	/** What a project media file is, for the pictures that fill in a template (see templateMediaType). */
	mediaType?: (mediaId: string) => string | undefined;
	/** How high the ground under a model with these settings is, in its units, where the model is loaded. */
	groundUnder?: DraftContext["groundUnder"];
	canvas: { width: number; height: number }; fps: FrameRate; ripple: boolean; atomic?: boolean; results?: any[];
	/** Element state at the draft's `basedOn` snapshot: set/replace/delete on fields changed since then are stale. */
	base?: ReadonlyMap<string, ElementRecord>;
	/** Spoken words of a project media file, if known. */
	wordsOf?: (mediaId: string) => SourceWord[] | undefined;
	/** What the script says a take without words says (the editor reads them first, for `replace-voice` and `captions`). */
	scriptWordsOf?: DraftContext["scriptWordsOf"];
	onConflict?: ConflictPolicy;
	/** Spans of a project media file that must not be shown (asset facts): an op that makes a clip play one fails, unless `force`. */
	bannedOf?: (mediaId: string) => { name: string; banned: BannedSpan[] } | undefined;
}): { scenes: TScene[]; results: any[]; touched: Touched[]; applied: boolean; words: Map<string, SourceWord[] | null> } {
	let list = scenes;
	// Media this draft brings in are not in the project yet: their size comes with the clip that uses them.
	const newSizes = new Map<string, { width: number; height: number }>();
	/** An element with the time of its `when`, and what the draft sent: its file was loaded for that very object. */
	const timed = new Map<AgentElement, AgentElement>();
	const mediaFor = (e: AgentElement) => {
		const loaded = mediaOf(timed.get(e) ?? e);
		if (loaded?.width && loaded.height) newSizes.set(loaded.id, { width: loaded.width, height: loaded.height });
		return loaded;
	};
	const sizeOf = (mediaId: string) => projectSizeOf?.(mediaId) ?? newSizes.get(mediaId);
	// Words set by `words` ops of this draft (the bridge stores them once it commits); null: removed by an
	// `audio-track` op, since they were heard on another track.
	const draftWords = new Map<string, SourceWord[] | null>();
	const wordsFor = (mediaId: unknown) => {
		if (typeof mediaId !== "string") return undefined;
		return draftWords.has(mediaId) ? draftWords.get(mediaId) ?? undefined : wordsOf?.(mediaId);
	};
	const elementIn = (sceneId: string, elementId: string) =>
		orderedTracks(sceneOf(sceneId).tracks).flatMap((track): TimelineElement[] => track.elements).find((e) => e.id === elementId);
	/**
	 * The banned spans that clips this op touched play now but did not play before it (a clip already
	 * playing one is not refused for an unrelated change), as an error message, or null.
	 */
	const bannedPlacement = (before: TScene[], refs: Touched[]): string | null => {
		if (!bannedOf) return null;
		const span = (element: TimelineElement) => {
			return { start: element.trimStart / TICKS_PER_SECOND, end: clipSourceEnd(element) / TICKS_PER_SECOND };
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
			if (e.when !== undefined) throw new Error("when works on a top-level add or template, not inside a compound or a replace: give start");
			if (e.cut !== undefined || e.startAtWord !== undefined || e.endAfterWord !== undefined) throw new Error("cut, startAtWord and endAfterWord work on a top-level add or set, not inside a compound or a replace");
			const content = e.compound;
			if (content) refuseNestedCut([...(content.main ?? []), ...(content.overlay ?? []).flatMap((t) => t.elements ?? []), ...(content.audio ?? []), ...(content.elements ?? [])]);
		}
	};
	// The timeline before this draft: stale checks compare the snapshot with it, never with the draft's own edits.
	const now = base ? fieldsMapOf(scenes) : undefined;
	const results: any[] = [...initial];
	const touched: Touched[] = [];
	const pieces: Piece[] = [];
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
		keepUntouchedElements(scene.tracks, tracks);
		let next = ripple && !noRipple ? rippleEveryTrack({ before: scene.tracks, after: tracks }) : tracks;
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
				startReleased: operation.keep ? (id) => !!released.get(id)?.has("start") || operation.releases.some((release) => release.id === id && release.fields.has("start")) : undefined });
		}
		// Transition parts and captions follow the clips they belong to (deleted, trimmed or moved with them).
		next = followClipLinks({ before: scene.tracks, after: next, space: scene.space === "3d" });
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
		checkAllAddedFields([element]);
		checkDraftStart(element);
		checkAgentDuration(element);
		let sceneId = rootSceneId;
		if (track.compound !== undefined) {
			const target = resolveCompoundTarget(list, rootSceneId, track.compound);
			if ("error" in target) throw new Error(target.error);
			sceneId = target.sceneId;
		}
		// Refused before the clip is built; placeAgentElement also refuses a locked track reached by alias or replace.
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
			words = needWords(draftWords.has(loaded.id) ? draftWords.get(loaded.id) ?? undefined : loaded.words ?? wordsOf?.(loaded.id));
		}
		// A caption of a voice clip on the same timeline follows that clip (timeline/caption-link.ts).
		let voiceId: string | undefined;
		if (element.captionOf !== undefined) {
			if (typeof element.captionOf !== "string" || !element.captionOf) throw new Error(`captionOf names a voice clip by its agent_id or id (${addTag})`);
			const clips = orderedTracks(sceneOf(sceneId).tracks).flatMap((t): TimelineElement[] => t.elements);
			const voice = clips.find((clip) => clip.agentId === element.captionOf) ?? clips.find((clip) => clip.id === element.captionOf);
			if (!voice || (voice.type !== "audio" && voice.type !== "video")) throw new Error(`captionOf: no audio or video clip ${element.captionOf} on this timeline (${addTag})`);
			voiceId = voice.id;
		}
		const ctx: BuildContext = { canvas, fps, keyframes: [], mediaFor, existing: list, created: [], attachments: [], rules: [], motions: [], warnings: [] };
		// Placed as usual first (defaults, track, place), then its cuts move out of words.
		const placed = editTracks(sceneId, (tracks) => placeAgentElement({
			tracks, sceneId, e: element, ref: track, ctx,
			prepare: words ? undefined : (asked, target) => {
				const candidate = touching(asked, target.elements, fps);
				if (!canPlaceTimeSpansOnTrack({ track: target, timeSpans: [candidate] })) {
					throw new Error(`the added clip would overlap ${overlapped(candidate, target.elements)} on ${target.name}`);
				}
				if (voiceId === undefined) return candidate;
				if (candidate.type !== "text") throw new Error(`captionOf is for captions and text (${addTag})`);
				return { ...candidate, captionOf: voiceId };
			},
		}));
		if (words) placed.element = snapPlaced(sceneId, placed.element.id, words, atWords ? { startWord: element.startAtWord, endWord: element.endAfterWord, result } : undefined);
		placedElement(sceneId, track.name, placed, ctx, result);
		if (element.effect === ZOOM_EFFECT) warn(result, leftByZooms(sceneOf(sceneId).tracks, placed.element.id));
		warn(result, scaleKeysWarning({ params: placed.element.params ?? {}, keyframes: element.keyframes, label: element.agent_id ?? element.name }));
		warn(result, lateKeysWarning({ keyframes: element.keyframes, start: seconds(placed.element.startTime), duration: seconds(placed.element.duration), label: element.agent_id ?? element.name }));
		// Said once: a draft of many plain texts has one look to choose.
		const plain = saidPlain ? [] : plainTextWarning({ element: placed.element, params: element.params, label: element.agent_id ?? element.name });
		if (plain.length) saidPlain = true;
		warn(result, plain);
	};
	let saidPlain = false;
	/** Told with the op's result; nothing is added when all is right. */
	const warn = (result: any, warnings: readonly string[]) => {
		if (warnings.length) result.warnings = [...(result.warnings ?? []), ...warnings];
	};
	/**
	 * Keyframes, nested scenes, what it is attached to, selection, and result addresses of an element just placed. A key the
	 * element cannot take fails the op, as it does for `set`.
	 */
	const placedElement = (sceneId: string, trackName: string, placed: { element: any }, ctx: BuildContext, result: any) => {
		list = applyAgentKeyframes({ scenes: [...list, ...ctx.created], keyframes: ctx.keyframes, defaultSceneId: sceneId, strict: true });
		list = applyPendingRules({ scenes: list, rules: ctx.rules, defaultSceneId: sceneId });
		list = applyPendingMotions({ scenes: list, motions: ctx.motions, defaultSceneId: sceneId, rootSceneId, wordsFor });
		// What followed a clip that this one replaces follows this one, with its keyframes and its place.
		attach(ctx.attachments, result);
		touched.push({ sceneId, elementId: placed.element.id });
		result.track = trackName;
		warn(result, ctx.warnings ?? []);
		address(result, "element", sceneId, placed.element.id);
		if (isCompoundElement(placed.element)) {
			result.sceneId = placed.element.sceneId;
			const nested = ctx.created.flatMap((scene) => orderedTracks(scene.tracks).flatMap((t) => t.elements.map((e) => ({ sceneId: scene.id, elementId: e.id }))));
			addresses(result, "elements", nested);
		}
	};

	/** Places and attaches clips; where they landed is told with the op's result. */
	const attach = (links: readonly PendingAttachment[], result: any) => {
		const placed: Record<string, unknown>[] = [];
		list = scenesUpToDate(attachAgentClips(list, links, { canvas, sizeOf, isModel, textContext }, ({ elementId, placed: { zoomIn, ...landed }, warnings }) => {
			// The zoom op it answers goes on the timeline itself, so not for a clip in a compound.
			const at = zoomIn && links.some((link) => link.elementId === elementId && link.sceneId === rootSceneId) ? { ...landed, zoomIn } : landed;
			placed.push(links.length > 1 ? { clip: links.find((link) => link.elementId === elementId)?.label, ...at } : at);
			warn(result, warnings);
			const scene = list.find(({ tracks }) => elementsById(tracks).has(elementId));
			if (scene) touched.push({ sceneId: scene.id, elementId });
		}));
		if (placed.length) result.placed = links.length > 1 ? placed : placed[0];
	};
	const is3d = (sceneId: string) => sceneOf(sceneId).space === "3d";
	let activeKeep = false;
	const released = new Map<string, Set<string>>();
	let operation: { keep: boolean; hit?: ElementHit; fixedStartId?: string; releases: { id: string; fields: ReadonlySet<string> }[] };
	// What the op handlers in draft-ops read and change.
	const ctx: DraftContext = {
		rootSceneId, canvas, fps, ripple, base, now, mediaFor, sizeOf, isModel, mediaType, groundUnder, followOf, pointOf, shotsOf, coverOf, captionsOf, typing, lineUpOf, templateOf, hasSound, touched, pieces, finish, draftWords,
		before: scenes,
		get list() { return list; },
		set list(next) { list = next; },
		get keep() { return operation.keep; },
		changedByPerson: (hit) => humanFieldsSince(base, now, hit.sceneId, hit.element).filter((field) => !released.get(hit.element.id)?.has(field)),
		release: (id, fields) => operation.releases.push({ id, fields: new Set(fields) }),
		sceneOf, replace, editTracks, find, address, addresses, bookmarksOfRoot, setRootBookmarks, findNote, add, wordsFor, scriptWordsOf,
		run: (op, result) => run(op, result),
	};
	const run = (op: DraftOp, result: any) => {
		checkOpFields(op);
		const all = wholeTrack(op);
		if (all) return wholeTrackOp(ctx, all, result);
		const keep = operation.keep;
		activeKeep = false;
		// The fields of a template belong to the clips inside it: they go to whatever fills them in.
		const takenFields = keep && op.op === "set" && Array.isArray(op.take) ? op.take.filter((field) => typeof field === "string" && field.startsWith("fields.")) : [];
		const take = keep ? takeHumanFields(takenFields.length ? op.take?.filter((field) => !takenFields.includes(field)) : op.take) : new Set<string>();
		const kept = new Set<string>();
		const reportKept = () => { if (kept.size) result.kept = [...kept].sort(); };
		const staleFor = (hit: ElementHit) => keep && hit.element.agentId
			? ctx.changedByPerson(hit)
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
				operation.releases.push({ id: hit.element.id, fields: take });
				if (protection(hit, staleFields).has("start")) operation.fixedStartId = outcome.element.id;
			}
			return kept.size && outcome.element !== hit.element
				? withHumanFields(outcome.element, [...(outcome.element.humanFields ?? []), ...kept])
				: outcome.element;
		};
		switch (op.op) {
			case "add":
				result.agentId = op.element?.agent_id;
				if (op.element?.when !== undefined) {
					const element = atSaid(ctx, op.element, op.track, result);
					timed.set(element, op.element);
					add(op.track, element, result);
				} else add(op.track, op.element, result);
				return;
			case "compound": {
				const { op: _op, onConflict: _onConflict, take: _take, force: _force, track, space, main, overlay, audio, elements, ...clip } = op;
				checkAgentDuration(clip);
				result.agentId = clip.agent_id;
				add(track ?? { name: "Compound clips" }, { ...clip, duration: clip.duration as number, compound: { space, main, overlay, audio, elements } }, result);
				finish.push(() => { result.compound = result.element; });
				return;
			}
			case "set": {
				const cutWords = checkCut(op.cut);
				const hit = find(op.match);
				checkSetFields(op, hit.element);
				checkSetMedia({ params: op.params, element: hit.element, takesPicture: hit.element.type === "graphic" && takesPicture(hit.element.definitionId), typeOf: mediaType });
				const keepSet = keep && !!hit.element.agentId;
				activeKeep = keepSet;
				if (keepSet) operation.hit = hit;
				let setWords: SourceWord[] | undefined;
				const atWords = op.startAtWord !== undefined || op.endAfterWord !== undefined;
				if (atWords && (op.trimStart !== undefined || op.duration !== undefined || cutWords)) throw new Error(`startAtWord/endAfterWord replace trimStart, duration and cut (${hit.element.agentId ?? hit.element.name})`);
				const target = { agent_id: hit.element.agentId, name: hit.element.name };
				const speedEdit = op.speed !== undefined || op.maintainPitch !== undefined || op.muteRamp !== undefined;
				const asked = speedEdit ? agentRetime({ ...target, speed: op.speed, maintainPitch: op.maintainPitch, muteRamp: op.muteRamp }, hit.element.type) : undefined;
				const mediaSize = (hit.element as { mediaId?: unknown }).mediaId;
				const masks = op.masks === undefined ? undefined
					: buildAgentMasks({ ...target, masks: op.masks }, hit.element, maskedSize(hit.element, canvas, typeof mediaSize === "string" ? sizeOf?.(mediaSize) : undefined));
				if (op.name !== undefined && (typeof op.name !== "string" || !op.name.trim())) throw new Error(`set: name must be text that is not empty (${hit.element.agentId ?? hit.element.name})`);
				const space = op.space === undefined ? undefined : { is: agentSpace(op.space, hit.element.agentId ?? hit.element.name) };
				const link = { attachTo: op.attachTo, place: op.place, label: hit.element.agentId ?? hit.element.name };
				parseLink(link);
				if (space && !isCompoundElement(hit.element)) throw new Error(`set: space is for compound clips (${hit.element.agentId ?? hit.element.name})`);
				if (op.sourceAudio !== undefined) {
					const label = hit.element.agentId ?? hit.element.name;
					if (typeof op.sourceAudio !== "boolean") throw new Error(`set: sourceAudio is true or false (${label})`);
					if (hit.element.type !== "video") throw new Error(`set: sourceAudio is for video clips${hit.element.type === "audio" ? "; an audio clip has params.volume" : ""} (${label})`);
				}
				const angle = op.angle === undefined ? undefined : askedAngle(ctx, hit.element, op.angle, { duration: op.duration === undefined ? hit.element.duration : secs(op.duration), trimStart: op.trimStart === undefined ? hit.element.trimStart : secs(op.trimStart) });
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
				const fields = touchedFields(op, is3d(hit.sceneId));
				const checked = keep && hit.element.agentId
					? fields.filter((field) => field === "masks" || field === "effects" || field === "name" || field === "attachTo" || field === "unmanaged" || (field.startsWith("params.") && (hit.element.type === "effect" || !isHumanFieldPath(field))))
					: fields;
				if (checked.length || !keep || !hit.element.agentId) assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: checked, scenes: list });
				if (space && isCompoundElement(hit.element)) {
					const { space: _before, ...nested } = sceneOf(hit.element.sceneId);
					replace({ ...nested, ...(space.is && { space: space.is }), updatedAt: new Date() });
				}
				refuseFieldsAsParams(ctx, hit.element, op.params);
				if (op.template !== undefined) renewTemplate(ctx, hit, op.template, result);
				if (op.fields !== undefined) fillTemplateFields(ctx, hit, op.fields, { take: new Set(takenFields), kept }, result);
				// A whole template gets longer or shorter in its middle; a trim, and one that was cut, works as on any clip.
				const stretched = op.duration !== undefined && !op.trimStart ? stretchedContent(list, hit.element) : null;
				let stretchedTo: MediaTime | undefined;
				editTracks(hit.sceneId, (tracks) => {
					const track = orderedTracks(tracks).find((t) => t.id === hit.track.id) as any;
					const el = track.elements[hit.index];
					// A new speed keeps the source span, so the clip gets shorter or longer (as in the editor);
					// a speed the person set stays theirs under keep.
					let from = el;
					if (speedEdit && isRetimableElement(el)) {
						const retime = isRetimed(asked) || op.maintainPitch === true ? asked : undefined;
						if (protectedFields.has("retime")) {
							if (!equalHumanValue(retime ?? null, el.retime ?? null)) kept.add("retime");
						} else {
							from = applyElementUpdate({ element: el, patch: { retime }, context: { tracks, trackId: track.id } });
							if (!retime) delete (from as { retime?: unknown }).retime;
						}
					}
					const patch: any = {};
					const timing = keepTiming({ start: op.start, duration: op.duration, trimStart: op.trimStart }, el, protectedFields, kept);
					reportKept();
					const startTime = timing.start === undefined ? el.startTime : secs(timing.start);
					if (timing.start !== undefined) patch.startTime = framedStart(startTime, fps);
					if (timing.duration !== undefined) patch.duration = framedLength({ start: patch.startTime ?? startTime, startTime, duration: secs(timing.duration) }, fps);
					if (timing.trimStart !== undefined) patch.trimStart = secs(timing.trimStart);
					if (!keepSet && from.sourceDuration !== undefined && (patch.duration !== undefined || patch.trimStart !== undefined)) {
						// A clip at another speed shows more or less of its source than its duration.
						const retime = "retime" in from ? from.retime : undefined;
						const trimStart = patch.trimStart ?? from.trimStart;
						const span = getSourceSpanAtClipTime({ clipTime: patch.duration ?? from.duration, trimStart, retime });
						let remaining = from.sourceDuration - trimStart - span;
						// A clip cannot play past the end of its file (the editor's handles stop there too).
						// Rounding from splits and speed (up to 1 ms, as preview and export allow) still fits.
						if ((el.type === "video" || el.type === "audio") && remaining < -SOURCE_DRIFT) {
							const fits = getTimelineDurationForSourceSpan({ sourceSpan: from.sourceDuration - trimStart, trimStart, retime });
							const asked = patch.duration ?? from.duration;
							// Less than a frame too long (a file of 1.097 s asked for as 1.1 s): it plays to its end.
							if (fits > 0 && asked - fits < (TICKS_PER_SECOND * fps.denominator) / fps.numerator) {
								patch.duration = mediaTime({ ticks: Math.floor(fits) });
								remaining = 0;
							} else throw new Error(`set: ${round3(seconds(patch.duration ?? from.duration))} s from trimStart ${round3(seconds(trimStart))} s plays ${round3(seconds(-remaining))} s past the end of the media; at most ${Math.floor(seconds(fits) * 1000) / 1000} s fits (${hit.element.agentId ?? hit.element.name})`);
						}
						patch.trimEnd = Math.max(0, Math.round(remaining));
					}
					if (stretched && patch.duration !== undefined && patch.duration !== el.duration) {
						stretchedTo = patch.duration as MediaTime;
						Object.assign(patch, wholeTemplatePatch(stretchedTo));
					}
					// Animation presets written as raw params are checked like an animate op.
					try {
						checkPresetParams(el, op.params as ParamValues | undefined);
					} catch (error) {
						throw new Error(`${message(error)} (${el.agentId ?? el.name})`);
					}
					checkNoEffectParams(op.params, el.agentId ?? el.name);
					const label = el.agentId ?? el.name;
					const { tracks: around } = sceneOf(hit.sceneId);
					// A property that stops following takes values and keyframes of its own in the same op.
					const free = op.rules === undefined ? from : letGoByRules(from, op.rules, label);
					for (const key of Object.keys(op.params ?? {})) refuseOnFollower({ element: free, paths: [key, buildGraphicParamPath({ paramKey: key })], given: "params", name: key, call: calledIn(around), label });
					warn(result, paramWarnings(el, op.params as ParamValues | undefined, label));
					// Beside a place that sets the size, a scale in params only says whether the clip is mirrored.
					const sizing = op.place ? placePaths(op.place, is3d(hit.sceneId)) : [];
					const { clip: own, params: given } = op.params && sizing.includes("transform.scaleX") && !sizing.some((path) => protectedFields.has(`params.${path}`) || protectedFields.has(`keyframes.${path}`))
						? mirroredBy(free, op.params) : { clip: free, params: op.params };
					if (given) patch.params = { ...own.params, ...(el.type === "effect" ? layerSettings(el.effectType, given as typeof op.params & object, el.agentId ?? el.name) : given) };
					// The movement of a hand-held camera goes with its curve; one the person set stays whole.
					if (given && !protectedFields.has("params.held.like")) for (const key of goWithHeld(given as Record<string, unknown>)) delete patch.params[key];
					if (op.name !== undefined) patch.name = op.name.trim();
					if (angle !== undefined) patch.angle = angle;
					if (op.sourceAudio !== undefined) {
						patch.isSourceAudioEnabled = op.sourceAudio;
						const apart = op.sourceAudio && orderedTracks(around).flatMap((each): TimelineElement[] => each.elements).find((audio) => isSeparatedAudioOf({ audio, video: el }));
						if (apart) warn(result, [`${label}: its sound is also a clip of its own (${apart.agentId ? `agentId: "${apart.agentId}"` : `id: "${apart.id}"`}), so both play now: delete that one, or leave sourceAudio off`]);
					}
					if (op.caption && el.type !== "text") throw new Error(`caption can only update a text element (${el.agentId ?? el.name})`);
					let next = { ...own, ...patch };
					if (masks?.length) next.masks = masks;
					else if (masks) delete next.masks;
					// A mask that goes takes its keyframes with it, as in the editor.
					if (masks && next.animations) next.animations = keysOfMasks(next.animations, masks);
					if (op.effects !== undefined || op.effectsMode !== undefined) {
						next = applyAgentEffects(next, op.effects, { mode: op.effectsMode, label: hit.element.agentId ?? hit.element.name });
					}
					// A longer clip at its new speed must not run into the next clip on its track.
					if (from !== el && !keepSet) {
						const end = next.startTime + next.duration;
						const blocked = track.elements.find((other: TimelineElement, j: number) => j !== hit.index &&
							other.startTime >= el.startTime + el.duration && other.startTime < end);
						if (blocked) throw new Error(`at ${asked?.points ? "this speed ramp" : `speed ${asked?.rate ?? 1}`} ${el.agentId ?? el.name} would overlap ${blocked.name || blocked.id}; make room first`);
					}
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
						warn(result, lateKeysWarning({ keyframes: op.keyframes, start: seconds(next.startTime), duration: seconds(next.duration), label }));
						// A size that was keyed before is not the one in params.
						if (!next.animations?.["transform.scaleX"] && !next.animations?.["transform.scaleY"]) {
							warn(result, scaleKeysWarning({ params: next.params, keyframes: op.keyframes, label: el.agentId ?? el.name }));
						}
						if (mode !== "merge" && mode !== "replace" && mode !== "window") throw new Error(`set: unknown keyframesMode ${mode} (${hit.element.agentId ?? hit.element.name})`);
						if (mode === "replace") {
							const { animations: _dropped, ...rest } = next;
							next = rest;
						}
						if (mode === "window") next = clearKeyWindows(next, op.keyframes.flatMap((k) => keyframeTargets(next, k).map(({ propertyPath }) => ({ propertyPath, time: k.time }))));
						// Every key is checked against its animation target (strict) before the op counts:
						// one invalid key fails the op, so a `replace` never ends with keys dropped.
						for (const k of op.keyframes) {
							for (const target of keyframeTargets(next, k)) {
								refuseOnFollower({ element: next, paths: [target.propertyPath], given: "keyframes", name: k.path, call: calledIn(around), label });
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
					if (op.rules !== undefined) {
						refuseKeyedFollow(next, op, label);
						next = applyAgentRules(next, op.rules, label, { tracks: around, scenes: list });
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
							source = stretchedTo ?? compoundSourceDuration(merged);
							if (source === undefined) throw new Error(`cannot check the compound's source range because its content is missing (${hit.element.agentId ?? hit.element.name})`);
						} else if (trimChanged && (el.type === "video" || el.type === "audio")) {
							source = el.sourceDuration ?? secs(sourceEnd(el));
						}
						merged = validateKeptFit({ before: el, element: merged, track, originalTrack: hit.track, source });
					}
					if (keep && equalHumanValue(el, merged)) return false;
					track.elements[hit.index] = merged;
				});
				if (stretched && stretchedTo !== undefined) replace(stretchTemplate(stretched, stretchedTo));
				if (op.place) {
					// Where the person put it, or how large, it stays under keep: a place of half of it would be neither.
					const theirs = placePaths(op.place, is3d(hit.sceneId)).flatMap((path) => [`params.${path}`, `keyframes.${path}`]).filter((field) => protectedFields.has(field));
					if (theirs.length) {
						for (const field of theirs) kept.add(field);
						reportKept();
						link.place = undefined;
					} else {
						const given = placePaths(op.place, is3d(hit.sceneId))
							// Below 0 a scale mirrors it, and that stays; above 0 it turns a mirrored one back.
							.filter((path) => op.params && Object.hasOwn(op.params, path) && !(path.startsWith("transform.scale") && (Number(op.params[path]) < 0 || Number(hit.element.params[path]) < 0)));
						if (given.length) warn(result, [`${link.label}: place sets ${given.join(", ")}, so those in params do nothing`]);
					}
				}
				if (link.attachTo !== undefined || link.place !== undefined) {
					const { element: before } = find({ id: hit.element.id, sceneId: hit.sceneId });
					attach([{ sceneId: hit.sceneId, elementId: hit.element.id, ...link }], result);
					// A place given to it is the agent's again.
					if (link.place && before.humanFields?.length) editTracks(hit.sceneId, (tracks) => {
						const track = orderedTracks(tracks).find((t) => t.id === hit.track.id) as { elements: TimelineElement[] };
						const index = track.elements.findIndex(({ id }) => id === before.id);
						track.elements[index] = mergeHumanFields({ before, candidate: track.elements[index], keep: false, take: new Set() }).element;
					}, { noRipple: true });
				}
				touched.push({ sceneId: hit.sceneId, elementId: hit.element.id });
				address(result, "element", hit.sceneId, hit.element.id);
				return;
			}
			case "animate": {
				const hit = find(op.match);
				const unknown = Object.keys(op).filter((key) => !ANIMATE_FIELDS.has(key));
				if (unknown.length) throw new Error(`animate: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; it takes match, in and out, each a name or {"type":"fade","duration":0.4} (${hit.element.agentId ?? hit.element.name})`);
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
			case "split-layout":
				return splitLayoutOp(ctx, op, result);
			case "face-follow":
				return faceFollowOp(ctx, op, result);
			case "follow-point":
				return followPointOp(ctx, op, result);
			case "split-shots":
				return splitShotsOp(ctx, op, result);
			case "line-up":
				return lineUpOp(ctx, op, result);
			case "multicam":
				return multicamOp(ctx, op, result);
			case "template":
				return templateOp(ctx, op, result);
			case "rules":
				return rulesOp(ctx, op, result);
			case "angles":
				return anglesOp(ctx, op, result);
			case "roll":
			case "slip":
			case "slide":
				return fineTrimOp(ctx, op, result);
			case "transition":
				return transitionOp(ctx, op, result);
			case "cut":
				return cutOp(ctx, op, result);
			case "freeze":
				return freezeOp(ctx, op, result);
			case "evidence":
				return evidenceOp(ctx, op, result);
			case "words":
				return wordsOp(ctx, op, result);
			case "audio-track":
				return audioTrackOp(ctx, op, result);
			case "track-sound":
				return trackSoundOp(ctx, op, result);
			case "typing-sound":
				return typingSoundOp(ctx, op, result);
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
				checkAllAddedFields([{ ...given, name: given.name ?? old.agentId ?? old.name } as AgentElement]);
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
				// Another track asked for: another id, name or type (a video track named like the protected audio track).
				if (keptTrack && op.track && (op.track.id ? op.track.id !== hit.track.id
					: op.track.name !== hit.track.name || (op.track.type !== undefined && op.track.type !== hit.track.type))) kept.add("track");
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
				const ctx: BuildContext = { canvas, fps, keyframes: [], mediaFor: (e) => mediaFor(e === element ? given as AgentElement : e), existing: list, created: [], attachments: [], rules: [], motions: [], warnings: [] };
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
						const keyed = ownKeys.reduce((clip, key) => upsertAgentKeyframe(clip, key, { strict: true }), candidate);
						const ownRules = ctx.rules.filter(({ elementId }) => elementId === candidate.id);
						ctx.rules = ctx.rules.filter(({ elementId }) => elementId !== candidate.id);
						const animated = ownRules.reduce((clip, { rules, label }) => applyAgentRules(clip, rules, label, { tracks: sceneOf(hit.sceneId).tracks, scenes: list }), keyed);
						const ownMotions = ctx.motions.filter(({ elementId }) => elementId === candidate.id);
						ctx.motions = ctx.motions.filter(({ elementId }) => elementId !== candidate.id);
						const moved = ownMotions.reduce((clip, pending) => moveClip(clip, pending, hit.sceneId, { scenes: list, rootSceneId, wordsFor }), animated);
						const next = merge(hit, moved, stale);
						if (next === old) throw new Error("the merged clip type cannot preserve the protected fields");
						const fitted = validateKeptFit({ before: old, element: next, track, originalTrack: hit.track, source: next.sourceDuration });
						return track.id === hit.track.id ? fitted : withHumanFields(fitted, (fitted.humanFields ?? []).filter((field) => field !== "track"));
					} : undefined });
				});
				result.replaced = { sceneId: hit.sceneId, id: old.id };
				// What the old one was attached to, the new one is, unless it says otherwise.
				const { attachedTo } = old;
				if (attachedTo && given.attachTo === undefined) editTracks(hit.sceneId, (tracks) => {
					const { elements } = orderedTracks(tracks).find((track) => track.id === placed.trackId) as { elements: TimelineElement[] };
					const index = elements.findIndex(({ id }) => id === placed.element.id);
					// Not the point it followed: that was the way of the old one's keyframes.
					const { offset: _, size: __, turn: ___, ...link } = attachedTo;
					if (hasPlace(elements[index])) elements[index] = { ...elements[index], attachedTo: link };
				}, { noRipple: true });
				// Where the person put the old one, the new one stays.
				if (given.place && placePaths(given.place, is3d(hit.sceneId)).some((path) => protectedFields.has(`params.${path}`) || protectedFields.has(`keyframes.${path}`))) {
					// Its own place only: the clips in a compound keep theirs.
					ctx.attachments = ctx.attachments.flatMap((link) => (link.elementId !== placed.element.id ? link : link.attachTo === undefined ? [] : { ...link, place: undefined }));
				}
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
			case "motion":
				return motionOp(ctx, op, result);
			case "replace-voice":
				return replaceVoiceOp(ctx, op, result);
			case "words-per-caption":
				return wordsPerCaptionOp(ctx, op, result);
			case "captions":
				return captionsOp(ctx, op, result);
			case "replace-media":
				return replaceMediaOp(ctx, op, result);
			case "delete":
				return deleteOp(ctx, op, result);
			case "group":
				return groupOp(ctx, op, result);
			case "ungroup":
				return ungroupOp(ctx, op, result);
			case "note":
				return noteOp(ctx, op, result);
			case "reply-note":
				return replyNoteOp(ctx, op, result);
			case "resolve-note":
				return resolveNoteOp(ctx, op, result);
			case "delete-note":
				return deleteNoteOp(ctx, op, result);
			case "mix":
				return mixOp(ctx, op, result);
			case "cover":
				return coverOp(ctx, op, result);
			case "restore-version":
				// An editor puts the whole project back (agent/restore-version-draft); no other op can go with it.
				throw new Error("restore-version must be the only op of its draft");
			default:
				throw new Error(unknownOp((op as { op?: unknown })?.op));
		}
	};

	for (const [i, given] of ops.entries()) {
		if (results[i]) continue;
		const op = meantOp(given);
		const result: any = { op: op?.op };
		if (op && "match" in op && op.match !== undefined) result.match = op.match;
		const saved = { list, touched: touched.length, pieces: pieces.length, finish: finish.length, words: new Map(draftWords) };
		operation = { keep: (op?.onConflict ?? onConflict) === "keep", releases: [] };
		try {
			checkHeld(op as unknown as Record<string, unknown>);
			// A curve by the name a read shows it by, also of a clip this draft took away before.
			run(withCurves(op, curveNamed(() => [...scenes, ...list])), result);
			// What a note staged for review holds stays as it is until the person answers it (#1243).
			const held = list !== saved.list && reviewConflict(saved.list, list);
			if (held) throw new Error(held);
			if (op?.force !== true) {
				const banned = bannedPlacement(saved.list, touched.slice(saved.touched));
				if (banned) throw new Error(banned);
			}
			// Pictures added into an audio compound move it to a video track: not one the user moved to another
			// track (or whose track they changed) since basedOn, which would lose that choice.
			if (list !== saved.list && base) {
				for (const hit of relocatedCompounds(saved.list, list)) {
					assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: ["track"], scenes: list });
				}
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
			const lineage = new Map(pieces.slice(saved.pieces).map(({ sceneId, elementId, from }) => [`${sceneId}|${elementId}`, from]));
			const cutRefs = [...touched.slice(saved.touched), ...pieces.slice(saved.pieces)]
				.filter(({ sceneId, elementId }, index, all) => all.findIndex((ref) => ref.sceneId === sceneId && ref.elementId === elementId) === index);
			const warnings = cutRefs.flatMap(({ sceneId, elementId }) => {
				const element = elementIn(sceneId, elementId) as (TimelineElement & { mediaId?: unknown }) | undefined;
				if (!element || (element.type !== "video" && element.type !== "audio")) return [];
				const fromAsset = op?.op === "add" || op?.op === "replace" ? mediaFor(op.element as AgentElement)?.words : undefined;
				const words = typeof element.mediaId === "string" && draftWords.has(element.mediaId) ? wordsFor(element.mediaId) : fromAsset ?? wordsFor(element.mediaId);
				if (!words) return [];
				const span = playedSpan(element);
				return cutWarnings(element, words).map((warning) => ({ elementId, ...warning, sceneId, mediaId: element.mediaId, exact: warning.edge === "start" ? span.from : span.to }));
			});
			// Only the cuts this op made or moved (#1161). An edge its clip already cut inside a word before the op
			// is not this op's: the untouched start of a clip a cut only trimmed at its end, a clip it only moved
			// (also into or out of a compound clip), the far end of a piece a cut or freeze split off. That is the
			// same clip as it was, or for a new piece's end the clip it was split off (its start is where it was
			// split); its edge at the same source moment, inside a word of the words as they were. A clip of
			// unknown origin reports its cuts.
			const fresh = !warnings.length ? [] : (() => {
				type Clip = TimelineElement & { mediaId?: unknown };
				const elementsOf = (scene: TScene) => orderedTracks(scene.tracks).flatMap((track): TimelineElement[] => track.elements);
				const before = (sceneId: string, elementId: string) => {
					const scene = saved.list.find(({ id }) => id === sceneId);
					return (scene ? elementsOf(scene).find((e) => e.id === elementId) : undefined) as Clip | undefined;
				};
				// Moved to another scene (ungrouped): found by its ID in the scenes it left.
				const movedFrom = (elementId: string) => {
					const found = saved.list.filter((scene) => {
						const now = list.find(({ id }) => id === scene.id);
						return !now || !elementsOf(now).some((e) => e.id === elementId);
					}).flatMap(elementsOf).filter((e) => e.id === elementId);
					return found.length === 1 ? found[0] as Clip : undefined;
				};
				const wordsWere = new Map<string, SourceWord[] | undefined>();
				const cutBefore = (clip: Clip, mediaId: string, edge: "start" | "end", at: number, tolerance: number) => {
					if ((clip.type !== "video" && clip.type !== "audio") || clip.mediaId !== mediaId) return false;
					const span = playedSpan(clip);
					const was = edge === "start" ? span.from : span.to;
					if (Math.abs(was - at) > tolerance) return false;
					if (!wordsWere.has(mediaId)) wordsWere.set(mediaId, saved.words.get(mediaId) ?? wordsOf?.(mediaId));
					const words = wordsWere.get(mediaId);
					return !!words && wordInside(words, was) !== null;
				};
				return warnings.filter(({ sceneId, elementId, mediaId, edge, exact }) => {
					if (typeof mediaId !== "string") return true;
					const own = before(sceneId, elementId) ?? movedFrom(elementId);
					if (own) return !cutBefore(own, mediaId, edge, exact, edge === "start" ? 1e-9 : END_ROUNDING);
					const from = edge === "end" ? lineage.get(`${sceneId}|${elementId}`) : undefined;
					const origin = from === undefined ? undefined : before(sceneId, from);
					return !origin || !cutBefore(origin, mediaId, edge, exact, SPLIT_END);
				});
			})();
			if (models) warn(result, [...unknownParts({ before: saved.list, after: list, models }), ...unlitModels({ before: saved.list, after: list, models })]);
			if (fresh.length) result.cutWarnings = fresh.map(({ sceneId: _scene, mediaId: _media, exact: _exact, ...warning }) => warning);
			for (const { id, fields } of operation.releases) if (fields.size) released.set(id, new Set([...(released.get(id) ?? []), ...fields]));
		} catch (error) {
			// An op that fails changes nothing; the rest of the draft still applies.
			list = saved.list;
			touched.length = saved.touched;
			pieces.length = saved.pieces;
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
