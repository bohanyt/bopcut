import type {
	MouseEvent as ReactMouseEvent,
	PointerEvent as ReactPointerEvent,
} from "react";
import type { MediaAsset } from "@/media/types";
import { finishFocusedField } from "@/utils/browser";
import type { PreviewPointerCapture } from "@/preview/pointer-capture";
import type { PreviewGesture, TimelineManager } from "@/core/managers/timeline-manager";
import { getShownElements } from "@/preview/compound-bounds";
import type { ElementWithBounds } from "@/preview/element-bounds";
import {
	getHitElements,
	hitTest,
	pointInRotatedRect,
	resolvePreferredHit,
} from "@/preview/hit-test";
import { boxOf, ndcToCanvas, type PoseSession, poseGesturePatch, startPoseSession, takesPress } from "@/preview/pose-gesture";
import { usePoseStore } from "@/model3d/pose-store";
import {
	SNAP_THRESHOLD_SCREEN_PIXELS,
	snapPosition,
	type SnapLine,
} from "@/preview/preview-snap";
import type { TCanvasSize } from "@/project/types";
import {
	buildTransformGesturePatch,
	captureTransformGestureTarget,
	isPlacedElement,
	middleAt,
	type PlacedElement,
	type TransformGestureTarget,
} from "@/preview/transform-gesture";
import { isController } from "@/attach/controller";
import { withoutCarried } from "@/attach/follow";
import { markedControllers } from "@/attach/targets";
import { asMark } from "@/preview/controller-marks";
import { templateTextAt, type TextInside } from "@/preview/template-text";
import { fillByPerson } from "@/templates/fields";
import { isLockedElement } from "@/timeline/lock";
import type {
	ElementRef,
	SceneTracks,
	TextElement,
	TimelineElement,
	TimelineTrack,
	TScene,
} from "@/timeline";

const MIN_DRAG_DISTANCE = 0.5;
const PRIMARY_POINTER_BUTTON = 0;

type Point = { readonly x: number; readonly y: number };

interface CapturedPointerState {
	readonly pointerId: number;
	readonly releasePointer: () => void;
}

interface PendingGesture extends CapturedPointerState {
	readonly kind: "pending";
	readonly origin: Point;
	readonly timelineTime: number;
	readonly topmostHit: ElementWithBounds | null;
	readonly selectedHit: ElementWithBounds | null;
	readonly selectedElements: readonly ElementRef[];
}

interface DragElementSnapshot {
	readonly trackId: string;
	readonly elementId: string;
	readonly target: TransformGestureTarget;
	/** It is attached to another clip of the drag, and moves along with that one. */
	readonly isCarried: boolean;
}

interface DraggingGesture extends CapturedPointerState {
	readonly kind: "dragging";
	readonly origin: Point;
	readonly bounds: {
		readonly width: number;
		readonly height: number;
		readonly rotation: number;
	};
	/** From the first element's place to the middle of that box. */
	readonly middle: Point;
	readonly elements: readonly DragElementSnapshot[];
}

/** Turning a part of a posed 3D model (see pose-gesture). */
interface PosingGesture extends CapturedPointerState {
	readonly kind: "posing";
	readonly session: PoseSession;
	/** The pointer has moved: a drag, no longer a click. */
	readonly isTurning?: boolean;
}

type GestureSession =
	| { readonly kind: "idle" }
	| PendingGesture
	| DraggingGesture
	| PosingGesture;

const IDLE_GESTURE: GestureSession = { kind: "idle" };

export interface EditingTextState {
	readonly trackId: string;
	readonly elementId: string;
	readonly element: TextElement;
	/** It is inside that clip, a field of a template: what is typed fills that in. */
	readonly field?: { readonly sceneId: string; readonly id: string; readonly inside: TextInside };
}

export interface PreviewViewportAdapter {
	pointerCapture: PreviewPointerCapture;
	screenToCanvas: ({
		clientX,
		clientY,
	}: {
		clientX: number;
		clientY: number;
	}) => Point | null;
	screenPixelsToLogicalThreshold: ({
		screenPixels,
	}: {
		screenPixels: number;
	}) => Point;
}

export interface InputAdapter {
	isShiftHeld: () => boolean;
}

