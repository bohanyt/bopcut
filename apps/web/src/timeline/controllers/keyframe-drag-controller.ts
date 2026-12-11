import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { PreviewGesture, TimelineManager } from "@/core/managers/timeline-manager";
import type { FrameRate } from "opencut-wasm";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import {
	addMediaTime,
	type MediaTime,
	mediaTime,
	roundFrameTime,
	snapSeekMediaTime,
	subMediaTime,
	TICKS_PER_SECOND,
	ZERO_MEDIA_TIME,
} from "@/wasm";
import { TIMELINE_DRAG_THRESHOLD_PX } from "@/timeline/components/interaction";
import { timelineTimeToSnappedPixels } from "@/timeline";
import { getKeyframeById } from "@/animation";
import { RetimeKeyframesCommand } from "@/commands/timeline/element/keyframes/retime-keyframe";
import type { SelectedKeyframeRef } from "@/animation/types";
import type { TimelineElement } from "@/timeline";
import { beginTimelineGesture } from "@/timeline/gesture-state";
import { startEdgeScrollDrag } from "@/timeline/edge-scroll-drag";
import { listenForTimelineMouseDrag, touchPointerId } from "./mouse-drag";
import type { Command } from "@/commands/base-command";
import { finishFocusedField } from "@/utils/browser";

// --- Session ---

/** The timeline's tracks area a drag scrolls, and the timeline time under the pointer at the press. */
interface DragView {
	viewport: Element;
	viewportLeft: number;
	seconds: number;
}

interface PendingSession {
	kind: "pending";
	keyframeRefs: SelectedKeyframeRef[];
	grabbedKeyframeRef: SelectedKeyframeRef;
	startMouseX: number;
	pointerX: number;
	view: DragView | null;
}

interface ActiveSession {
	kind: "active";
	keyframeRefs: SelectedKeyframeRef[];
	startMouseX: number;
	pointerX: number;
	view: DragView | null;
	anchorTimelineTime: MediaTime;
	deltaTicks: number;
	minDeltaTicks: number;
	maxDeltaTicks: number;
}

type Session = { kind: "idle" } | PendingSession | ActiveSession;

// --- Public state ---

export interface KeyframeDragState {
	isDragging: boolean;
	draggingKeyframeIds: Set<string>;
	deltaTicks: number;
}

const IDLE_DRAG_STATE: KeyframeDragState = {
	isDragging: false,
	draggingKeyframeIds: new Set(),
	deltaTicks: 0,
};

// --- Config ---

export interface KeyframeDragConfig {
	zoomLevel: number;
	getFps: () => FrameRate | null;
	element: TimelineElement;
	displayedStartTime: MediaTime;
	selectedKeyframes: SelectedKeyframeRef[];
	isKeyframeSelected: (args: { keyframe: SelectedKeyframeRef }) => boolean;
	setKeyframeSelection: (args: { keyframes: SelectedKeyframeRef[] }) => void;
	toggleKeyframeSelection: (args: {
		keyframes: SelectedKeyframeRef[];
		isMultiKey: boolean;
	}) => void;
	selectKeyframeRange: (args: {
		orderedKeyframes: SelectedKeyframeRef[];
		targetKeyframes: SelectedKeyframeRef[];
		isAdditive: boolean;
	}) => void;
	executeCommand: (command: Command) => void;
	/** True (after telling the person) when the clip is locked: its keyframes stay put, the press only selects. */
	refuseDrag?: () => boolean;
	beginPreviewGesture: TimelineManager["beginPreviewGesture"];
	seek: (args: { time: MediaTime }) => void;
	getTotalDuration: () => MediaTime;
}

export interface KeyframeDragConfigRef {
	readonly current: KeyframeDragConfig;
}

// --- Controller ---

export class KeyframeDragController {
	private session: Session = { kind: "idle" };
	// Persists through mouseup so the click handler can detect drag vs click
	private mouseDownX: number | null = null;
	private gestureOwner: PreviewGesture | null = null;
	private canceledMouseDown = false;
	private endGesture: (() => void) | null = null;
	private readonly subscribers = new Set<() => void>();
	private readonly configRef: KeyframeDragConfigRef;

