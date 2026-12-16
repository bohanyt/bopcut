import type { EditorCore } from "@/core";
import type { SelectedKeyframeRef } from "@/animation/types";
import type {
	EditorSelectionKind,
	EditorSelectionPatch,
	EditorSelectionSnapshot,
	MaskRef,
	SelectedMaskPointSelection,
} from "@/selection/editor-selection";
import type { ElementRef, SceneTracks } from "@/timeline/types";
import { getElementKeyframes } from "@/animation/keyframe-query";

/** Same refs in the same order, compared by value. */
function sameRefs<T extends object>(a: readonly T[], b: readonly T[]): boolean {
	if (a === b) return true;
	if (a.length !== b.length) return false;
	return a.every((ref, index) => {
		const other = b[index] as Record<string, unknown>;
		const entries = Object.entries(ref);
		return entries.length === Object.keys(other).length && entries.every(([key, value]) => other[key] === value);
	});
}

export class SelectionManager {
	private selectedElements: ElementRef[] = [];
	private selectedKeyframes: SelectedKeyframeRef[] = [];
	private keyframeSelectionAnchor: SelectedKeyframeRef | null = null;
	private selectedMaskPoints: SelectedMaskPointSelection | null = null;
	private recentMasks: readonly MaskRef[] = [];
	private listeners = new Set<() => void>();

	constructor(editor: EditorCore) {
		void editor;
	}

	getSelectedElements(): ElementRef[] {
		return this.selectedElements;
	}

	getSelectedKeyframes(): SelectedKeyframeRef[] {
		return this.selectedKeyframes;
	}

	getKeyframeSelectionAnchor(): SelectedKeyframeRef | null {
		return this.keyframeSelectionAnchor;
	}

	getSelectedMaskPointSelection(): SelectedMaskPointSelection | null {
		return this.selectedMaskPoints;
	}

	/** The masks worked on, the latest first (see `activeMaskOf`). Not part of the selection that Undo brings back. */
	getRecentMasks(): readonly MaskRef[] {
		return this.recentMasks;
	}

	/** Makes a mask the one being worked on. Points selected on another mask stop being selected. */
	setActiveMask({ elementId, maskId }: MaskRef): void {
		const points = this.selectedMaskPoints;
		const keepsPoints = !points || (points.elementId === elementId && points.maskId === maskId);
		if (keepsPoints && this.recentMasks[0]?.elementId === elementId && this.recentMasks[0].maskId === maskId) return;
		if (!keepsPoints) this.selectedMaskPoints = null;
		this.rememberMask({ elementId, maskId });
		this.notify();
	}

	private rememberMask({ elementId, maskId }: MaskRef): void {
		this.recentMasks = [{ elementId, maskId }, ...this.recentMasks.filter((ref) => ref.elementId !== elementId || ref.maskId !== maskId)];
	}

	/** Selected points are always of the mask being worked on. */
	private keepMaskPoints(selection: SelectedMaskPointSelection | null): void {
		this.selectedMaskPoints = selection && { ...selection, pointIds: [...selection.pointIds] };
		if (selection) this.rememberMask(selection);
	}

	getActiveSelectionKind(): EditorSelectionKind | null {
		if ((this.selectedMaskPoints?.pointIds.length ?? 0) > 0) {
			return "mask-points";
		}
		if (this.selectedKeyframes.length > 0) {
			return "keyframes";
		}
		if (this.selectedElements.length > 0) {
			return "elements";
		}
		return null;
	}

	getSnapshot(): EditorSelectionSnapshot {
		return {
			selectedElements: [...this.selectedElements],
			selectedKeyframes: [...this.selectedKeyframes],
			keyframeSelectionAnchor: this.keyframeSelectionAnchor,
			selectedMaskPoints: this.selectedMaskPoints
				? {
						...this.selectedMaskPoints,
						pointIds: [...this.selectedMaskPoints.pointIds],
					}
				: null,
		};
	}

	setSelectedElements({ elements }: { elements: ElementRef[] }): void {
		// A box drag sets the selection on every move: an unchanged one wakes no listener.
		if (
			sameRefs(this.selectedElements, elements) && this.selectedKeyframes.length === 0 &&
			this.keyframeSelectionAnchor === null && this.selectedMaskPoints === null
		) {
			return;
		}
		this.selectedElements = elements;
		this.selectedKeyframes = [];
		this.keyframeSelectionAnchor = null;
		this.selectedMaskPoints = null;
		this.notify();
	}