export interface SceneReader {
	/** Whether the open scene is a 3D one: what is shown is not where a flat canvas has it, so the Scene3dController picks there. */
	isSpace?: () => boolean;
	getTracks: () => SceneTracks;
	/** All of the project, for what compound clips show. */
	getScenes: () => readonly TScene[];
	/** Opens a compound clip. */
	openCompound: (clip: ElementRef) => void;
	getCurrentTime: () => number;
	getMediaAssets: () => MediaAsset[];
	getCanvasSize: () => TCanvasSize;
}

export interface SelectionApi {
	getSelected: () => readonly ElementRef[];
	setSelected: (elements: readonly ElementRef[]) => void;
	clearSelection: () => void;
}

export interface TimelinePreviewUpdate {
	readonly trackId: string;
	readonly elementId: string;
	readonly updates: Partial<TimelineElement>;
}

export interface TimelineOps {
	getElementsWithTracks: ({
		elements,
	}: {
		elements: readonly ElementRef[];
	}) => Array<{ track: TimelineTrack; element: TimelineElement }>;
	previewElements: (updates: readonly TimelinePreviewUpdate[], options?: { replace: boolean }) => void;
	previewTemplates: TimelineManager["previewTemplates"];
	commitPreview: () => void;
	beginPreviewGesture: TimelineManager["beginPreviewGesture"];
}

export interface PlaybackApi {
	getIsPlaying: () => boolean;
	pause: () => void;
	subscribe: (listener: () => void) => () => void;
}

export interface PreviewOptions {
	isMaskMode: () => boolean;
	onSnapLinesChange?: (lines: SnapLine[]) => void;
}

export interface PreviewInteractionDeps {
	viewport: PreviewViewportAdapter;
	input: InputAdapter;
	scene: SceneReader;
	selection: SelectionApi;
	timeline: TimelineOps;
	playback: PlaybackApi;
	preview: PreviewOptions;
}

export interface PreviewInteractionDepsRef {
	readonly current: PreviewInteractionDeps;
}

function isSameElementRef({
	left,
	right,
}: {
	left: ElementRef;
	right: ElementRef;
}): boolean {
	return left.trackId === right.trackId && left.elementId === right.elementId;
}

function buildDragSelection({
	selectedElements,
	dragTarget,
}: {
	selectedElements: readonly ElementRef[];
	dragTarget: ElementWithBounds;
}): ElementRef[] {
	const dragTargetRef = {
		trackId: dragTarget.trackId,
		elementId: dragTarget.elementId,
	};

	if (
		!selectedElements.some((selectedElement) =>
			isSameElementRef({ left: selectedElement, right: dragTargetRef }),
		)
	) {
		return [dragTargetRef];
	}

	return [
		dragTargetRef,
		...selectedElements.filter(
			(selectedElement) =>
				!isSameElementRef({ left: selectedElement, right: dragTargetRef }),
		),
	];
}

/** A press that moves less than this, in screen pixels, is a click on a part, as in a 3D scene. */
const POSE_SLOP = 3;

/** The upright box around a clip's own, which may be turned. */
const boundsBox = (bounds: ElementWithBounds["bounds"], frame: { width: number; height: number }) => boxOf([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ndcToCanvas({ x, y }, bounds)), frame);

function movedPastDragThreshold({
	current,
	origin,
}: {
	current: Point;
	origin: Point;
}): boolean {
	return (
		Math.abs(current.x - origin.x) > MIN_DRAG_DISTANCE ||
		Math.abs(current.y - origin.y) > MIN_DRAG_DISTANCE
	);
}

function toDragElementSnapshots({
	elementsWithTracks,
	timelineTime,
	tracks,
}: {
	elementsWithTracks: Array<{ track: TimelineTrack; element: TimelineElement }>;
	timelineTime: number;
	tracks: SceneTracks;
}): DragElementSnapshot[] {
	const isShown = (value: {
		track: TimelineTrack;
		element: TimelineElement;
	}): value is { track: TimelineTrack; element: PlacedElement } =>
		isPlacedElement(value.element) && !value.element.hidden &&
		!("hidden" in value.track && value.track.hidden);

	const shown = elementsWithTracks.filter(isShown)
		.map(({ track, element }) => ({ trackId: track.id, elementId: element.id, element }));
	const moved = new Set(withoutCarried(shown, tracks));
	return shown.map((entry) => ({
		trackId: entry.trackId,
		elementId: entry.elementId,
		target: captureTransformGestureTarget({ element: entry.element, timelineTime, tracks }),
		isCarried: !moved.has(entry),
	}));
}

export class PreviewInteractionController {
	private readonly depsRef: PreviewInteractionDepsRef;
	private readonly subscribers = new Set<() => void>();

