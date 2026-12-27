import type { MouseEvent as ReactMouseEvent } from "react";
import type { FrameRate } from "opencut-wasm";
import type { PreviewGesture, TimelineManager } from "@/core/managers/timeline-manager";
import { getAnimationKeyframeSnapPointsForTimeline } from "@/timeline/animation-snap-points";
import { frameTicksOf, rollEdge } from "@/timeline/cuts";
import { getElementEdgeSnapPoints } from "@/timeline/element-snap-source";
import type { FineTrim, FineTrimKind, FineTrimRefusal, FineTrimResult } from "@/timeline/fine-trim";
import type { FineTrimNotice, FineTrimPlace, FineTrimView } from "@/timeline/fine-trim-store";
import { beginTimelineGesture } from "@/timeline/gesture-state";
import { getPlayheadSnapPoints } from "@/timeline/playhead-snap-source";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { buildTimelineSnapPoints, getTimelineSnapThresholdInTicks, resolveTimelineSnap, type SnapPoint } from "@/timeline/snapping";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import { finishFocusedField } from "@/utils/browser";
import { type MediaTime, mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { listenForTimelineMouseDrag, touchPointerId } from "./mouse-drag";

/** A press that moved less than this is a click: it selects the clip or picks the cut. */
const DRAG_THRESHOLD_PX = 3;

export interface FineTrimPress {
	event: ReactMouseEvent;
	kind: FineTrimKind;
	ref: ElementRef;
	/** The edge of `ref` a roll takes; left out, its touching cut nearest the pointer. */
	edge?: "start" | "end";
}

export interface FineTrimConfig {
	zoomLevel: number;
	snappingEnabled: boolean;
	isShiftHeld: () => boolean;
	getSceneTracks: () => SceneTracks;
	getCurrentPlayheadTime: () => MediaTime;
	getActiveProjectFps: () => FrameRate | null;
	/** The scrolling tracks area: a roll or slide follows its scroll as well as the pointer. */
	getTracksViewport: () => HTMLElement | null;
	beginPreviewGesture: TimelineManager["beginPreviewGesture"];
	start: (request: { kind: FineTrimKind; ref: ElementRef; edge?: "start" | "end" }) => FineTrim | FineTrimRefusal;
	preview: (edit: { trim: FineTrim; frames: number }) => FineTrimResult;
	commit: (edit: { trim: FineTrim; frames: number }) => void;
	/** The drag became an edit (a press that never moved does not). */
	onStart?: (trim: FineTrim) => void;
	onShow: (view: FineTrimView | null) => void;
	onRefuse: (notice: FineTrimNotice) => void;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
	/** What is heard (shown beats, words of captions), but not that of the clips that move. */
	getHeard?: (excludeElementIds: ReadonlySet<string>) => SnapPoint[];
}

interface Session {
	press: Omit<FineTrimPress, "event">;
	place: FineTrimPlace;
	startX: number;
	pointerX: number;
	/** The tracks area's left edge and the timeline seconds under the pointer, at the press. */
	anchor: { viewportLeft: number; seconds: number } | null;
	/** Set once the pointer moved far enough: until then the press may still be a click. */
	edit: { trim: FineTrim; result: FineTrimResult; edges: MediaTime[]; moved: ReadonlySet<string> } | null;
	/** Rebuilt only when the playhead moves during the drag. */
	snapCache?: { playheadTime: MediaTime; points: SnapPoint[] };
}

const allElements = (tracks: SceneTracks) =>
	new Map([...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track) => (track.elements as TimelineElement[]).map((element) => [element.id, element] as const)));

/** Every clip the edit moves or changes, what follows it (captions, transitions) included: none of them is a place to snap to. */
function movedBy(trim: FineTrim): ReadonlySet<string> {
	const moved = new Set(trim.elementIds);
	const before = allElements(trim.from);
	for (const frames of [-1, 1]) {
		for (const [id, element] of allElements(trim.at(frames).tracks)) if (before.get(id) !== element) moved.add(id);
	}
	return moved;
}

/** One drag of a cut (roll), of a clip's content (slip) or of a clip between its neighbours (slide). */
export class FineTrimController {
	private session: Session | null = null;
	private gestureOwner: PreviewGesture | null = null;
	private endGesture: (() => void) | null = null;
	private stopListening: (() => void) | null = null;
	private readonly subscribers = new Set<() => void>();
	private readonly configRef: { readonly current: FineTrimConfig };