	setSelectedKeyframes({
		keyframes,
		anchorKeyframe,
	}: {
		keyframes: SelectedKeyframeRef[];
		anchorKeyframe?: SelectedKeyframeRef | null;
	}): void {
		const anchor = anchorKeyframe !== undefined
			? anchorKeyframe
			: keyframes.length === 0 ? null : this.keyframeSelectionAnchor;
		const sameAnchor = anchor === this.keyframeSelectionAnchor ||
			(anchor !== null && this.keyframeSelectionAnchor !== null && sameRefs([anchor], [this.keyframeSelectionAnchor]));
		if (sameRefs(this.selectedKeyframes, keyframes) && sameAnchor && this.selectedMaskPoints === null) return;
		this.selectedKeyframes = keyframes;
		if (anchorKeyframe !== undefined) {
			this.keyframeSelectionAnchor = anchorKeyframe;
		} else if (keyframes.length === 0) {
			this.keyframeSelectionAnchor = null;
		}
		this.selectedMaskPoints = null;
		this.notify();
	}

	/**
	 * Selected keys a trim put out of sight (before the clip's start or after its end) stop being
	 * selected, so dragging or deleting the selection moves or removes only keys that show.
	 */
	dropHiddenKeyframes({ tracks }: { tracks: SceneTracks }): void {
		if (this.selectedKeyframes.length === 0) return;
		const elements = new Map([...tracks.overlay, tracks.main, ...tracks.audio]
			.flatMap((track) => track.elements.map((element) => [element.id, element] as const)));
		const kept = this.selectedKeyframes.filter((ref) => {
			const element = elements.get(ref.elementId);
			const key = element && getElementKeyframes({ animations: element.animations })
				.find(({ id, propertyPath }) => id === ref.keyframeId && propertyPath === ref.propertyPath);
			return !element || !key || (key.time >= 0 && key.time <= element.duration);
		});
		if (kept.length === this.selectedKeyframes.length) return;
		const anchor = this.keyframeSelectionAnchor;
		const keptAnchor = anchor !== null && kept.some((ref) => sameRefs([ref], [anchor])) ? anchor : kept.at(-1) ?? null;
		this.setSelectedKeyframes({ keyframes: kept, anchorKeyframe: keptAnchor });
	}

	setSelectedMaskPoints({
		selection,
	}: {
		selection: SelectedMaskPointSelection | null;
	}): void {
		this.keepMaskPoints(selection && selection.pointIds.length > 0 ? selection : null);
		this.selectedKeyframes = [];
		this.keyframeSelectionAnchor = null;
		this.notify();
	}

	clearSelection(): void {
		this.selectedElements = [];
		this.selectedKeyframes = [];
		this.keyframeSelectionAnchor = null;
		this.selectedMaskPoints = null;
		this.notify();
	}

	clearKeyframeSelection(): void {
		this.selectedKeyframes = [];
		this.keyframeSelectionAnchor = null;
		this.notify();
	}

	clearMaskPointSelection(): void {
		if (!this.selectedMaskPoints) {
			return;
		}
		this.selectedMaskPoints = null;
		this.notify();
	}

	clearMostSpecificSelection(): boolean {
		const activeSelectionKind = this.getActiveSelectionKind();
		if (activeSelectionKind === "mask-points") {
			this.clearMaskPointSelection();
			return true;
		}
		if (activeSelectionKind === "keyframes") {
			this.clearKeyframeSelection();
			return true;
		}
		if (activeSelectionKind === "elements") {
			this.setSelectedElements({ elements: [] });
			return true;
		}
		return false;
	}

	applySelectionPatch({
		patch,
	}: {
		patch: EditorSelectionPatch;
	}): EditorSelectionSnapshot {
		if (patch.selectedElements !== undefined) {
			this.selectedElements = [...patch.selectedElements];
		}
		if (patch.selectedKeyframes !== undefined) {
			this.selectedKeyframes = [...patch.selectedKeyframes];
		}
		if (patch.keyframeSelectionAnchor !== undefined) {
			this.keyframeSelectionAnchor = patch.keyframeSelectionAnchor;
		}
		if (patch.selectedMaskPoints !== undefined) {
			this.keepMaskPoints(patch.selectedMaskPoints);
		}
		this.notify();
		return this.getSnapshot();
	}

	restoreSnapshot({ snapshot }: { snapshot: EditorSelectionSnapshot }): void {
		this.selectedElements = [...snapshot.selectedElements];
		this.selectedKeyframes = [...snapshot.selectedKeyframes];
		this.keyframeSelectionAnchor = snapshot.keyframeSelectionAnchor;
		this.keepMaskPoints(snapshot.selectedMaskPoints);
		this.notify();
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
}