	private gesture: GestureSession = IDLE_GESTURE;
	private gestureOwner: PreviewGesture | null = null;
	private editingTextState: EditingTextState | null = null;
	/** Where the playhead was when the typing began. */
	private editingTextAt: number | null = null;
	private memberId: string | null = null;
	private wasPlaying: boolean;
	private unsubscribePlayback: (() => void) | null = null;

	constructor({ depsRef }: { depsRef: PreviewInteractionDepsRef }) {
		this.depsRef = depsRef;
		this.wasPlaying = this.deps.playback.getIsPlaying();

		this.onDoubleClick = this.onDoubleClick.bind(this);
		this.onPointerDown = this.onPointerDown.bind(this);
		this.onPointerMove = this.onPointerMove.bind(this);
		this.onPointerUp = this.onPointerUp.bind(this);
		this.commitTextEdit = this.commitTextEdit.bind(this);
		this.editText = this.editText.bind(this);
		this.previewTextEdit = this.previewTextEdit.bind(this);
		this.handlePlaybackChange = this.handlePlaybackChange.bind(this);

		this.unsubscribePlayback = this.deps.playback.subscribe(
			this.handlePlaybackChange,
		);
	}

	private get deps(): PreviewInteractionDeps {
		return this.depsRef.current;
	}

	get editingText(): EditingTextState | null {
		return this.editingTextState;
	}

	subscribe({ listener }: { listener: () => void }): () => void {
		this.subscribers.add(listener);
		return () => this.subscribers.delete(listener);
	}

	destroy(): void {
		this.unsubscribePlayback?.();
		this.unsubscribePlayback = null;
		this.subscribers.clear();
		this.cancel();
	}

	cancel(): void {
		this.memberId = null;
		this.gestureOwner?.cancel();
	}

	private startGesture(): void {
		this.gestureOwner = this.deps.timeline.beginPreviewGesture(() => {
			this.gestureOwner = null;
			this.editingTextState = null;
			this.endPointerGesture();
			this.notify();
		});
	}

	private endPointerGesture(): void {
		const gesture = this.gesture;
		this.gesture = IDLE_GESTURE;
		if (gesture.kind === "idle") return;
		this.clearSnapLines();
		gesture.releasePointer();
	}

	private finishGesture(): void {
		this.gestureOwner?.finish();
		this.gestureOwner = null;
		this.endPointerGesture();
	}

	previewTextEdit(content: string): void {
		if (!this.editingTextState) return;
		const { trackId, elementId, field } = this.editingTextState;
		if (field) {
			this.deps.timeline.previewTemplates({ sceneIds: [field.sceneId], change: (scene) => fillByPerson(scene, { [field.id]: content }) });
			return;
		}
		this.deps.timeline.previewElements([
			{ trackId, elementId, updates: { params: { content } } },
		]);
	}

	/** The typed text stays, as one Undo step; unchanged text makes none. */
	commitTextEdit(): void {
		if (!this.editingTextState) return;

		this.editingTextState = null;
		this.finishGesture();
		this.deps.timeline.commitPreview();
		this.notify();
	}

	onDoubleClick({ clientX, clientY }: ReactMouseEvent): void {
		if (
			this.gestureOwner ||
			this.deps.viewport.pointerCapture.isActive ||
			this.deps.preview.isMaskMode()
		) return;

		const startPos = this.deps.viewport.screenToCanvas({
			clientX,
			clientY,
		});
		if (!startPos) return;

		const hit = hitTest({
			canvasX: startPos.x,
			canvasY: startPos.y,
			// A controller has nothing to open: what it lies on has.
			elementsWithBounds: this.getVisibleElementsWithBounds().filter(({ element }) => !isController(element)),
		});

		if (!hit) return;
		if (hit.element.groupId && this.memberId !== hit.elementId) {
			this.memberId = hit.elementId;
			this.deps.selection.setSelected([
				{ trackId: hit.trackId, elementId: hit.elementId },
			]);
			return;
		}
		if (hit.element.type === "compound") {
			const clip = { trackId: hit.trackId, elementId: hit.elementId };
			const text = this.templateText(clip, startPos);
			// The field stays over the letters of this moment.
			if (text && this.deps.playback.getIsPlaying()) this.deps.playback.pause();
			if (text) this.editText({ ...clip, element: text.element, field: { sceneId: text.sceneId, id: text.fieldId, inside: text.inside } });
			else this.deps.scene.openCompound(clip);
			return;
		}
		if (hit.element.type !== "text") return;
		this.editText({ trackId: hit.trackId, elementId: hit.elementId, element: hit.element });
	}