	constructor(deps: { configRef: { readonly current: FineTrimConfig } }) {
		this.configRef = deps.configRef;
	}

	private get config(): FineTrimConfig {
		return this.configRef.current;
	}

	/** The edit under way, or null. Changes only as a drag starts and ends. */
	get trim(): FineTrim | null {
		return this.session?.edit?.trim ?? null;
	}

	subscribe(fn: () => void): () => void {
		this.subscribers.add(fn);
		return () => this.subscribers.delete(fn);
	}

	destroy(): void {
		this.subscribers.clear();
		this.gestureOwner?.cancel();
	}

	/** The pointer's x while edge scrolling may follow it. A slip stays in place: its clip does not move. */
	getPointerX = (): number | null => (this.session?.edit && this.session.edit.trim.kind !== "slip" ? this.session.pointerX : null);

	press({ event, ...press }: FineTrimPress): void {
		if (event.button !== 0) return;
		const pointerId = touchPointerId(event as { pointerType?: string; pointerId?: number });
		// A finger's press goes on to the clip's menu (a long press opens it); a mouse press is ours alone.
		if (pointerId === undefined) {
			event.stopPropagation();
			event.preventDefault();
		}
		finishFocusedField(event.currentTarget);
		this.gestureOwner?.cancel();
		this.gestureOwner = this.config.beginPreviewGesture(() => this.finish());
		// From the press, not the first move: a draft applied in between would be lost on release.
		this.endGesture = beginTimelineGesture();
		const row = (event.currentTarget.closest("[data-timeline-track-id]") ?? event.currentTarget).getBoundingClientRect();
		const viewport = this.config.getTracksViewport();
		const viewportLeft = viewport?.getBoundingClientRect().left ?? 0;
		this.session = {
			press,
			place: { x: event.clientX, top: row.top, bottom: row.bottom },
			startX: event.clientX,
			pointerX: event.clientX,
			anchor: viewport && { viewportLeft, seconds: (event.clientX - viewportLeft + viewport.scrollLeft) / this.pixelsPerSecond() },
			edit: null,
		};
		const stopDrag = listenForTimelineMouseDrag({
			onMove: ({ clientX }) => {
				if (!this.session) return;
				this.session.pointerX = clientX;
				this.follow();
			},
			onRelease: () => this.release(),
			onCancel: () => this.gestureOwner?.cancel(),
			pointerId,
		});
		const onScroll = () => { if (this.session?.edit) this.follow(); };
		viewport?.addEventListener("scroll", onScroll, { passive: true });
		this.stopListening = () => {
			stopDrag();
			viewport?.removeEventListener("scroll", onScroll);
		};
	}

	private pixelsPerSecond(): number {
		return BASE_TIMELINE_PIXELS_PER_SECOND * this.config.zoomLevel;
	}

	private notify(): void {
		for (const fn of this.subscribers) fn();
	}

	private finish(): void {
		const wasEditing = !!this.session?.edit;
		this.gestureOwner?.finish();
		this.gestureOwner = null;
		this.endGesture?.();
		this.endGesture = null;
		this.session = null;
		this.stopListening?.();
		this.stopListening = null;
		if (!wasEditing) return;
		this.config.onSnapPointChange?.(null);
		this.config.onShow(null);
		this.notify();
	}

	/** Turns the press into an edit, or says why it cannot be one and lets go. */
	private begin(session: Session): boolean {
		const { kind, ref } = session.press;
		const fps = this.config.getActiveProjectFps();
		const tracks = this.config.getSceneTracks();
		const edge = session.press.edge ?? (kind === "roll" && fps
			? rollEdge({ tracks, ref, time: (session.anchor?.seconds ?? 0) * TICKS_PER_SECOND, frameTicks: frameTicksOf(fps) }) : undefined);
		const trim = this.config.start({ kind, ref, ...(edge && { edge }) });
		if ("refused" in trim) {
			this.finish();
			if (trim.refused === "no-neighbour" || trim.refused === "no-recording") this.config.onRefuse({ kind, reason: trim.refused, place: session.place });
			return false;
		}
		const clip = allElements(trim.from).get(trim.ref.elementId);
		const start = clip?.startTime ?? mediaTime({ ticks: 0 });
		session.edit = {
			trim,
			result: trim.at(0),
			edges: kind === "slide" && clip ? [start, mediaTime({ ticks: start + clip.duration })] : [start],
			moved: kind === "slip" ? trim.elementIds : movedBy(trim),
		};
		this.config.onStart?.(trim);
		this.config.onShow({ trim, result: session.edit.result, place: session.place, byKeys: false });
		this.notify();
		return true;
	}

