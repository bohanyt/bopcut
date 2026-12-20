import { localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
import type { StaticMessageKey } from "@/i18n/translate";
import type { EditorCore } from "@/core";
import type { Command, CommandResult } from "@/commands";
import type { EditorSelectionSnapshot } from "@/selection/editor-selection";
import type { SelectedKeyframeRef } from "@/animation/types";
import { applyRippleAdjustments, computeRippleAdjustments, type RippleScope, ripplesOn } from "@/ripple";
import { followClipLinks } from "@/timeline/caption-link";
import { leftBehind, rippleMain, type RippledMain } from "@/timeline/track-gaps";
import type { SceneTracks, TScene } from "@/timeline/types";
import { applyOps, diffScenes, invertOps } from "@/sync/ops";
import { followProperties, scenesUpToDate } from "@/timeline/property-follow";
import { getElementKeyframes } from "@/animation/keyframe-query";
import type { DerivedSceneChange } from "./scenes-manager";
import { toast } from "sonner";

/**
 * The most steps Undo can take back. Each step keeps its command and the timeline before and after it,
 * so an unbounded history grows for as long as a project stays open.
 */
export const MAX_UNDO_STEPS = 200;

interface CommandHistoryEntry {
	command: Command;
	/** The step's name for Undo and Redo: the command's own, or the tool's (see `named`). */
	label: StaticMessageKey | null;
	agent: boolean;
	projectSession: number;
	ripple: RippleScope;
	/** Scene the command ran in; undo and redo switch the editor to it first. */
	sceneId: string | null;
	/** Other scenes the scenes manager changed as a side effect (compound relocation). */
	derived: DerivedSceneChange[];
	previousSelection: EditorSelectionSnapshot;
	selectionOverride?: EditorSelectionSnapshot;
	/**
	 * The timeline right before and after this step, and how many changes from other tabs had come in
	 * then (live sync). Once more have come in, undo and redo take back or redo only this step's own
	 * changes, as small ops checked against the timeline as it is now, instead of restoring whole tracks.
	 * `settings` counts the project settings other tabs changed: those matter only to a step that changes
	 * settings too (see `changesProjectSettings`).
	 */
	own?: { before: TScene[]; after: TScene[]; external: number; settings: number };
}

export class CommandManager {
	public rippleScope: RippleScope = "off";
	/** What the running step closed on Main, for the note on clips that stayed (see `execute`). */
	private closedOnMain: RippledMain[] = [];
	/** Changes from other tabs taken in (live sync); see `own` on history entries. */
	private external = 0;
	/** Project settings changes from other tabs shown here (live sync). */
	private externalSettings = 0;
	private history: CommandHistoryEntry[] = [];
	private redoStack: CommandHistoryEntry[] = [];
	/** Older steps were let go (MAX_UNDO_STEPS): an Undo with none left says so. */
	private droppedSteps = false;
	private reactors: Array<() => void> = [];
	/** Told when the steps change: one kept, undone, redone or let go (see `subscribe`). */
	private historyListeners = new Set<() => void>();

	private agent = false;
	private stepName: StaticMessageKey | null = null;
	recordsHumanFields = false;

	constructor(private editor: EditorCore) {}

	asAgent<T>(action: () => T): T {
		return this.withOrigin(true, action);
	}

	private withOrigin<T>(agent: boolean, action: () => T): T {
		const previous = this.agent;
		this.agent = agent;
		try {
			return action();
		} finally {
			this.agent = previous;
		}
	}

	get isAgent(): boolean { return this.agent; }

	/** Whether ripple editing is on, on Main or on every track. */
	get isRippleEnabled(): boolean { return this.rippleScope !== "off"; }
	set isRippleEnabled(on: boolean) { this.rippleScope = on ? "all" : "off"; }

	/** The scope of an edit made now: an agent's closes no gap on Main by itself, so a draft does the same here as on the server. */
	get rippleNow(): RippleScope { return this.agent && this.rippleScope === "main" ? "off" : this.rippleScope; }

	/** Whether an edit of this track of the open scene closes the gap it leaves. */
	ripplesOn(trackId: string): boolean {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		return tracks ? ripplesOn(this.rippleNow, tracks, trackId) : false;
	}

	/**
	 * Runs an edit with ripple editing on, whatever the toggle says: for the tools that always ripple
	 * (Premiere Pro's ripple trims and Ripple Delete). Redo replays the step with ripple too.
	 */
	withRipple<T>(action: () => T, scope: RippleScope = "all"): T {
		const previous = this.rippleScope;
		this.rippleScope = scope;
		try { return action(); } finally { this.rippleScope = previous; }
	}

	/**
	 * Names the steps an edit makes after the tool, for tools that run another tool's command:
	 * Ripple Delete runs Delete, Cut runs Delete after copying.
	 */
	named<T>(label: StaticMessageKey, action: () => T): T {
		const previous = this.stepName;
		this.stepName = label;
		try { return action(); } finally { this.stepName = previous; }
	}

	run<T>(command: Command, action: () => T): T {
		const previous = this.recordsHumanFields;
		this.recordsHumanFields = !this.agent && command.recordsHumanFields;
		try { return action(); } finally { this.recordsHumanFields = previous; }
	}

	execute({ command }: { command: Command }): CommandResult | undefined {
		const projectSession = this.editor.project.getSession();
		const sceneId = command.historySceneId ?? this.getActiveSceneId();
		const ripple = this.rippleNow;
		const before = this.editor.scenes.getActiveSceneOrNull();
		const beforeTracks = command.ripples ? (before?.tracks ?? null) : null;
		this.closedOnMain = [];
		const previousSelection = this.getSelectionSnapshot();
		const scenesBefore = this.editor.scenes.getScenes();
		this.editor.scenes.beginDerivedLog();
		let result: CommandResult | undefined;
		try {
			result = this.run(command, () => command.execute({ ripple }));
			if (result?.changed !== false) {
				this.applyRipple({ beforeTracks, scope: ripple });
				this.followLinks({ before, command });
			}
		} catch (error) {
			// The command left its own scene untouched; put side effects elsewhere back too.
			this.editor.scenes.applyDerivedChanges({
				changes: this.editor.scenes.endDerivedLog(),
				side: "before",
			});
			throw error;
		}
		const derived = this.editor.scenes.endDerivedLog();
		if (result?.changed === false) return result;
		const selectionOverride = this.applySelectionOverride(result);
		this.runReactors();
		if (projectSession !== this.editor.project.getSession()) return result;
		this.keep({
			command,
			label: this.stepName ?? command.label,
			agent: this.agent,
			projectSession,
			ripple,
			sceneId,
			derived,
			previousSelection,
			selectionOverride,
			own: { before: scenesBefore, after: this.editor.scenes.getScenes(), external: this.external, settings: this.externalSettings },
		});
		this.redoStack = [];
		this.notifyHistory();
		this.noteLeftBehind();
		return result;
	}

	/** Says how many clips on other tracks lay under a clip that moved back on Main, and did not move with it. */
	private noteLeftBehind(): void {
		const now = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!now || this.closedOnMain.length === 0) return;
		const stayed = new Set(this.closedOnMain.flatMap((closed) => leftBehind({ ...closed, now })));
		if (stayed.size > 0) toast.info(getBrowserTranslator()("timeline.gapClosedStayed", { count: stayed.size }), { id: "close-gap" });
	}

	/**
	 * Keeps a step whose edit `apply` puts in without command-manager ripple (a committed canvas drag). The
	 * step is kept first, so a listener woken by the edit sees it, then it notes the scenes before and after,
	 * so that after another tab's change its Undo takes back only this step (as for execute).
	 */
	push({ command, apply }: { command: Command; apply: () => void }): void {
		const scenesBefore = this.editor.scenes.getScenes();
		const { external, externalSettings: settings } = this;
		const entry: CommandHistoryEntry = {
			command,
			label: this.stepName ?? command.label,
			agent: this.agent,
			projectSession: this.editor.project.getSession(),
			ripple: "off",
			sceneId: this.getActiveSceneId(),
			derived: [],
			previousSelection: this.getSelectionSnapshot(),
		};
		this.keep(entry);
		this.redoStack = [];
		apply();
		entry.own = { before: scenesBefore, after: this.editor.scenes.getScenes(), external, settings };
		this.notifyHistory();
	}

	registerReactor(reactor: () => void): void {
		this.reactors.push(reactor);
	}

	/** Another tab's change was put on the timeline: later undo and redo use the steps' own changes. */
	noteExternalChange(): void {
		this.external++;
		this.notifyHistory();
	}

	/** Another tab's project settings were shown here: later undo and redo of a step that changes settings too
	 * take back or set again only that step's own (the timeline's other steps undo as before). */
	noteExternalSettingsChange(): void {
		this.externalSettings++;
		this.notifyHistory();
	}

	/** Whether other tabs' changes came in since `entry`, so that it moves only its own changes. */
	private movesOwnOnly(entry: CommandHistoryEntry): boolean {
		const own = entry.own;
		if (!own) return false;
		return own.external !== this.external || (own.settings !== this.externalSettings && entry.command.changesProjectSettings());
	}

	/**
	 * Takes back (or redoes) only a step's own changes, when other tabs changed the timeline after it.
	 * A change someone else changed since stays as they left it, and the person is told.
	 */
	private stepByOps(entry: CommandHistoryEntry, direction: "undo" | "redo"): boolean {
		const own = entry.own;
		if (!own || !this.movesOwnOnly(entry)) return false;
		// Every save stamps a changed scene's updatedAt: not a change of this step to check or take back.
		const forward = diffScenes(own.before, own.after).filter((op) => !(op.op === "scene.set" && op.field === "updatedAt"));
		// Notes merge note by note: another writer's change to a different note stays (sync/ops.ts mergeNoteLists).
		const { scenes, conflicts, notesLost } = applyOps(this.editor.scenes.getScenes(), direction === "undo" ? invertOps(forward) : forward, { notes: "keep-current" });
		this.editor.scenes.setScenes({ scenes: scenesUpToDate(scenes) });
		// On a note someone else changed since, the fields they changed stay as they left them, as any other item's do.
		if (conflicts.length || notesLost) toast.info(getBrowserTranslator()(direction === "undo" ? "sync.undoPartial" : "sync.redoPartial"));
		return true;
	}

	/**
	 * Undoes `command` only while it is still the last step and can be undone whole: a later edit is never
	 * undone in its place, and a step another tab's changes came in after (undone by its scene changes only,
	 * see `undo`) is left to Ctrl+Z. True when it was undone.
	 */
	undoIfLast(command: Command): boolean {
		const entry = this.history.at(-1);
		if (entry?.command !== command) return false;
		if (this.movesOwnOnly(entry)) return false;
		const steps = this.history.length;
		this.undo();
		return this.history.length < steps;
	}

	/**
	 * Where `command`'s step is now: the last step and undoable whole (what `undoIfLast` takes), an
	 * earlier one, undone (Redo would bring it back), or gone from both.
	 */
	stepState(command: Command): "last" | "earlier" | "undone" | "gone" {
		const last = this.history.at(-1);
		if (last?.command === command) return this.movesOwnOnly(last) ? "earlier" : "last";
		if (this.history.some((entry) => entry.command === command)) return "earlier";
		return this.redoStack.some((entry) => entry.command === command) ? "undone" : "gone";
	}

	/** Adds a step to Undo, letting the oldest go past MAX_UNDO_STEPS. */
	private keep(entry: CommandHistoryEntry): void {
		this.history.push(entry);
		if (this.history.length > MAX_UNDO_STEPS) {
			this.history.splice(0, this.history.length - MAX_UNDO_STEPS);
			this.droppedSteps = true;
		}
		this.notifyHistory();
	}

	/** Listens for changes to the steps (Undo and Redo): what `stepState`, `canUndo` and `canRedo` say. */
	subscribe(listener: () => void): () => void {
		this.historyListeners.add(listener);
		return () => this.historyListeners.delete(listener);
	}

	private notifyHistory(): void {
		for (const listener of this.historyListeners) listener();
	}

	undo(): void {
		const entry = this.history.at(-1);
		if (!entry && this.droppedSteps) {
			toast.info(getBrowserTranslator()("history.olderStepsGone", { count: MAX_UNDO_STEPS }), { id: "history-older-steps" });
			return;
		}
		if (entry && entry.projectSession === this.editor.project.getSession() && entry.own && this.movesOwnOnly(entry)) {
			this.cancelPreview();
			this.history.pop();
			this.stepByOps(entry, "undo");
			entry.command.undoOutsideScenes();
			// The selection comes back as a whole undo brings it back (see below).
			if (entry.selectionOverride !== undefined) this.restoreOwnSelection(entry, entry.previousSelection);
			// From now on this step only ever moves its own changes.
			this.redoStack.push({ ...entry, own: { ...entry.own, external: -1, settings: -1 } });
			this.notifyHistory();
			return;
		}
		if (!entry || !this.showSceneOf({ entry, direction: "undo" })) return;
		this.cancelPreview();
		this.history.pop();
		entry.command.undo();
		this.editor.scenes.applyDerivedChanges({ changes: entry.derived, side: "before" });
		// Only restore selection for commands that explicitly changed it.
		// Commands without selection intent leave selection untouched,
		// preserving any UI-driven selection changes (clicks, box select)
		// that happened between commands. Commands that remove editor-owned
		// selection targets must declare a selection override to clear stale refs.
		if (entry.selectionOverride !== undefined) {
			this.editor.selection.restoreSnapshot({
				snapshot: entry.previousSelection,
			});
		}
		if (entry.projectSession === this.editor.project.getSession()) {
			this.redoStack.push(entry);
		}
		this.notifyHistory();
	}

	redo(): void {
		const entry = this.redoStack.at(-1);
		if (entry && entry.projectSession === this.editor.project.getSession() && entry.own && this.movesOwnOnly(entry)) {
			this.cancelPreview();
			this.redoStack.pop();
			this.stepByOps(entry, "redo");
			entry.command.redoOutsideScenes();
			// The selection the step made, as a whole redo makes it again; an Undo then brings back the one
			// from just before this redo, as after a whole redo.
			const previousSelection = this.getSelectionSnapshot();
			if (entry.selectionOverride !== undefined) this.restoreOwnSelection(entry, entry.selectionOverride);
			this.keep({ ...entry, previousSelection, own: { ...entry.own, external: -1, settings: -1 } });
			return;
		}
		if (!entry || !this.showSceneOf({ entry, direction: "redo" })) return;
		this.cancelPreview();
		this.redoStack.pop();

		const before = this.editor.scenes.getActiveSceneOrNull();
		const beforeTracks = entry.command.ripples ? (before?.tracks ?? null) : null;
		const previousSelection = this.getSelectionSnapshot();
		const redo = () => this.run(entry.command, () => entry.command.redo({ ripple: entry.ripple }));
		const result = this.withOrigin(entry.agent, redo);
		// Off the Redo list and not kept: the step is gone, which a draft's card hears.
		if (result?.changed === false) {
			this.notifyHistory();
			return;
		}
		this.applyRipple({ beforeTracks, scope: entry.ripple });
		this.followLinks({ before, command: entry.command });
		this.editor.scenes.applyDerivedChanges({ changes: entry.derived, side: "after" });
		const selectionOverride = this.applySelectionOverride(result);
		this.runReactors();
		if (entry.projectSession !== this.editor.project.getSession()) {
			this.notifyHistory();
			return;
		}

		this.keep({
			...entry,
			previousSelection,
			selectionOverride,
		});
	}

	/**
	 * Undo/redo only replay commands from the current project session. The editor switches to
	 * the scene the command ran in first. If that scene is gone and the command cannot restore
	 * it, the step is refused and history stays as it was.
	 */
	private showSceneOf({
		entry,
		direction,
	}: {
		entry: CommandHistoryEntry;
		direction: "undo" | "redo";
	}): boolean {
		if (entry.projectSession !== this.editor.project.getSession()) return false;

		const blocked = entry.command.getBlockedReason({ direction });
		if (blocked) {
			toast.error(localizeErrorDetail(blocked, getBrowserTranslator()));
			return false;
		}
		const { sceneId } = entry;
		if (sceneId === null || sceneId === this.getActiveSceneId()) return true;
		if (this.editor.scenes.getScenes().some((scene) => scene.id === sceneId)) {
			void this.editor.scenes.switchToScene({ sceneId, fromHistory: true });
			return entry.projectSession === this.editor.project.getSession();
		}
		if (entry.command.restoresScene({ sceneId, direction })) return true;
		toast.error(getBrowserTranslator()("timeline.historySceneGone", { action: getBrowserTranslator()(direction === "undo" ? "shortcuts.action.undo" : "shortcuts.action.redo") }));
		return false;
	}

	canUndo(): boolean {
		return this.history.length > 0;
	}

	/** Older steps were let go (MAX_UNDO_STEPS): Undo with none left says so, so its button stays pressable. */
	hasDroppedSteps(): boolean {
		return this.droppedSteps;
	}

	/** The name of the step Undo takes back, if it has one. */
	getUndoLabel(): StaticMessageKey | null {
		return this.history.at(-1)?.label ?? null;
	}

	/** The name of the step Redo does again, if it has one. */
	getRedoLabel(): StaticMessageKey | null {
		return this.redoStack.at(-1)?.label ?? null;
	}

	private cancelPreview(): void {
		this.editor.timeline.cancelPreviewGesture();
		this.editor.timeline.discardPreview();
	}

	canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	clear(): void {
		this.history = [];
		this.redoStack = [];
		this.droppedSteps = false;
		this.notifyHistory();
	}

	private getActiveSceneId(): string | null {
		return this.editor.scenes.getActiveSceneOrNull()?.id ?? null;
	}

	/**
	 * Restores a selection for a step moved by its own changes, leaving out what is not on the open
	 * timeline now (another tab may have removed a clip, key or mask point it held), and keys a trim put
	 * out of sight. These steps do not switch scenes: a step of another scene than the open one leaves
	 * the selection as it is.
	 */
	private restoreOwnSelection(entry: CommandHistoryEntry, snapshot: EditorSelectionSnapshot): void {
		if (entry.sceneId !== null && entry.sceneId !== this.getActiveSceneId()) return;
		const refs = [...snapshot.selectedElements, ...snapshot.selectedKeyframes, ...(snapshot.selectedMaskPoints ? [snapshot.selectedMaskPoints] : [])];
		const here = new Map(this.editor.timeline.getElementsWithTracks({ elements: refs }).map(({ track, element }) => [`${track.id}/${element.id}`, element]));
		const elementOf = (ref: { trackId: string; elementId: string }) => here.get(`${ref.trackId}/${ref.elementId}`);
		const keyShown = (ref: SelectedKeyframeRef) => {
			const element = elementOf(ref);
			const key = element && getElementKeyframes({ animations: element.animations })
				.find(({ id, propertyPath }) => id === ref.keyframeId && propertyPath === ref.propertyPath);
			return !!element && !!key && key.time >= 0 && key.time <= element.duration;
		};
		const selectedKeyframes = snapshot.selectedKeyframes.filter(keyShown);
		const anchor = snapshot.keyframeSelectionAnchor;
		const points = snapshot.selectedMaskPoints;
		const pointsElement = points ? elementOf(points) : undefined;
		const mask = pointsElement && "masks" in pointsElement ? pointsElement.masks?.find((entry) => entry.id === points!.maskId) : undefined;
		const path = mask && "path" in mask.params && Array.isArray(mask.params.path) ? mask.params.path as { id: string }[] : [];
		const pointIds = points ? points.pointIds.filter((id) => path.some((point) => point.id === id)) : [];
		this.editor.selection.restoreSnapshot({ snapshot: {
			selectedElements: snapshot.selectedElements.filter((ref) => !!elementOf(ref)),
			selectedKeyframes,
			keyframeSelectionAnchor: anchor && keyShown(anchor) ? anchor : selectedKeyframes.at(-1) ?? null,
			selectedMaskPoints: points && pointIds.length ? { ...points, pointIds } : null,
		} });
	}

	private getSelectionSnapshot(): EditorSelectionSnapshot {
		return this.editor.selection.getSnapshot();
	}

	private applySelectionOverride(
		result: CommandResult | undefined,
	): EditorSelectionSnapshot | undefined {
		if (!result?.selection) {
			return undefined;
		}
		return this.editor.selection.applySelectionPatch({
			patch: result.selection,
		});
	}

	private runReactors(): void {
		for (const reactor of this.reactors) {
			reactor();
		}
	}

	/** Ripples the active scene after a change when the caller captured its pre-edit tracks. */
	applyRipple({
		beforeTracks,
		scope,
	}: {
		beforeTracks: SceneTracks | null;
		scope: RippleScope;
	}): void {
		if (!beforeTracks || scope === "off") {
			return;
		}

		const afterTracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!afterTracks) {
			return;
		}
		if (scope === "main") {
			const closed = rippleMain({ before: beforeTracks, after: afterTracks });
			if (!closed) return;
			this.closedOnMain.push(closed);
			this.editor.timeline.updateTracks(closed.tracks);
			return;
		}
		const adjustments = computeRippleAdjustments({
			beforeTracks,
			afterTracks,
		});
		if (adjustments.length === 0) {
			return;
		}

		const tracksWithRipple = applyRippleAdjustments({
			tracks: afterTracks,
			adjustments,
		});
		this.editor.timeline.updateTracks(tracksWithRipple);
	}

	/**
	 * Carries a change to a clip over to its transition parts, captions and what is attached to it (see followClipLinks), in the
	 * active scene; `before` is that scene before the edit. A command that does not ripple has done that itself, all but
	 * the properties that follow the clip. Like ripple, it is part of the step: the command's undo restores the tracks
	 * from before both.
	 */
	followLinks({ before, command }: { before: TScene | null; command: Command }): void {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		if (!before || !scene || scene.id !== before.id) return;
		const { tracks, space } = scene;
		const links = { before: before.tracks, after: tracks };
		const followed = command.ripples ? followClipLinks({ ...links, space: space === "3d" }) : followProperties(links);
		if (followed !== tracks) this.editor.timeline.updateTracks(followed);
	}
}