	/** The text of a template at a point, when it can be typed in. */
	private templateText(clip: ElementRef, at: Point) {
		const { scene } = this.deps;
		const tracks = scene.getTracks();
		const track = [...tracks.overlay, tracks.main].find(({ id }) => id === clip.trackId);
		const element = track?.elements.find(({ id }) => id === clip.elementId);
		if (!track || !element || isLockedElement(track, element)) return null;
		return templateTextAt({
			clip, at, tracks, currentTime: scene.getCurrentTime(),
			canvasSize: scene.getCanvasSize(), mediaAssets: scene.getMediaAssets(), scenes: scene.getScenes(),
		});
	}

	/** Starts typing in a text clip on the canvas, or in a text of a template. */
	editText(text: EditingTextState): void {
		this.startGesture();
		this.editingTextState = text;
		this.editingTextAt = this.deps.scene.getCurrentTime();
		this.notify();
	}

	onPointerDown({
		clientX,
		clientY,
		currentTarget,
		pointerId,
		button,
	}: ReactPointerEvent): void {
		if (this.gestureOwner) return;
		if (this.deps.viewport.pointerCapture.isActive) return;
		if (this.deps.preview.isMaskMode()) return;
		if (button !== PRIMARY_POINTER_BUTTON) return;

		finishFocusedField(currentTarget);
		const startPos = this.deps.viewport.screenToCanvas({
			clientX,
			clientY,
		});
		if (!startPos) return;

		if (this.beginPose({ currentTarget, pointerId, point: startPos })) return;

		const at = { canvasX: startPos.x, canvasY: startPos.y };
		const shown = this.getVisibleElementsWithBounds();
		const hits = getHitElements({ ...at, elementsWithBounds: shown });
		const selectedElements = this.deps.selection.getSelected();
		// A selected clip with gaps is dragged by its whole box; a click in a gap goes to what is seen there.
		const whole = shown.flatMap(({ draws, ...entry }) => (draws && selectedElements.some(({ elementId }) => elementId === entry.elementId) ? [entry] : []));

		const releasePointer = this.deps.viewport.pointerCapture.tryCapture(
			{ currentTarget, pointerId },
			() => this.cancel(),
		);
		if (!releasePointer) return;
		this.startGesture();
		this.gesture = {
			kind: "pending",
			origin: startPos,
			timelineTime: this.deps.scene.getCurrentTime(),
			pointerId,
			releasePointer,
			topmostHit: hits[0] ?? null,
			// A controller's mark is a handle: a drag from it moves that, not the selected clip under it.
			selectedHit: hits[0] && isController(hits[0].element) && !selectedElements.some(({ elementId }) => elementId === hits[0].elementId) ? null : resolvePreferredHit({
				hits: [...hits, ...getHitElements({ ...at, elementsWithBounds: whole })],
				preferredElements: [...selectedElements],
			}),
			selectedElements,
		};
	}

	onPointerMove({ clientX, clientY, pointerId }: ReactPointerEvent): void {
		if (this.gesture.kind === "idle" || this.gesture.pointerId !== pointerId) return;
		const currentPos = this.deps.viewport.screenToCanvas({
			clientX,
			clientY,
		});
		if (!currentPos) return;

		if (this.gesture.kind === "posing") {
			const { session } = this.gesture;
			const slop = this.deps.viewport.screenPixelsToLogicalThreshold({ screenPixels: POSE_SLOP });
			if (!this.gesture.isTurning && Math.abs(currentPos.x - session.origin.x) <= slop.x && Math.abs(currentPos.y - session.origin.y) <= slop.y) return;
			this.gesture = { ...this.gesture, isTurning: true };
			this.deps.timeline.previewElements(
				[{ trackId: session.trackId, elementId: session.elementId, updates: poseGesturePatch(session, currentPos, { trackball: this.deps.input.isShiftHeld() }) }],
				{ replace: true },
			);
			return;
		}

		if (this.gesture.kind === "pending") {
			const pending = this.gesture;
			if (
				!movedPastDragThreshold({
					current: currentPos,
					origin: pending.origin,
				})
			) {
				this.clearSnapLines();
				return;
			}

			this.beginDragFromPending({ pending });
		}

		if (this.gesture.kind !== "dragging") return;

		this.updateDragPreview({
			drag: this.gesture,
			currentPos,
		});
	}