	private follow(): void {
		const session = this.session;
		if (!session) return;
		if (!session.edit) {
			if (Math.abs(session.pointerX - session.startX) < DRAG_THRESHOLD_PX || !this.begin(session)) return;
		}
		const { edit } = session;
		const fps = this.config.getActiveProjectFps();
		if (!edit || !fps) return;
		const frameTicks = frameTicksOf(fps);
		const wanted = edit.trim.kind === "slip"
			// The content follows the hand: dragged right, earlier footage comes in.
			? -Math.round(((session.pointerX - session.startX) / this.pixelsPerSecond()) * (TICKS_PER_SECOND / frameTicks))
			: this.snappedFrames({ session, edit, frameTicks });
		const { trim, result } = edit;
		const frames = Math.min(trim.max, Math.max(trim.min, wanted));
		const limit = wanted < trim.min ? trim.minLimit : wanted > trim.max ? trim.maxLimit : null;
		// Moves within one frame, and past a limit, give the same edit: show it once, not on every pixel.
		if (frames === result.frames && limit === result.limit) return;
		edit.result = frames === result.frames ? { ...result, limit } : { ...this.config.preview({ trim, frames }), limit };
		this.config.onShow({ trim, result: edit.result, place: session.place, byKeys: false });
	}

	/** Frames from the press to the timeline time under the pointer now, the cut (or the clip's edges) snapped. */
	private snappedFrames({ session, edit, frameTicks }: { session: Session; edit: NonNullable<Session["edit"]>; frameTicks: number }): number {
		const { snappingEnabled, isShiftHeld, zoomLevel, onSnapPointChange } = this.config;
		const viewport = this.config.getTracksViewport();
		const seconds = session.anchor && viewport
			? (session.pointerX - session.anchor.viewportLeft + viewport.scrollLeft) / this.pixelsPerSecond() - session.anchor.seconds
			: (session.pointerX - session.startX) / this.pixelsPerSecond();
		const travel = Math.round(seconds * TICKS_PER_SECOND);
		const { trim, edges, moved } = edit;
		let closest: { point: SnapPoint; frames: number; distance: number } | null = null;
		if (snappingEnabled && !isShiftHeld()) {
			const tracks = trim.from;
			const playheadTime = this.config.getCurrentPlayheadTime();
			if (session.snapCache?.playheadTime !== playheadTime) {
				const excludeElementIds = new Set(moved);
				session.snapCache = {
					playheadTime,
					points: buildTimelineSnapPoints({
						sources: [
							() => getElementEdgeSnapPoints({ tracks, excludeElementIds }),
							() => getPlayheadSnapPoints({ playheadTime }),
							() => getAnimationKeyframeSnapPointsForTimeline({ tracks, excludeElementIds }),
							() => this.config.getHeard?.(excludeElementIds) ?? [],
						],
					}),
				};
			}
			const maxSnapDistance = getTimelineSnapThresholdInTicks({ zoomLevel });
			for (const edge of edges) {
				const { snapPoint, snapDistance, snappedTime } = resolveTimelineSnap({ targetTime: mediaTime({ ticks: edge + travel }), snapPoints: session.snapCache.points, maxSnapDistance });
				const frames = Math.round((snappedTime - edge) / frameTicks);
				// A place past the edit's limit is not one it can snap to.
				if (snapPoint && frames >= trim.min && frames <= trim.max && (!closest || snapDistance < closest.distance)) closest = { point: snapPoint, frames, distance: snapDistance };
			}
		}
		onSnapPointChange?.(closest?.point ?? null);
		return closest?.frames ?? Math.round(travel / frameTicks);
	}

	private release(): void {
		const edit = this.session?.edit;
		if (edit) swallowClick();
		this.finish();
		if (edit) this.config.commit({ trim: edit.trim, frames: edit.result.frames });
	}
}

/** The click that ends a drag is not one on the clip or cut under it. It comes right after the release, or not at all. */
function swallowClick(): void {
	const swallow = (event: Event) => {
		event.stopPropagation();
		stop();
	};
	const stop = () => {
		document.removeEventListener("click", swallow, { capture: true });
		document.removeEventListener("mousedown", stop, { capture: true });
	};
	document.addEventListener("click", swallow, { capture: true });
	// A new press has a click of its own, also when the timer is late.
	document.addEventListener("mousedown", stop, { capture: true });
	setTimeout(stop, 0);
}
