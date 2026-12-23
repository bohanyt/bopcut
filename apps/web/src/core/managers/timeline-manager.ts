import { patchEditsHumanField, recordHumanElementEdit, recordHumanTrackEdit } from "@/timeline/human-fields";
import { type MainClips, withMainClips } from "@/timeline/main-insert";
import { lockedClipCount, lockedRefs } from "@/timeline/lock";
import { isSeparatedAudioOf, isSourceAudioSeparated } from "@/timeline/audio-separation";
import { ToggleTrackLockCommand } from "@/commands/timeline/track/toggle-track-lock";
import { RenameTrackCommand } from "@/commands/timeline/track/rename-track";
import type { FrameRate } from "opencut-wasm";
import type { EditorCore } from "@/core";
import { registerCanceller } from "@/editor/cancel-interaction";
import { reconcileCaptionEdit } from "@/text/caption";
import type { ElementBounds } from "@/preview/element-bounds";
import type { ParamValues } from "@/params";
import type {
	SceneTracks,
	TrackType,
	TimelineTrack,
	TimelineElement,
	RetimeConfig,
	ElementRef,
	TScene,
} from "@/timeline";
import { calculateTotalDuration } from "@/timeline";
import { TimelineDragSource } from "@/timeline/drag-source";
import { findTrackInSceneTracks } from "@/timeline/track-element-update";
import { canTrackHaveAudio } from "@/timeline/track-capabilities";
import { trackAudioFx } from "@/media/track-sound";
import { applyElementRetime, applyElementUpdates, type ElementUpdate } from "@/timeline/update-pipeline";
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";
import { rippleMain } from "@/timeline/track-gaps";
import { type AttachFailure, attachFailure, attachMoment, reattached } from "@/attach/links";
import { withNewController } from "@/attach/targets";
import { followClipLinks } from "@/timeline/caption-link";
import { followProperties } from "@/timeline/property-follow";
import { type FineTrim, type FineTrimRefusal, type FineTrimResult, startFineTrim } from "@/timeline/fine-trim";
import { scene3dOptions } from "@/commands/timeline/element/scene3d-options";
import { into3dScene, outOf3dScene } from "@/space3d/into-scene";
import { type LightPreset, presetLights } from "@/space3d/light-presets";
import { addSceneClip, type SceneClip, withLights } from "@/space3d/scene-clips";
import { getBrowserTranslator } from "@/i18n/browser";
import { AddMulticamContentCommand, ChangeMulticamCommand, CreateMulticamCommand } from "@/commands/timeline/element/multicam";
import type { BuiltMulticam } from "@/multicam/create";
import { AddTemplateContentCommand, ChangeTemplateCommand, SaveTemplateCommand } from "@/commands/timeline/element/template";
import type { BuiltTemplate } from "@/templates/build";
import type { ClipParams } from "@/templates/tracks";
import type { SceneTemplate } from "@/templates/types";
import { settleTemplates } from "@/templates/stretch";
import { freeLayerOnTop } from "@/templates/track";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { multicamFromMedia } from "@/multicam/from-media";
import { withAngle } from "@/multicam/edit";
import { type EndedAngle, switchAngles } from "@/multicam/switch";
import { generateUUID } from "@/utils/id";
import { lastFrameMediaTime, type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import {
	canElementBeHidden,
	canElementHaveAudio,
} from "@/timeline/element-utils";
import { isElementMuted } from "@/timeline/audio-state";
import type {
	AnimationPath,
	AnimationInterpolation,
	ScalarCurveKeyframePatch,
} from "@/animation/types";
import type { ParamValue } from "@/params";
import {
	getElementLocalTime,
	atRest,
	resolveAnimationPathValueAtTime,
} from "@/animation";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { BatchCommand, type Command } from "@/commands";
import {
	AddTrackCommand,
	RemoveTrackCommand,
	ToggleTrackMuteCommand,
	ToggleTrackVisibilityCommand,
	InsertElementCommand,
	DeleteElementsCommand,
	DuplicateElementsCommand,
	UpdateElementsCommand,
	SplitElementsCommand,
	MoveElementCommand,
	TracksSnapshotCommand,
	UpsertKeyframeCommand,
	RemoveKeyframeCommand,
	RetimeKeyframesCommand,
	UpdateScalarKeyframeCurveCommand,
	AddClipEffectCommand,
	DeleteFreeformPathMaskPointsCommand,
	InsertFreeformPathMaskPointCommand,
	RemoveClipEffectCommand,
	UpdateClipEffectParamsCommand,
	ToggleClipEffectCommand,
	ReorderClipEffectsCommand,
	RemoveMaskCommand,
	ToggleMaskInvertedCommand,
	UpsertEffectParamKeyframeCommand,
	RemoveEffectParamKeyframeCommand,
	ToggleSourceAudioSeparationCommand,
	Change3dSceneCommand,
	CreateCompoundCommand,
	PutIn3dSceneCommand,
	RenameCompoundCommand,
	UngroupCompoundCommand,
} from "@/commands/timeline";
import type { InsertElementParams } from "@/commands/timeline/element/insert-element";
import type {
	PlannedElementMove,
	PlannedTrackCreation,
} from "@/timeline/group-move";
import { toastLockedClips } from "@/timeline/locked-toast";

export interface PreviewGesture {
	finish(): void;
	cancel(): void;
}

const FINE_TRIM_STEPS = { roll: "history.roll", slip: "history.slip", slide: "history.slide" } as const;

/** What a speed change on several clips did: how many changed, and how many kept theirs because they would overlap the next clip or are locked. */
export type RetimeCounts = { changed: number; overlap: number; locked: number };

/** A change to the content of some templates. */
export type TemplateChange = { sceneIds: readonly string[]; change: (content: TScene) => TScene };

/** `scene` with the change made, when it is one of those; as it is when it can no longer take it (a field an agent animated meanwhile). */
function changedContent(scene: TScene, { sceneIds, change }: TemplateChange): TScene {
	if (!sceneIds.includes(scene.id)) return scene;
	try {
		return change(scene);
	} catch {
		return scene;
	}
}

export class TimelineManager {
	private listeners = new Set<() => void>();
	private previewOverlay = new Map<string, Partial<TimelineElement>>();
	private previewTracks: SceneTracks | null = null;
	/** Settings of tracks' sound effects being changed, by track id. */
	private previewTrackFx = new Map<string, ParamValues>();
	/** What a field of a template does to the content of these while it is typed in or dragged. */
	private previewContent: TemplateChange | null = null;
	private shownScenes: { from: TScene[]; tracks: SceneTracks | null; content: TemplateChange | null; scenes: TScene[] } | null = null;
	/** The clips a speed preview retimes: a commit of it records only their speed and length as the person's. */
	private retimePreviewTargets?: ReadonlySet<string>;
	private previewGesture: PreviewGesture | null = null;
	private durations = new WeakMap<SceneTracks, MediaTime>();
	public readonly dragSource = new TimelineDragSource();

	constructor(private editor: EditorCore) {}

	addTrack({ type, index }: { type: TrackType; index?: number }): string {
		const command = new AddTrackCommand({ type, index });
		this.editor.command.execute({ command });
		return command.getTrackId();
	}

	removeTrack({ trackId }: { trackId: string }): void {
		// Deleting a track would take its locked clips with it.
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		const track = tracks && [tracks.main, ...tracks.overlay, ...tracks.audio].find(({ id }) => id === trackId);
		const locked = track ? lockedClipCount(track) : 0;
		if (locked > 0) {
			toastLockedClips(locked);
			return;
		}
		const command = new RemoveTrackCommand(trackId);
		this.editor.command.execute({ command });
	}

	insertElement({ element, placement }: InsertElementParams): void {
		const command = new InsertElementCommand({ element, placement });
		this.editor.command.execute({ command });
	}

	updateElementTrim({
		elementId,
		trimStart,
		trimEnd,
		startTime,
		duration,
		pushHistory = true,
	}: {
		elementId: string;
		trimStart: MediaTime;
		trimEnd: MediaTime;
		startTime?: MediaTime;
		duration?: MediaTime;
		pushHistory?: boolean;
	}): void {
		const trackId = this.findTrackIdForElement({ elementId });
		if (!trackId) {
			return;
		}

		const nextUpdates: Partial<TimelineElement> = {
			trimStart,
			trimEnd,
		};
		if (startTime !== undefined) {
			nextUpdates.startTime = startTime;
		}
		if (duration !== undefined) {
			nextUpdates.duration = duration;
		}

		this.updateElements({
			updates: [
				{
					trackId,
					elementId,
					patch: nextUpdates,
				},
			],
			pushHistory,
		});
	}

	updateElementRetime({
		trackId,
		elementId,
		retime,
		pushHistory = true,
	}: {
		trackId: string;
		elementId: string;
		retime?: RetimeConfig;
		pushHistory?: boolean;
	}): "overlap" | "locked" | undefined {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!scene) return;
		const before = scene.tracks;
		const after = applyElementRetime({
			tracks: before,
			trackId,
			elementId,
			retime,
			rippleEnabled: pushHistory && this.editor.command.ripplesOn(trackId),
			boundaryIdPrefix: generateUUID(),
			fps: this.editor.project.getActiveOrNull()?.settings.fps,
		});
		if (after === null || after === "locked" || before === after) {
			this.discardPreview();
			return after === null ? "overlap" : after === "locked" ? "locked" : undefined;
		}
		const recorded = pushHistory && !this.editor.command.isAgent
			? recordHumanTrackEdit(before, after, elementId, (_, field) => field === "retime" || field === "duration") : after;
		// Clips that ripple moved, and the retimed clip itself, take their transition parts along.
		const followed = followClipLinks({ before, after: recorded, space: scene.space === "3d" });
		const command = new TracksSnapshotCommand({ before, after: followed, ripples: false });
		if (pushHistory) this.editor.command.execute({ command });
		else command.execute();
		return undefined;
	}

	/**
	 * Several clips' speed as one Undo step, each in turn as updateElementRetime does (with Ripple, the
	 * clips after one move). A clip whose new length would overlap the next clip (Ripple off) or that is
	 * locked keeps its speed; the counts say how many changed and why the others did not.
	 */
	updateElementsRetime({ updates }: { updates: readonly (ElementRef & { retime?: RetimeConfig })[] }): RetimeCounts {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!scene) return { changed: 0, overlap: 0, locked: 0 };
		const before = scene.tracks;
		const { tracks: after, counts } = this.applyRetimes({ tracks: before, updates, boundaryIdPrefix: generateUUID() });
		if (after === before) {
			this.discardPreview();
			return counts;
		}
		const ids = new Set(updates.map(({ elementId }) => elementId));
		const recorded = this.editor.command.isAgent
			? after : recordHumanTrackEdit(before, after, undefined, (id, field) => ids.has(id) && (field === "retime" || field === "duration"));
		// Clips that ripple moved, and the retimed clips, take their transition parts along.
		const followed = followClipLinks({ before, after: recorded, space: scene.space === "3d" });
		this.editor.command.execute({ command: new TracksSnapshotCommand({ before, after: followed, ripples: false }) });
		return counts;
	}

	/** updateElementsRetime shown without an Undo step, for a drag or a value being typed. */
	previewElementsRetime({ updates }: { updates: readonly (ElementRef & { retime?: RetimeConfig })[] }): void {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!tracks) return;
		const { tracks: next } = this.applyRetimes({ tracks, updates, boundaryIdPrefix: "multi:retime-preview" });
		if (next === tracks) {
			this.discardPreview();
			return;
		}
		this.retimePreviewTargets = new Set(updates.map(({ elementId }) => elementId));
		this.previewTrackChanges(tracks, next);
	}

	private applyRetimes({ tracks, updates, boundaryIdPrefix }: {
		tracks: SceneTracks;
		updates: readonly (ElementRef & { retime?: RetimeConfig })[];
		boundaryIdPrefix: string;
	}): { tracks: SceneTracks; counts: RetimeCounts } {
		const counts: RetimeCounts = { changed: 0, overlap: 0, locked: 0 };
		// Each clip is found by id in the tracks so far: one that ripple pushed is retimed where it now is.
		let current = tracks;
		updates.forEach(({ trackId, elementId, retime }, index) => {
			const next = applyElementRetime({
				tracks: current, trackId, elementId, retime,
				rippleEnabled: this.editor.command.ripplesOn(trackId),
				boundaryIdPrefix: `${boundaryIdPrefix}:${index}`,
				fps: this.editor.project.getActiveOrNull()?.settings.fps,
			});
			if (next === null) counts.overlap++;
			else if (next === "locked") counts.locked++;
			else if (next !== current) {
				counts.changed++;
				current = next;
			}
		});
		return { tracks: current, counts };
	}

	previewElementRetime({ trackId, elementId, retime }: ElementRef & { retime?: RetimeConfig }): void {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!tracks) return;
		const next = applyElementRetime({
			tracks,
			trackId,
			elementId,
			retime,
			rippleEnabled: this.editor.command.ripplesOn(trackId),
			boundaryIdPrefix: `${elementId}:retime-preview`,
			fps: this.editor.project.getActiveOrNull()?.settings.fps,
		});
		if (next === null || next === "locked" || next === tracks) {
			this.discardPreview();
			return;
		}
		this.retimePreviewTargets = new Set([elementId]);
		this.previewTrackChanges(tracks, next);
	}

	/** Starts a roll, slip or slide (see timeline/fine-trim), or says why it cannot; a locked clip is told to the person. */
	startFineTrim(request: Omit<Parameters<typeof startFineTrim>[0], "tracks" | "scenes" | "fps">): FineTrim | FineTrimRefusal {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		const fps = this.editor.project.getActiveOrNull()?.settings.fps;
		if (!tracks || !fps) return { refused: "missing", elementId: request.ref.elementId };
		const trim = startFineTrim({ ...request, tracks, scenes: this.editor.scenes.getScenes(), fps });
		if ("refused" in trim && trim.refused === "locked") toastLockedClips(1);
		return trim;
	}

	/** The edit moved by `frames`, shown without an Undo step. */
	previewFineTrim({ trim, frames }: { trim: FineTrim; frames: number }): FineTrimResult {
		const result = trim.at(frames);
		const before = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (before && before === trim.from) this.previewTrackChanges(before, result.tracks);
		return result;
	}

	/** The edit moved by `frames` as one Undo step (none when it does not move); nothing after it ripples. */
	commitFineTrim({ trim, frames }: { trim: FineTrim; frames: number }): FineTrimResult & { command: Command | null } {
		this.discardPreview();
		const before = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		const result = trim.at(frames);
		// The timeline changed since the edit started: what it read then is no longer there.
		if (!before || before !== trim.from) return { frames: 0, tracks: before ?? trim.from, limit: null, command: null };
		if (result.frames === 0) return { ...result, command: null };
		const after = this.editor.command.isAgent ? result.tracks : recordHumanTrackEdit(before, result.tracks, undefined,
			(id, field) => trim.elementIds.has(id) && (field === "start" || field === "duration" || field === "trimStart"));
		const command = new TracksSnapshotCommand({ before, after, ripples: false });
		this.editor.command.named(FINE_TRIM_STEPS[trim.kind], () => this.editor.command.execute({ command }));
		return { ...result, command };
	}

	/** Previewed edits (preview handles, keyframe lanes, property scrubs) skip locked clips; told once per gesture. */
	private lockedPreviewNotified = false;
	private withoutLockedUpdates<T extends ElementRef>(updates: readonly T[]): T[] {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!tracks) return [...updates];
		const locked = lockedRefs(tracks, updates);
		if (!locked.length) return [...updates];
		if (!this.lockedPreviewNotified) {
			this.lockedPreviewNotified = true;
			toastLockedClips(new Set(locked.map((ref) => `${ref.trackId}:${ref.elementId}`)).size);
		}
		return updates.filter((update) => !locked.some((item) => item.trackId === update.trackId && item.elementId === update.elementId));
	}

	/**
	 * The references without locked clips; when some were locked, the person is told (one notice: a repeat
	 * replaces it). Edits from the timeline (drag, trim, split, delete) go through this.
	 */
	private withoutLocked<T extends ElementRef>(refs: readonly T[]): T[] {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!tracks) return [...refs];
		const locked = lockedRefs(tracks, refs);
		if (!locked.length) return [...refs];
		// Counted in clips: three keyframes of one locked clip are one.
		toastLockedClips(new Set(locked.map((ref) => `${ref.trackId}:${ref.elementId}`)).size);
		return refs.filter((ref) => !locked.some((item) => item.trackId === ref.trackId && item.elementId === ref.elementId));
	}

	moveElements({
		moves,
		createTracks,
	}: {
		moves: PlannedElementMove[];
		createTracks?: PlannedTrackCreation[];
	}): void {
		const movable = this.withoutLocked(moves.map((move) => ({ ...move, trackId: move.sourceTrackId })));
		if (movable.length !== moves.length) moves = moves.filter((move) => movable.some((ref) => ref.elementId === move.elementId && ref.trackId === move.sourceTrackId));
		if (moves.length === 0) {
			return;
		}

		const command = new MoveElementCommand({
			moves,
			createTracks,
		});
		this.editor.command.execute({ command });
	}

	/**
	 * Puts Main's clips where `main` has them (clips dragged within Main go in at a cut,
	 * main-insert.ts), with what follows them, as one Undo step. `moved` are the dragged clips.
	 */
	placeMainClips({ main, moved }: { main: MainClips; moved: readonly string[] }): void {
		const scene = this.editor.scenes.getActiveScene();
		const before = scene.tracks;
		const dragged = new Set(moved);
		const old = new Map(before.main.elements.map((clip) => [clip.id, clip]));
		const recorded = this.editor.command.isAgent ? main : main.map((clip) => {
			const was = old.get(clip.id);
			return was && was !== clip && dragged.has(clip.id) ? recordHumanElementEdit(was, clip) as typeof clip : clip;
		});
		const after = withMainClips({ tracks: before, main: recorded, space: scene.space === "3d" });
		if (after === before) return;
		this.editor.command.named("history.move", () =>
			this.editor.command.execute({ command: new TracksSnapshotCommand({ before, after, ripples: false }) }));
	}

	// Track mute and hide stay available on locked tracks, as in other editors: they switch the
	// track's output and leave its clips as they are.
	toggleTrackMute({ trackId }: { trackId: string }): void {
		const command = new ToggleTrackMuteCommand(trackId);
		this.editor.command.execute({ command });
	}

	toggleTrackVisibility({ trackId }: { trackId: string }): void {
		const command = new ToggleTrackVisibilityCommand(trackId);
		this.editor.command.execute({ command });
	}

	toggleTrackLock({ trackId }: { trackId: string }): void {
		this.editor.command.execute({ command: new ToggleTrackLockCommand(trackId) });
	}

	/** Renames a track as one Undo step; an empty or unchanged name changes nothing. */
	renameTrack({ trackId, name }: { trackId: string; name: string }): void {
		this.editor.command.execute({ command: new RenameTrackCommand(trackId, name) });
	}

	/** Locks the clips (or unlocks them, with `locked: false`) as one Undo step. */
	setElementsLocked({ elements, locked }: { elements: readonly ElementRef[]; locked: boolean }): void {
		if (!elements.length) return;
		this.updateElements({ updates: elements.map((ref) => ({ ...ref, patch: { locked: locked || undefined } })) });
	}

	splitElements({
		elements,
		splitTime,
		retainSide = "both",
		closeGap = false,
		selected,
	}: {
		elements: { trackId: string; elementId: string }[];
		splitTime: MediaTime;
		retainSide?: "both" | "left" | "right";
		/** With `retainSide: "right"`: the rest moves back to where the clip started, closing the hole. */
		closeGap?: boolean;
		/** Stays selected, as the right part where it was split. By default all right parts are selected. */
		selected?: ElementRef[];
	}): { trackId: string; elementId: string }[] {
		elements = this.withoutLocked(elements);
		if (!elements.length) return [];
		const command = new SplitElementsCommand({
			elements,
			splitTime,
			retainSide,
			closeGap,
			selected,
		});
		this.editor.command.execute({ command });
		return command.getRightSideElements();
	}

	/**
	 * Attaches clips to another: from here on they go, turn and grow with it, on top of what they do
	 * themselves. Each stays where it is at `time` (by default the playhead, see attachMoment). Those that cannot
	 * be are left as they are and come back with the reason. One undo step.
	 */
	attachElements({ elements, to, time = this.attachMomentOf(elements) }: { elements: ElementRef[]; to: string; time?: MediaTime }): { attached: ElementRef[]; failed: (ElementRef & { why: AttachFailure })[] } {
		const scene = this.editor.scenes.getActiveScene();
		const around = { tracks: scene.tracks, to, time, space: scene.space === "3d" };
		const tried = this.withoutLocked(elements).map((ref) => ({ ...ref, why: attachFailure({ ...around, id: ref.elementId }) }));
		const attached = tried.flatMap(({ why, ...ref }) => (why ? [] : [ref]));
		if (attached.length > 0) this.relinkElements("history.attach", scene.tracks, reattached({ ...around, ids: attached.map(({ elementId }) => elementId) }));
		return { attached, failed: tried.flatMap(({ why, ...ref }) => (why ? [{ ...ref, why }] : [])) };
	}

	/** Lets attached clips go: each stays where it is at `time` (as for attachElements) and follows nothing (one undo step). */
	detachElements({ elements, time = this.attachMomentOf(elements) }: { elements: ElementRef[]; time?: MediaTime }): void {
		const { tracks, space } = this.editor.scenes.getActiveScene();
		const ids = this.withoutLocked(elements).map(({ elementId }) => elementId);
		this.relinkElements("history.detach", tracks, reattached({ tracks, ids, time, space: space === "3d" }));
	}

	/** Adds a controller in the middle of these clips and attaches them to it; it is selected then (one undo step). Null when none can be attached. */
	attachToNewController({ elements, time = this.attachMomentOf(elements) }: { elements: ElementRef[]; time?: MediaTime }): ElementRef | null {
		const { tracks, space } = this.editor.scenes.getActiveScene();
		const made = withNewController({
			tracks, ids: this.withoutLocked(elements).map(({ elementId }) => elementId), time, space: space === "3d",
			canvas: this.editor.project.getCanvasSize(), mediaAssets: this.editor.media.getAssets(), name: getBrowserTranslator()("shapes.controller"),
		});
		if (made) this.relinkElements("history.attach", tracks, made.tracks, [made.controller]);
		return made?.controller ?? null;
	}

	private attachMomentOf(elements: readonly ElementRef[]): MediaTime {
		return attachMoment({ tracks: this.editor.scenes.getActiveScene().tracks, ids: elements.map(({ elementId }) => elementId), playhead: this.editor.playback.getCurrentTime() });
	}

	private relinkElements(label: "history.attach" | "history.detach", before: SceneTracks, after: SceneTracks, selectedElements?: ElementRef[]): void {
		if (after === before) return;
		this.editor.command.named(label, () => this.editor.command.execute({ command: new TracksSnapshotCommand({ before, after, selectedElements, ripples: false }) }));
	}

	/** Moves the elements into a new nested scene and puts one compound clip in their place (one undo step). */
	createCompound({
		elements,
		name,
	}: {
		elements: ElementRef[];
		name?: string;
	}): { compound: ElementRef; sceneId: string } {
		const command = new CreateCompoundCommand({ elements, name });
		this.editor.command.execute({ command });
		const compound = command.getCompound();
		if (!compound) throw new Error("Compound clip was not created");
		return { compound, sceneId: command.getSceneId() };
	}

	/** Moves the elements into a 3D scene that looks as they did, with its camera and light as clips (one undo step). */
	putIn3dScene({ elements, name }: { elements: ElementRef[]; name?: string }): { compound: ElementRef; sceneId: string } {
		const command = new PutIn3dSceneCommand({ elements, name });
		this.editor.command.execute({ command });
		const compound = command.getCompound();
		if (!compound) throw new Error("Compound clip was not created");
		return { compound, sceneId: command.getSceneId() };
	}

	/** Adds a camera, a light or a ground to a 3D scene, from `startTime` to its end (or `endTime`); it is selected when that scene is open. */
	addToScene3d({ sceneId, clip, startTime, endTime }: { sceneId: string; clip: SceneClip; startTime?: MediaTime; endTime?: MediaTime }): void {
		const canvas = this.editor.project.getCanvasSize();
		this.editor.command.execute({ command: new Change3dSceneCommand({
			sceneId,
			change: (before) => {
				const { scene, added } = addSceneClip(before, clip, canvas, startTime, endTime);
				return { scene, added: [added] };
			},
		}) });
	}

	/** Gives a 3D scene the lights of a preset in place of its own. */
	setScene3dLights({ sceneId, preset }: { sceneId: string; preset: LightPreset }): void {
		const lights = presetLights(preset, this.editor.project.getCanvasSize(), getBrowserTranslator());
		this.editor.command.execute({ command: new Change3dSceneCommand({ sceneId, change: (scene) => ({ scene: withLights(scene, lights) }) }) });
	}

	/** Makes the clips of a scene stand in one 3D space, or lie flat on top of each other again; they stay where they are in the picture. */
	setSceneSpace({ sceneId, space }: { sceneId: string; space: TScene["space"] }): void {
		const options = scene3dOptions(this.editor);
		this.editor.command.execute({ command: new Change3dSceneCommand({
			sceneId, change: (scene) => ({ scene: { ...(space === "3d" ? into3dScene : outOf3dScene)(scene, options), updatedAt: new Date() } }),
		}) });
	}

	/** Puts the visible part of a compound clip's content back on this timeline (one undo step). */
	ungroupCompound({ trackId, elementId }: ElementRef): ElementRef[] {
		return this.ungroupCompounds([{ trackId, elementId }]);
	}

	/** The same for several pieces of multicam clips at once. */
	ungroupCompounds(refs: readonly ElementRef[]): ElementRef[] {
		const command = new UngroupCompoundCommand(refs);
		this.editor.command.execute({ command });
		return command.getElements();
	}

	/** Puts recordings in one multicam clip (one undo step). `tracks`: this timeline with them lined up; `sound`: the media that are heard. */
	createMulticam(params: { tracks: SceneTracks; refs: ElementRef[]; sound: string[] }): BuiltMulticam {
		const command = new CreateMulticamCommand(params);
		this.editor.command.execute({ command });
		const built = command.getBuilt();
		if (!built) throw new Error("Multicam clip was not created");
		return built;
	}

	/**
	 * Puts recordings from Media in one multicam clip at `startTime` (one undo step), on the first track with room.
	 * `tracks`: the recordings lined up on tracks of their own; `sizeFrom`: the media that sets up a still empty project.
	 */
	addMulticam({ startTime, sizeFrom, ...params }: { tracks: SceneTracks; refs: ElementRef[]; sound: string[]; fps: FrameRate; startTime: MediaTime; sizeFrom?: string }): Pick<BuiltMulticam, "compound" | "sceneId" | "angles" | "sound"> {
		const { scene, piece, angles, sound } = multicamFromMedia({ ...params, scenes: this.editor.scenes.getScenes(), newId: generateUUID });
		const insert = new InsertElementCommand({ element: { ...piece, startTime }, placement: { mode: "auto" }, sizeFrom });
		this.editor.command.execute({ command: new BatchCommand([new AddMulticamContentCommand(scene), insert], undefined, "history.createMulticam") });
		const trackId = insert.getTrackId();
		if (!trackId) throw new Error("Multicam clip was not created");
		return { compound: { trackId, elementId: insert.getElementId() }, sceneId: scene.id, angles, sound };
	}

	/** Makes pieces of multicam clips show angle `number` (one undo step); false when they all do already. */
	setAngle({ elements, number }: { elements: readonly ElementRef[]; number: number }): boolean {
		const before = this.editor.scenes.getActiveScene().tracks;
		const after = withAngle({ tracks: before, scenes: this.editor.scenes.getScenes(), refs: this.withoutLocked([...elements]), number });
		if (after === before) return false;
		this.editor.command.named("history.changeAngle", () => this.editor.command.execute({ command: new TracksSnapshotCommand({ before, after, ripples: false }) }));
		return true;
	}

	/** Cuts a multicam clip to other angles at these times, or changes whole pieces (one undo step). Null when nothing changes. */
	switchAngles(params: Pick<Parameters<typeof switchAngles>[0], "sceneId" | "trackId" | "cuts" | "to" | "whole">): { command: Command; ended: EndedAngle[] } | null {
		const before = this.editor.scenes.getActiveScene().tracks;
		const { fps } = this.editor.project.getActive().settings;
		const { tracks: after, ended } = switchAngles({ ...params, tracks: before, scenes: this.editor.scenes.getScenes(), fps, newId: generateUUID, person: true });
		if (after === before) return null;
		// Pieces that became one with the piece before them are no longer selected.
		const there = new Set([...after.overlay, after.main, ...after.audio].flatMap(({ elements }) => elements.map(({ id }) => id)));
		const selected = this.editor.selection.getSelectedElements();
		const kept = selected.filter(({ elementId }) => there.has(elementId));
		const command = new TracksSnapshotCommand({ before, after, ripples: false, ...(kept.length < selected.length && { selectedElements: kept }) });
		this.editor.command.named(params.whole ? "history.changeAngle" : "history.cutAngle", () => this.editor.command.execute({ command }));
		return { command, ended };
	}

	/** Changes the angles or sounds inside a multicam clip, for every piece of it (one undo step). */
	changeMulticam({ sceneId, change }: { sceneId: string; change: (scene: TScene) => TScene }): void {
		const scene = this.editor.scenes.getScenes().find(({ id }) => id === sceneId);
		if (!scene || change(scene) === scene) return;
		this.editor.command.execute({ command: new ChangeMulticamCommand({ sceneId, change }) });
	}

	/** Renames a compound clip's nested scene and every clip showing it (one undo step). */
	renameCompound({ sceneId, name }: { sceneId: string; name: string }): void {
		const command = new RenameCompoundCommand({ sceneId, name });
		this.editor.command.execute({ command });
	}

	getTotalDuration(): MediaTime {
		const activeScene = this.editor.scenes.getActiveSceneOrNull();
		if (!activeScene) {
			return ZERO_MEDIA_TIME;
		}

		return this.durationOf(activeScene.tracks);
	}

	/** The scene's length with the gesture being previewed (a trim lengthening the last clip). */
	getPreviewTotalDuration(): MediaTime {
		return this.previewTracks ? this.durationOf(this.previewTracks) : this.getTotalDuration();
	}

	private durationOf(tracks: SceneTracks): MediaTime {
		const cached = this.durations.get(tracks);
		if (cached !== undefined) return cached;
		const duration = calculateTotalDuration({ tracks });
		this.durations.set(tracks, duration);
		return duration;
	}

	getLastFrameTime(): MediaTime {
		const duration = this.getTotalDuration();
		const fps = this.editor.project.getActiveOrNull()?.settings.fps;
		if (!fps || duration <= 0) return duration;
		return lastFrameMediaTime({ duration, fps });
	}

	getTrackById({ trackId }: { trackId: string }): TimelineTrack | null {
		const activeScene = this.editor.scenes.getActiveSceneOrNull();
		if (!activeScene) {
			return null;
		}

		return findTrackInSceneTracks({ tracks: activeScene.tracks, trackId });
	}

	getElementsWithTracks({
		elements,
	}: {
		elements: { trackId: string; elementId: string }[];
	}): Array<{ track: TimelineTrack; element: TimelineElement }> {
		const result: Array<{ track: TimelineTrack; element: TimelineElement }> =
			[];

		for (const { trackId, elementId } of elements) {
			const track = this.getTrackById({ trackId });
			const element = track?.elements.find(
				(trackElement) => trackElement.id === elementId,
			);

			if (track && element) {
				result.push({ track, element });
			}
		}

		return result;
	}

	deleteElements({
		elements,
	}: {
		elements: { trackId: string; elementId: string }[];
	}): void {
		elements = this.withoutLocked(elements);
		if (!elements.length) return;
		const command = new DeleteElementsCommand({ elements });
		this.editor.command.execute({ command });
	}

	toggleSourceAudioSeparation({
		trackId,
		elementId,
	}: {
		trackId: string;
		elementId: string;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		// Recovering the sound removes the separated clips: not while one of them is locked.
		const video = this.getElementByRef({ trackId, elementId });
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (video?.type === "video" && tracks && isSourceAudioSeparated({ element: video })) {
			const separated = tracks.audio.flatMap((track) => track.elements
				.filter((audio) => isSeparatedAudioOf({ audio, video }))
				.map((audio) => ({ trackId: track.id, elementId: audio.id })));
			if (this.withoutLocked(separated).length < separated.length) return;
		}
		const command = new ToggleSourceAudioSeparationCommand({
			trackId,
			elementId,
		});
		this.editor.command.execute({ command });
	}

	/** The command it ran, so a caller can grow its own last step (see `undoIfLast`). */
	updateElements({
		updates,
		pushHistory = true,
	}: {
		updates: readonly ElementUpdate[];
		pushHistory?: boolean;
	}): UpdateElementsCommand | undefined {
		if (updates.length === 0) {
			return;
		}

		const command = new UpdateElementsCommand({
			updates,
		});
		if (pushHistory) {
			this.editor.command.execute({ command });
		} else {
			command.execute();
		}
		return command;
	}

	addClipEffect({
		trackId,
		elementId,
		effectType,
	}: {
		trackId: string;
		elementId: string;
		effectType: string;
	}): string {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return "";
		const command = new AddClipEffectCommand({
			trackId,
			elementId,
			effectType,
		});
		this.editor.command.execute({ command });
		return command.getEffectId() ?? "";
	}

	/** Adds the effect to each clip as one undo step, with that clip's `params` over the defaults. */
	addClipEffects({
		elements,
		effectType,
	}: {
		elements: { trackId: string; elementId: string; params?: ParamValues }[];
		effectType: string;
	}): void {
		const commands = this.withoutLocked(elements).map(({ trackId, elementId, params }) => new AddClipEffectCommand({ trackId, elementId, effectType, params }));
		if (commands.length === 0) return;
		this.editor.command.execute({ command: commands.length === 1 ? commands[0] : new BatchCommand(commands) });
	}

	removeClipEffect({
		trackId,
		elementId,
		effectId,
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new RemoveClipEffectCommand({
			trackId,
			elementId,
			effectId,
		});
		this.editor.command.execute({ command });
	}

	removeMask({
		trackId,
		elementId,
		maskId,
	}: {
		trackId: string;
		elementId: string;
		maskId: string;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new RemoveMaskCommand({
			trackId,
			elementId,
			maskId,
		});
		this.editor.command.execute({ command });
	}

	deleteFreeformPathMaskPoints({
		trackId,
		elementId,
		maskId,
		pointIds,
	}: {
		trackId: string;
		elementId: string;
		maskId: string;
		pointIds: string[];
	}): void {
		if (pointIds.length === 0) {
			return;
		}
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new DeleteFreeformPathMaskPointsCommand({
			trackId,
			elementId,
			maskId,
			pointIds,
		});
		this.editor.command.execute({ command });
	}

	insertFreeformPathMaskPoint({
		trackId,
		elementId,
		maskId,
		segmentIndex,
		canvasPoint,
		bounds,
	}: {
		trackId: string;
		elementId: string;
		maskId: string;
		segmentIndex: number;
		canvasPoint: { x: number; y: number };
		bounds: ElementBounds;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new InsertFreeformPathMaskPointCommand({
			trackId,
			elementId,
			maskId,
			segmentIndex,
			canvasPoint,
			bounds,
		});
		this.editor.command.execute({ command });
	}

	updateClipEffectParams({
		trackId,
		elementId,
		effectId,
		params,
		pushHistory = true,
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
		params: Partial<ParamValues>;
		pushHistory?: boolean;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new UpdateClipEffectParamsCommand({
			trackId,
			elementId,
			effectId,
			params,
		});
		if (pushHistory) {
			this.editor.command.execute({ command });
		} else {
			command.execute();
		}
	}

	toggleClipEffect({
		trackId,
		elementId,
		effectId,
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new ToggleClipEffectCommand({
			trackId,
			elementId,
			effectId,
		});
		this.editor.command.execute({ command });
	}

	toggleMaskInverted({
		trackId,
		elementId,
		maskId,
	}: {
		trackId: string;
		elementId: string;
		maskId: string;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new ToggleMaskInvertedCommand({
			trackId,
			elementId,
			maskId,
		});
		this.editor.command.execute({ command });
	}

	reorderClipEffects({
		trackId,
		elementId,
		fromIndex,
		toIndex,
	}: {
		trackId: string;
		elementId: string;
		fromIndex: number;
		toIndex: number;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new ReorderClipEffectsCommand({
			trackId,
			elementId,
			fromIndex,
			toIndex,
		});
		this.editor.command.execute({ command });
	}

	upsertKeyframes({
		keyframes,
	}: {
		keyframes: Array<{
			trackId: string;
			elementId: string;
			propertyPath: AnimationPath;
			time: MediaTime;
			value: ParamValue;
			interpolation?: AnimationInterpolation;
			keyframeId?: string;
		}>;
	}): void {
		// A locked clip keeps its keyframes (with the locked toast, as moves and deletes).
		keyframes = this.withoutLocked(keyframes);
		if (keyframes.length === 0) {
			return;
		}

		const commands = keyframes.map(
			({
				trackId,
				elementId,
				propertyPath,
				time,
				value,
				interpolation,
				keyframeId,
			}) =>
				new UpsertKeyframeCommand({
					trackId,
					elementId,
					propertyPath,
					time,
					value,
					interpolation,
					keyframeId,
				}),
		);
		const command =
			commands.length === 1 ? commands[0] : new BatchCommand(commands);
		this.editor.command.execute({ command });
	}

	removeKeyframes({
		keyframes,
		clearSelection = false,
	}: {
		clearSelection?: boolean;
		keyframes: Array<{
			trackId: string;
			elementId: string;
			propertyPath: AnimationPath;
			keyframeId: string;
		}>;
	}): void {
		// A locked clip keeps its keyframes (with the locked toast, as moves and deletes).
		keyframes = this.withoutLocked(keyframes);
		if (keyframes.length === 0) {
			return;
		}

		// Pre-sample values at playhead for each (element, property) pair.
		// This preserves "what you see is what you get" when all keyframes are deleted.
		const playheadTime = this.editor.playback.getCurrentTime();
		const valueAtPlayheadMap = new Map<string, ParamValue | null>();

		for (const { trackId, elementId, propertyPath } of keyframes) {
			const key = `${elementId}:${propertyPath}`;
			if (valueAtPlayheadMap.has(key)) {
				continue;
			}

			const element = this.getElementByRef({ trackId, elementId });
			if (!element) {
				valueAtPlayheadMap.set(key, null);
				continue;
			}

			const localTime = getElementLocalTime({
				timelineTime: playheadTime,
				elementStartTime: element.startTime,
				elementDuration: element.duration,
			});

			const target = resolveAnimationTarget({ element, path: propertyPath });
			const baseValue = target?.getBaseValue() ?? null;
			if (baseValue === null) {
				valueAtPlayheadMap.set(key, null);
				continue;
			}

			const value = resolveAnimationPathValueAtTime({
				animations: atRest(element.animations),
				propertyPath,
				localTime,
				fallbackValue: baseValue,
			});
			valueAtPlayheadMap.set(key, value);
		}

		const commands = keyframes.map(
			({ trackId, elementId, propertyPath, keyframeId }) =>
				new RemoveKeyframeCommand({
					trackId,
					elementId,
					propertyPath,
					keyframeId,
					valueAtPlayhead:
						valueAtPlayheadMap.get(`${elementId}:${propertyPath}`) ?? null,
				}),
		);
		const selection = clearSelection ? { selectedKeyframes: [], keyframeSelectionAnchor: null } : undefined;
		const command =
			commands.length === 1 && !selection ? commands[0] : new BatchCommand(commands, selection);
		this.editor.command.execute({ command });
	}

	retimeKeyframe({
		trackId,
		elementId,
		propertyPath,
		keyframeId,
		time,
	}: {
		trackId: string;
		elementId: string;
		propertyPath: AnimationPath;
		keyframeId: string;
		time: MediaTime;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new RetimeKeyframesCommand({
			trackId,
			elementId,
			keyframes: [{ propertyPath, keyframeId, nextTime: time }],
		});
		this.editor.command.execute({ command });
	}

	updateKeyframeCurves({
		keyframes,
	}: {
		keyframes: Array<{
			trackId: string;
			elementId: string;
			propertyPath: AnimationPath;
			componentKey: string;
			keyframeId: string;
			patch: ScalarCurveKeyframePatch;
		}>;
	}): void {
		// A locked clip keeps its keyframes (with the locked toast, as moves and deletes).
		keyframes = this.withoutLocked(keyframes);
		if (keyframes.length === 0) {
			return;
		}

		const commands = keyframes.map(
			({ trackId, elementId, propertyPath, componentKey, keyframeId, patch }) =>
				new UpdateScalarKeyframeCurveCommand({
					trackId,
					elementId,
					propertyPath,
					componentKey,
					keyframeId,
					patch,
				}),
		);
		const command =
			commands.length === 1 ? commands[0] : new BatchCommand(commands);
		this.editor.command.execute({ command });
	}

	upsertEffectParamKeyframe({
		trackId,
		elementId,
		effectId,
		paramKey,
		time,
		value,
		interpolation,
		keyframeId,
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
		paramKey: string;
		time: MediaTime;
		value: number;
		interpolation?: "linear" | "hold";
		keyframeId?: string;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new UpsertEffectParamKeyframeCommand({
			trackId,
			elementId,
			effectId,
			paramKey,
			time,
			value,
			interpolation,
			keyframeId,
		});
		this.editor.command.execute({ command });
	}

	removeEffectParamKeyframe({
		trackId,
		elementId,
		effectId,
		paramKey,
		keyframeId,
	}: {
		trackId: string;
		elementId: string;
		effectId: string;
		paramKey: string;
		keyframeId: string;
	}): void {
		if (!this.withoutLocked([{ trackId, elementId }]).length) return;
		const command = new RemoveEffectParamKeyframeCommand({
			trackId,
			elementId,
			effectId,
			paramKey,
			keyframeId,
		});
		this.editor.command.execute({ command });
	}

	// Register at pointer down so replay can also cancel a gesture before its first move.
	beginPreviewGesture = (onCancel: () => void): PreviewGesture => {
		this.cancelPreviewGesture();
		const gesture: PreviewGesture = {
			finish: () => {
				if (this.previewGesture !== gesture) return;
				this.previewGesture = null;
				unregister();
			},
			cancel: () => {
				if (this.previewGesture !== gesture) return;
				gesture.finish();
				onCancel();
				this.discardPreview();
			},
		};
		const unregister = registerCanceller({ fn: gesture.cancel });
		this.previewGesture = gesture;
		return gesture;
	};

	cancelPreviewGesture(): void {
		this.previewGesture?.cancel();
	}

	isPreviewActive(): boolean {
		return this.previewOverlay.size > 0 || this.previewTrackFx.size > 0 || this.previewContent !== null;
	}

	/**
	 * Changes a track's sound effects (media/track-sound), heard at once while it plays and saved by commitPreview.
	 * False when the track cannot be changed.
	 */
	previewTrackAudio({ trackId, params }: { trackId: string; params: ParamValues }): boolean {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		const track = tracks && findTrackInSceneTracks({ tracks, trackId });
		if (!tracks || !track || !canTrackHaveAudio(track) || track.locked) return false;
		this.previewTrackFx.set(trackId, { ...this.previewTrackFx.get(trackId), ...params });
		this.previewTracks = followProperties({ before: tracks, after: this.applyPreviewOverlay(tracks) });
		this.notify();
		return true;
	}

	/**
	 * Shows the content of these templates with a field changed, until commitPreview or discardPreview. The
	 * change is made to the content as it is then, so one an agent makes meanwhile stays.
	 */
	previewTemplates(change: TemplateChange): void {
		this.previewContent = change;
		this.notify();
	}

	/** The project's scenes with what is previewed inside compound clips: a field of a template, or a template being stretched. */
	getPreviewScenes(): TScene[] {
		const from = this.editor.scenes.getScenes();
		const { previewTracks: tracks, previewContent: content, shownScenes: shown } = this;
		if (!content && (!tracks || !from.some(({ template }) => template))) return from;
		if (shown?.from === from && shown.tracks === tracks && shown.content === content) return shown.scenes;
		const filled = content ? from.map((scene) => changedContent(scene, content)) : from;
		const openId = this.editor.scenes.getActiveSceneOrNull()?.id;
		const open = tracks ? filled.map((scene) => (scene.id === openId ? { ...scene, tracks } : scene)) : filled;
		const settled = settleTemplates(filled, open);
		const scenes = settled === open ? filled : settled;
		this.shownScenes = { from, tracks, content, scenes };
		return scenes;
	}

	/**
	 * Puts a template on the timeline at `startTime` (one undo step): on the top video track with room, else a
	 * new one, never on Main. `newTrackAt`: on a new track at this place in the list. `along` are steps already
	 * taken that belong to it: the import of its pictures.
	 */
	addTemplate({ scene, element, startTime, newTrackAt, trackId: wanted, along = [] }: BuiltTemplate & { startTime: MediaTime; newTrackAt?: number; trackId?: string; along?: readonly Command[] }): ElementRef {
		const { id: _id, ...clip } = element;
		const span = { startTime, duration: element.duration };
		const { overlay } = this.editor.scenes.getActiveScene().tracks;
		const asked = overlay.find((candidate) => candidate.id === wanted && candidate.type === "video" && !candidate.hidden && !candidate.locked && canPlaceTimeSpansOnTrack({ track: candidate, timeSpans: [span] }));
		const track = newTrackAt === undefined ? (asked ?? freeLayerOnTop(overlay, span)) : undefined;
		const added = newTrackAt === undefined ? undefined : new AddTrackCommand({ type: "video", index: newTrackAt });
		const trackTo = added?.getTrackId() ?? track?.id;
		const insert = new InsertElementCommand({ element: { ...clip, startTime }, placement: trackTo ? { mode: "explicit", trackId: trackTo } : { mode: "newTrack" } });
		this.editor.command.execute({ command: new BatchCommand([...along, new AddTemplateContentCommand(scene), ...(added ? [added] : []), insert], undefined, "history.addTemplate") });
		const trackId = insert.getTrackId();
		if (!trackId) throw new Error("Template was not placed");
		return { trackId, elementId: insert.getElementId() };
	}

	/** Makes the compound clip that was saved as a template one here too, or the clips it was made of (one undo step). */
	saveTemplate(params: { clips: ElementRef[]; template: SceneTemplate; room?: ClipParams }): void {
		this.editor.command.execute({ command: new SaveTemplateCommand(params) });
	}

	/** Changes the content of these templates in one undo step, with the steps of `along` already taken for it; nothing when it stays the same. */
	changeTemplates(change: TemplateChange, along: readonly Command[] = []): void {
		const contents = this.editor.scenes.getScenes().flatMap((scene) => {
			const next = changedContent(scene, change);
			return next === scene ? [] : [next];
		});
		if (!contents.length) return;
		const command = new ChangeTemplateCommand(contents);
		this.editor.command.execute({ command: along.length ? new BatchCommand([...along, command]) : command });
	}

	previewElementUpdates({ updates }: { updates: readonly ElementUpdate[] }): void {
		const beforeTracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!beforeTracks) return;
		updates = this.withoutLockedUpdates(updates);
		if (!updates.length) return;
		const afterTracks = applyElementUpdates({
			tracks: beforeTracks,
			updates,
			boundaryIdPrefix: "resize-preview",
		});
		const scope = this.editor.command.rippleNow;
		const preview = scope === "all"
			? applyRippleAdjustments({
				tracks: afterTracks,
				adjustments: computeRippleAdjustments({ beforeTracks, afterTracks }),
			})
			: (scope === "main" && rippleMain({ before: beforeTracks, after: afterTracks })?.tracks) || afterTracks;
		this.previewTrackChanges(beforeTracks, preview);
	}

	private previewTrackChanges(before: SceneTracks, after: SceneTracks): void {
		const wasActive = this.isPreviewActive();
		this.previewOverlay.clear();
		// The updates replace elements in place, preserving track and element order.
		const originalTracks = [before.main, ...before.overlay, ...before.audio];
		[after.main, ...after.overlay, ...after.audio].forEach((track, trackIndex) => {
			const original = originalTracks[trackIndex];
			if (track === original) return;
			track.elements.forEach((element, elementIndex) => {
				if (element !== original.elements[elementIndex]) this.previewOverlay.set(element.id, element);
			});
		});
		this.previewTracks = this.isPreviewActive() ? followProperties({ before, after }) : null;
		if (wasActive || this.isPreviewActive()) this.notify();
	}

	previewElements({
		updates,
		replace = false,
	}: {
		/** Replace this element's overlay when the gesture computes each update from its starting state. */
		replace?: boolean;
		updates: readonly {
			trackId: string;
			elementId: string;
			updates: Partial<TimelineElement>;
		}[];
	}): void {
		const committedTracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!committedTracks) return;
		updates = this.withoutLockedUpdates(updates);

		let changedOverlayCount = 0;
		for (const { elementId, updates: elementUpdates } of updates) {
			const existingOverlay = this.previewOverlay.get(elementId);
			if (replace) {
				this.previewOverlay.set(elementId, elementUpdates);
				changedOverlayCount += 1;
				continue;
			}
			const changed = Object.entries(elementUpdates).some(([key, value]) => {
				return !Object.is(
					existingOverlay?.[key as keyof TimelineElement],
					value,
				);
			});
			if (changed) {
				changedOverlayCount += 1;
				const mergedOverlay = {
					...existingOverlay,
					...elementUpdates,
					...((existingOverlay?.params || elementUpdates.params) && {
						params: { ...existingOverlay?.params, ...elementUpdates.params },
					}),
				} as Partial<TimelineElement>;
				this.previewOverlay.set(elementId, mergedOverlay);
			}
		}
		if (changedOverlayCount === 0) {
			return;
		}
		// What follows a clip that is dragged goes along, without being part of what is dragged.
		this.previewTracks = followProperties({ before: committedTracks, after: this.applyPreviewOverlay(committedTracks) });
		this.notify();
	}

	/** Saves what is previewed as one Undo step; `along` are steps already taken that belong to it (the import of a file it uses). */
	commitPreview({ along = [] }: { along?: readonly Command[] } = {}): void {
		this.lockedPreviewNotified = false;
		const content = this.previewContent;
		this.previewContent = null;
		const onTracks = this.previewOverlay.size > 0 || this.previewTrackFx.size > 0;
		this.commitPreviewOverlay(along);
		// After it: either one replaces the tracks, which drops what is still previewed.
		if (content) this.changeTemplates(content, onTracks ? [] : along);
	}

	private commitPreviewOverlay(along: readonly Command[]): void {
		if (this.previewOverlay.size === 0 && this.previewTrackFx.size === 0) return;
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!scene) {
			return;
		}
		const committedTracks = scene.tracks;
		const preview = this.previewTracks ?? this.applyPreviewOverlay(committedTracks);
		const edited = this.editor.command.isAgent ? preview : recordHumanTrackEdit(
			committedTracks, preview, undefined,
			(id, field) => this.retimePreviewTargets
				? this.retimePreviewTargets.has(id) && (field === "retime" || field === "duration")
				: patchEditsHumanField(this.previewOverlay.get(id) ?? {}, field),
		);
		// A clip's transition parts follow it, in the same undo step.
		const afterTracks = followClipLinks({ before: committedTracks, after: edited, space: scene.space === "3d" });
		const command = new TracksSnapshotCommand({
			before: committedTracks,
			after: afterTracks,
		});
		this.editor.command.push({
			command: along.length ? new BatchCommand([...along, command]) : command,
			apply: () => {
				// The preview goes first, so nothing sees the tracks from before the edit once more.
				this.previewOverlay.clear();
				this.previewTrackFx.clear();
				this.previewTracks = null;
				this.retimePreviewTargets = undefined;
				this.updateTracks(afterTracks);
			},
		});
	}

	discardPreview({ notify = true }: { notify?: boolean } = {}): void {
		this.lockedPreviewNotified = false;
		if (!this.isPreviewActive()) return;
		this.previewOverlay.clear();
		this.previewTrackFx.clear();
		this.previewTracks = null;
		this.previewContent = null;
		this.retimePreviewTargets = undefined;
		if (notify) this.notify();
	}

	private applyPreviewOverlay(tracks: SceneTracks): SceneTracks {
		if (this.previewOverlay.size === 0 && this.previewTrackFx.size === 0) return tracks;

		const applyTrackOverlay = <TTrack extends TimelineTrack>(
			saved: TTrack,
		): TTrack => {
			const fx = this.previewTrackFx.get(saved.id);
			const track = fx ? { ...saved, audioFx: { ...trackAudioFx(saved), ...fx } } : saved;
			const hasOverlay = track.elements.some((element) =>
				this.previewOverlay.has(element.id),
			);
			if (!hasOverlay) {
				return track;
			}

			const nextElements = track.elements.map((element) => {
				const overlay = this.previewOverlay.get(element.id);
				if (!overlay) return element;
				// A preview can change one parameter; the clip keeps its others.
				const next = {
					...element,
					...overlay,
					...(overlay.params && { params: { ...element.params, ...overlay.params } }),
				} as TimelineElement;
				return element.type === "text" &&
					next.type === "text" &&
					element.params.content !== next.params.content
					? reconcileCaptionEdit(element, { ...next, caption: element.caption })
					: next;
			});

			return { ...track, elements: nextElements } as TTrack;
		};

		return {
			overlay: tracks.overlay.map((track) => applyTrackOverlay(track)),
			main: applyTrackOverlay(tracks.main),
			audio: tracks.audio.map((track) => applyTrackOverlay(track)),
		};
	}

	duplicateElements({
		elements,
	}: {
		elements: { trackId: string; elementId: string }[];
	}): { trackId: string; elementId: string }[] {
		const command = new DuplicateElementsCommand({ elements });
		this.editor.command.execute({ command });
		return command.getDuplicatedElements();
	}

	toggleElementsVisibility({
		elements,
	}: {
		elements: { trackId: string; elementId: string }[];
	}): void {
		// A locked clip keeps its sound and look (as Premiere's locked clips cannot be disabled).
		elements = this.withoutLocked(elements);
		if (!elements.length) return;
		const shouldHide = elements.some(({ trackId, elementId }) => {
			const element = this.getElementByRef({ trackId, elementId });
			return element && canElementBeHidden(element) && !element.hidden;
		});

		const nextUpdates = elements.flatMap(({ trackId, elementId }) => {
			const element = this.getElementByRef({ trackId, elementId });
			if (!element || !canElementBeHidden(element)) {
				return [];
			}

			return [
				{
					trackId,
					elementId,
					patch: { hidden: shouldHide },
				},
			];
		});

		this.updateElements({ updates: nextUpdates });
	}

	toggleElementsMuted({
		elements,
	}: {
		elements: { trackId: string; elementId: string }[];
	}): void {
		// A locked clip keeps its sound and look (as Premiere's locked clips cannot be disabled).
		elements = this.withoutLocked(elements);
		if (!elements.length) return;
		const shouldMute = elements.some(({ trackId, elementId }) => {
			const element = this.getElementByRef({ trackId, elementId });
			return element && canElementHaveAudio(element) && !isElementMuted({ element });
		});

		const nextUpdates = elements.flatMap(({ trackId, elementId }) => {
			const element = this.getElementByRef({ trackId, elementId });
			if (!element || !canElementHaveAudio(element)) {
				return [];
			}

			return [
				{
					trackId,
					elementId,
					patch: { params: { muted: shouldMute } },
				},
			];
		});

		this.updateElements({ updates: nextUpdates });
	}

	getPreviewTracks(): SceneTracks | null {
		return (
			this.previewTracks ??
			this.editor.scenes.getActiveSceneOrNull()?.tracks ??
			null
		);
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}

	private getElementByRef({
		trackId,
		elementId,
	}: {
		trackId: string;
		elementId: string;
	}): TimelineElement | undefined {
		return this.getTrackById({ trackId })?.elements.find(
			(element) => element.id === elementId,
		);
	}

	private findTrackIdForElement({
		elementId,
	}: {
		elementId: string;
	}): string | null {
		const activeScene = this.editor.scenes.getActiveSceneOrNull();
		if (!activeScene) {
			return null;
		}

		if (
			activeScene.tracks.main.elements.some(
				(element) => element.id === elementId,
			)
		) {
			return activeScene.tracks.main.id;
		}

		for (const track of activeScene.tracks.overlay) {
			if (track.elements.some((element) => element.id === elementId)) {
				return track.id;
			}
		}

		for (const track of activeScene.tracks.audio) {
			if (track.elements.some((element) => element.id === elementId)) {
				return track.id;
			}
		}

		return null;
	}

	updateTracks(newTracks: SceneTracks): void {
		this.cancelPreviewGesture();
		this.previewOverlay.clear();
		this.previewTrackFx.clear();
		this.previewTracks = null;
		this.previewContent = null;
		this.retimePreviewTargets = undefined;
		const before = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		const tracks = before && this.editor.command.recordsHumanFields ? recordHumanTrackEdit(before, newTracks) : newTracks;
		this.editor.scenes.updateSceneTracks({ tracks });
		this.notify();
	}
}