	onPointerUp({ type, pointerId }: ReactPointerEvent): void {
		if (this.gesture.kind === "idle" || this.gesture.pointerId !== pointerId) return;
		if (type === "pointercancel" || type === "lostpointercapture") {
			this.cancel();
			return;
		}
		if (this.gesture.kind === "posing" && !this.gesture.isTurning && this.gesture.session.under) usePoseStore.getState().setPart(this.gesture.session.under);
		if (this.gesture.kind === "dragging" || this.gesture.kind === "posing") {
			this.finishGesture();
			this.deps.timeline.commitPreview();
			this.notify();
			return;
		}

		const clickTarget = this.gesture.topmostHit;
		this.finishGesture();
		if (!clickTarget) {
			this.memberId = null;
			this.deps.selection.clearSelection();
		} else {
			if (this.memberId !== clickTarget.elementId) this.memberId = null;
			this.deps.selection.setSelected(this.groupSelection(clickTarget));
		}
	}

	private groupSelection(hit: ElementWithBounds): ElementRef[] {
		const groupId = hit.element.groupId;
		if (!groupId || this.memberId === hit.elementId)
			return [{ trackId: hit.trackId, elementId: hit.elementId }];
		const tracks = this.deps.scene.getTracks();
		return [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track) =>
			track.elements
				.filter((element) => element.groupId === groupId)
				.map((element) => ({ trackId: track.id, elementId: element.id })),
		);
	}

	private notify(): void {
		for (const listener of this.subscribers) listener();
	}

	private clearSnapLines(): void {
		this.deps.preview.onSnapLinesChange?.([]);
	}

	/**
	 * In pose mode, a press on the posed model clip starts turning the part under the pointer (or the part
	 * already chosen). Answers whether it did; otherwise the press goes on as usual.
	 */
	private beginPose({ currentTarget, pointerId, point }: { currentTarget: EventTarget & Element; pointerId: number; point: Point }): boolean {
		const pose = usePoseStore.getState();
		if (!pose.elementId) return false;
		const target = this.getVisibleElementsWithBounds().find(({ elementId }) => elementId === pose.elementId);
		if (!target || !pointInRotatedRect({ px: point.x, py: point.y, ...target.bounds })) return false;
		const hits = getHitElements({ canvasX: point.x, canvasY: point.y, elementsWithBounds: this.getVisibleElementsWithBounds() });
		const frame = this.deps.scene.getCanvasSize();
		const box = boundsBox(target.bounds, frame);
		if (hits.slice(0, Math.max(0, hits.findIndex(({ elementId }) => elementId === target.elementId))).some((front) => takesPress(boundsBox(front.bounds, frame), box))) return false;
		const mediaId = (target.element as { mediaId?: string }).mediaId;
		const session = startPoseSession({
			trackId: target.trackId, element: target.element, bounds: target.bounds, point,
			timelineTime: this.deps.scene.getCurrentTime(),
			mediaAsset: this.deps.scene.getMediaAssets().find(({ id }) => id === mediaId),
			canvasSize: this.deps.scene.getCanvasSize(), fallbackPart: pose.part, isChosen: pose.isChosen,
		});
		if (!session) return false;
		if (session.part !== pose.part) pose.setPart(session.part);
		const releasePointer = this.deps.viewport.pointerCapture.tryCapture({ currentTarget, pointerId }, () => this.cancel());
		if (!releasePointer) return false;
		this.startGesture();
		this.gesture = { kind: "posing", pointerId, releasePointer, session };
		return true;
	}

	private getVisibleElementsWithBounds(): ElementWithBounds[] {
		if (this.deps.scene.isSpace?.()) return [];
		const tracks = this.deps.scene.getTracks();
		const currentTime = this.deps.scene.getCurrentTime();
		const shown = getShownElements({
			tracks,
			currentTime,
			canvasSize: this.deps.scene.getCanvasSize(),
			mediaAssets: this.deps.scene.getMediaAssets(),
			scenes: this.deps.scene.getScenes(),
		});
		if (!shown.some(({ element }) => isController(element))) return shown;
		// A controller shows nothing: a selected one is taken by its box, one with a mark by that, and a click goes through the others.
		const selected = this.deps.selection.getSelected().map(({ elementId }) => elementId);
		const marked = new Set(markedControllers({ tracks, selected, time: currentTime }).map(({ elementId }) => elementId));
		const taken = shown.filter(({ element, elementId }) => !isController(element) || selected.includes(elementId));
		const marks = shown.filter(({ elementId }) => marked.has(elementId) && !selected.includes(elementId));
		return [...taken, ...marks.map((entry) => asMark(entry, this.deps.viewport.screenPixelsToLogicalThreshold))];
	}

	private handlePlaybackChange(): void {
		const isPlaying = this.deps.playback.getIsPlaying();
		// A click on the timeline moves the playhead and leaves the focus where it was: the field would stay open over another moment.
		const moved = this.editingTextAt !== null && this.deps.scene.getCurrentTime() !== this.editingTextAt;
		if (((isPlaying && !this.wasPlaying) || moved) && this.editingTextState) {
			this.commitTextEdit();
		}
		this.wasPlaying = isPlaying;
	}

	private beginDragFromPending({ pending }: { pending: PendingGesture }): void {
		const dragTarget = pending.selectedHit ?? pending.topmostHit;
		if (!dragTarget) {
			this.finishGesture();
			return;
		}

		const dragSelection = pending.selectedHit
			? buildDragSelection({
					selectedElements: pending.selectedElements,
					dragTarget,
				})
			: this.groupSelection(dragTarget);
		const draggableElements = toDragElementSnapshots({
			timelineTime: pending.timelineTime,
			tracks: this.deps.scene.getTracks(),
			elementsWithTracks: this.deps.timeline.getElementsWithTracks({
				elements: dragSelection,
			}),
		});

		if (draggableElements.length === 0) {
			this.finishGesture();
			return;
		}
		// Snapping moves the first element and keeps the dragged element's size: put that one first.
		const leader = draggableElements.findIndex(({ trackId, elementId }) =>
			trackId === dragTarget.trackId && elementId === dragTarget.elementId);
		if (leader > 0) draggableElements.unshift(...draggableElements.splice(leader, 1));

		if (pending.selectedHit === null) {
			this.deps.selection.setSelected(dragSelection);
		}

		this.gesture = {
			kind: "dragging",
			origin: pending.origin,
			pointerId: pending.pointerId,
			releasePointer: pending.releasePointer,
			bounds: {
				width: dragTarget.bounds.width,
				height: dragTarget.bounds.height,
				rotation: dragTarget.bounds.rotation,
			},
			middle: dragTarget.middle ? middleAt(dragTarget.middle, draggableElements[0].target.transform) : { x: 0, y: 0 },
			elements: draggableElements,
		};
		this.notify();
	}

	private updateDragPreview({
		drag,
		currentPos,
	}: {
		drag: DraggingGesture;
		currentPos: Point;
	}): void {
		const firstElement = drag.elements[0];
		if (!firstElement) return;
		const { position } = firstElement.target.transform;

		const deltaX = currentPos.x - drag.origin.x;
		const deltaY = currentPos.y - drag.origin.y;

		// Where the middle of its box goes.
		const proposedPosition = {
			x: position.x + drag.middle.x + deltaX,
			y: position.y + drag.middle.y + deltaY,
		};

		const shouldSnap = !this.deps.input.isShiftHeld();
		const snapThreshold = this.deps.viewport.screenPixelsToLogicalThreshold({
			screenPixels: SNAP_THRESHOLD_SCREEN_PIXELS,
		});
		const { snappedPosition, activeLines } = shouldSnap
			? snapPosition({
					proposedPosition,
					canvasSize: this.deps.scene.getCanvasSize(),
					elementSize: drag.bounds,
					rotation: drag.bounds.rotation,
					snapThreshold,
				})
			: {
					snappedPosition: proposedPosition,
					activeLines: [] as SnapLine[],
				};

		this.deps.preview.onSnapLinesChange?.(activeLines);

		const deltaSnappedX = snappedPosition.x - drag.middle.x - position.x;
		const deltaSnappedY = snappedPosition.y - drag.middle.y - position.y;

		this.deps.timeline.previewElements(
			drag.elements.filter(({ isCarried }) => !isCarried).map(({ trackId, elementId, target }) => ({
				trackId,
				elementId,
				updates: buildTransformGesturePatch({
					target,
					values: {
						"transform.positionX": target.transform.position.x + deltaSnappedX,
						"transform.positionY": target.transform.position.y + deltaSnappedY,
					},
				}),
			})),
			{ replace: true },
		);
	}
}