	constructor(deps: { configRef: KeyframeDragConfigRef }) {
		this.configRef = deps.configRef;
		this.onKeyframeMouseDown = this.onKeyframeMouseDown.bind(this);
		this.onKeyframeClick = this.onKeyframeClick.bind(this);
		this.getVisualOffsetPx = this.getVisualOffsetPx.bind(this);
		this.handleMouseMove = this.handleMouseMove.bind(this);
		this.handleMouseUp = this.handleMouseUp.bind(this);
	}

	private get config(): KeyframeDragConfig {
		return this.configRef.current;
	}

	get keyframeDragState(): KeyframeDragState {
		if (this.session.kind !== "active") return IDLE_DRAG_STATE;
		return {
			isDragging: true,
			draggingKeyframeIds: new Set(
				this.session.keyframeRefs.map((kf) => kf.keyframeId),
			),
			deltaTicks: this.session.deltaTicks,
		};
	}

	subscribe(fn: () => void): () => void {
		this.subscribers.add(fn);
		return () => this.subscribers.delete(fn);
	}

	destroy(): void {
		this.subscribers.clear();
		this.gestureOwner?.cancel();
		this.endGesture?.();
		this.endGesture = null;
	}

	onKeyframeMouseDown({
		event,
		keyframes,
	}: {
		event: ReactMouseEvent | ReactPointerEvent;
		keyframes: SelectedKeyframeRef[];
	}): void {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();

		finishFocusedField(event.currentTarget);
		this.gestureOwner = this.config.beginPreviewGesture(() => {
			this.canceledMouseDown = true;
			this.finishSession();
		});
		// From the press, not the drag threshold: a draft applied in between would be lost on release.
		this.endGesture ??= beginTimelineGesture();
		this.canceledMouseDown = false;
		this.mouseDownX = event.clientX;

		const anySelected = keyframes.some((kf) =>
			this.config.isKeyframeSelected({ keyframe: kf }),
		);
		const isModifierKey = event.shiftKey || event.metaKey || event.ctrlKey;

		if (!anySelected && !isModifierKey) {
			this.config.setKeyframeSelection({ keyframes });
		}

		this.session = {
			kind: "pending",
			keyframeRefs: (anySelected ? this.config.selectedKeyframes : keyframes)
				.filter((ref) => ref.elementId === this.config.element.id),
			grabbedKeyframeRef: keyframes[0],
			startMouseX: event.clientX,
			pointerX: event.clientX,
			view: this.pressView({ target: event.currentTarget, clientX: event.clientX }),
		};
		// A finger or pen press drags with that pointer; a mouse press with the mouse.
		this.activate("pointerId" in event ? touchPointerId(event) : undefined);
		this.notify();
	}

	onKeyframeClick({
		event,
		keyframes,
		orderedKeyframes,
		indicatorTime,
	}: {
		event: ReactMouseEvent;
		keyframes: SelectedKeyframeRef[];
		orderedKeyframes: SelectedKeyframeRef[];
		indicatorTime: MediaTime;
	}): void {
		event.stopPropagation();

		const wasDrag = this.canceledMouseDown ||
			(this.mouseDownX !== null &&
				Math.abs(event.clientX - this.mouseDownX) > TIMELINE_DRAG_THRESHOLD_PX);
		this.canceledMouseDown = false;
		this.mouseDownX = null;

		if (wasDrag) return;

		const { displayedStartTime, getFps, getTotalDuration, seek } = this.config;
		const fps = getFps();
		const absoluteIndicatorTime = addMediaTime({
			a: displayedStartTime,
			b: indicatorTime,
		});
		const seekTime =
			fps != null
				? snapSeekMediaTime({
						time: absoluteIndicatorTime,
						duration: getTotalDuration(),
						fps,
					})
				: absoluteIndicatorTime;
		seek({ time: seekTime });

		if (event.shiftKey) {
			this.config.selectKeyframeRange({
				orderedKeyframes,
				targetKeyframes: keyframes,
				isAdditive: event.metaKey || event.ctrlKey,
			});
			return;
		}

		this.config.toggleKeyframeSelection({
			keyframes,
			isMultiKey: event.metaKey || event.ctrlKey,
		});
	}

	getVisualOffsetPx({
		indicatorTime,
		indicatorOffsetPx,
		isBeingDragged,
		displayedStartTime,
		elementLeft,
	}: {
		indicatorTime: MediaTime;
		indicatorOffsetPx: number;
		isBeingDragged: boolean;
		displayedStartTime: MediaTime;
		elementLeft: number;
	}): number {
		if (!isBeingDragged || this.session.kind !== "active")
			return indicatorOffsetPx;
		const shiftedTime = addMediaTime({
			a: indicatorTime,
			b: mediaTime({ ticks: this.session.deltaTicks }),
		});
		return (
			timelineTimeToSnappedPixels({
				time: addMediaTime({ a: displayedStartTime, b: shiftedTime }),
				zoomLevel: this.config.zoomLevel,
			}) - elementLeft
		);
	}

	private activate(pointerId?: number): void {
		this.stopListening = listenForTimelineMouseDrag({
			onMove: this.handleMouseMove,
			onRelease: this.handleMouseUp,
			onCancel: () => this.gestureOwner?.cancel(),
			pointerId,
		});
	}

	private stopListening?: () => void;
	private stopFollowing?: () => void;

	private deactivate(): void {
		this.stopListening?.();
		this.stopListening = undefined;
		this.stopFollowing?.();
		this.stopFollowing = undefined;
	}

	private pixelsPerSecond(): number {
		return BASE_TIMELINE_PIXELS_PER_SECOND * this.config.zoomLevel;
	}

	/** The tracks area the pressed keyframe is in (it scrolls during the drag), and the time under the press. */
	private pressView({ target, clientX }: { target: EventTarget | null; clientX: number }): DragView | null {
		const viewport = target && "closest" in target && typeof target.closest === "function"
			? (target as Element).closest("[data-timeline-tracks]")
			: null;
		if (!viewport) return null;
		const viewportLeft = viewport.getBoundingClientRect().left;
		return { viewport, viewportLeft, seconds: (clientX - viewportLeft + viewport.scrollLeft) / this.pixelsPerSecond() };
	}

	/**
	 * Seconds the pointer moved along the timeline: from the time under it at the press to the time under it
	 * now, so the timeline scrolling under a still pointer (at its edges, or a wheel) moves the keyframes too.
	 */
	private dragSeconds(session: ActiveSession): number {
		const { view } = session;
		if (!view) return (session.pointerX - session.startMouseX) / this.pixelsPerSecond();
		return (session.pointerX - view.viewportLeft + view.viewport.scrollLeft) / this.pixelsPerSecond() - view.seconds;
	}

	/**
	 * While a drag runs: the timeline scrolls at its edges, and its scrolling moves the keyframes. Without a
	 * tracks area to read the scroll from, the keyframes could not follow it, so the timeline stays still.
	 */
	private followTimeline(session: ActiveSession): void {
		const viewport = session.view?.viewport;
		if (!viewport) return;
		const stopEdgeScroll = startEdgeScrollDrag(() => (this.session.kind === "active" ? this.session.pointerX : null));
		const onScroll = () => this.moveKeyframes();
		viewport.addEventListener("scroll", onScroll, { passive: true });
		this.stopFollowing = () => {
			stopEdgeScroll();
			viewport.removeEventListener("scroll", onScroll);
		};
	}

	private notify(): void {
		for (const fn of this.subscribers) fn();
	}

	private finishSession(): void {
		this.gestureOwner?.finish();
		this.gestureOwner = null;
		this.endGesture?.();
		this.endGesture = null;
		this.session = { kind: "idle" };
		this.deactivate();
		this.notify();
	}

	private commitDrag({
		keyframeRefs,
		deltaTicks,
	}: {
		keyframeRefs: SelectedKeyframeRef[];
		deltaTicks: number;
	}): void {
		const { element } = this.config;
		const keyframes = keyframeRefs.flatMap((ref) => {
			const keyframe = getKeyframeById({
				animations: element.animations,
				propertyPath: ref.propertyPath,
				keyframeId: ref.keyframeId,
			});
			if (!keyframe) return [];
			return [
				{
					propertyPath: ref.propertyPath,
					keyframeId: ref.keyframeId,
					nextTime: addMediaTime({
						a: keyframe.time,
						b: mediaTime({ ticks: deltaTicks }),
					}),
				},
			];
		});

		if (keyframes.length === 0) return;
		this.config.executeCommand(new RetimeKeyframesCommand({
			trackId: keyframeRefs[0].trackId,
			elementId: element.id,
			keyframes,
		}));
	}

	private handleMouseMove({ clientX }: MouseEvent): void {
		if (this.session.kind !== "idle") this.session.pointerX = clientX;
		if (this.session.kind === "pending") {
			const deltaX = Math.abs(clientX - this.session.startMouseX);
			if (deltaX <= TIMELINE_DRAG_THRESHOLD_PX) return;
			if (this.config.refuseDrag?.()) {
				// Not a click either: coming back inside the threshold must not seek or select.
				this.canceledMouseDown = true;
				this.finishSession();
				return;
			}

			const { element } = this.config;
			let earliest: number = element.duration;
			let latest = 0;
			for (const ref of this.session.keyframeRefs) {
				const keyframe = getKeyframeById({
					animations: element.animations,
					propertyPath: ref.propertyPath,
					keyframeId: ref.keyframeId,
				});
				if (!keyframe) continue;
				earliest = Math.min(earliest, keyframe.time);
				latest = Math.max(latest, keyframe.time);
			}

			const anchorRef = this.session.grabbedKeyframeRef;
			const anchorKeyframe = anchorRef
				? getKeyframeById({
						animations: element.animations,
						propertyPath: anchorRef.propertyPath,
						keyframeId: anchorRef.keyframeId,
					})
				: null;
			const anchorTimelineTime = anchorKeyframe
				? addMediaTime({ a: element.startTime, b: anchorKeyframe.time })
				: addMediaTime({ a: element.startTime, b: mediaTime({ ticks: earliest }) });

			this.session = {
				kind: "active",
				keyframeRefs: this.session.keyframeRefs,
				startMouseX: this.session.startMouseX,
				pointerX: this.session.pointerX,
				view: this.session.view,
				anchorTimelineTime,
				deltaTicks: 0,
				minDeltaTicks: -earliest,
				maxDeltaTicks: element.duration - latest,
			};
			this.followTimeline(this.session);
			this.notify();
			return;
		}

		this.moveKeyframes();
	}

	private moveKeyframes(): void {
		if (this.session.kind !== "active") return;

		const fps = this.config.getFps();
		if (!fps) return;

		const rawDeltaTicks = Math.round(this.dragSeconds(this.session) * TICKS_PER_SECOND);
		const snappedAbsolute = roundFrameTime({
			time: addMediaTime({
				a: this.session.anchorTimelineTime,
				b: mediaTime({ ticks: rawDeltaTicks }),
			}),
			fps,
		});
		const snappedDelta = subMediaTime({
			a: snappedAbsolute,
			b: this.session.anchorTimelineTime,
		});
		const deltaTicks = Math.max(
			this.session.minDeltaTicks,
			Math.min(this.session.maxDeltaTicks, snappedDelta),
		);
		// Most pointer moves land on the same frame: nothing to draw again.
		if (deltaTicks === this.session.deltaTicks) return;
		this.session.deltaTicks = deltaTicks;
		this.notify();
	}

	private handleMouseUp(): void {
		if (this.session.kind === "pending") {
			this.finishSession();
			return;
		}

		if (this.session.kind !== "active") return;

		// The keyframes that moved during the drag: the selection, or the one grabbed with a modifier
		// held (which does not select it).
		const { keyframeRefs, deltaTicks } = this.session;

		this.finishSession();
		if (keyframeRefs.length > 0 && deltaTicks !== 0) {
			this.commitDrag({ keyframeRefs, deltaTicks });
		}

	}
}
