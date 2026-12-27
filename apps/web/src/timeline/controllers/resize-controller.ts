import type { MouseEvent as ReactMouseEvent } from "react";
import { finishFocusedField } from "@/utils/browser";
import { isLockedElement } from "@/timeline/lock";
import type { PreviewGesture, TimelineManager } from "@/core/managers/timeline-manager";
import { beginTimelineGesture } from "@/timeline/gesture-state";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import {
	addMediaTime,
	maxMediaTime,
	type MediaTime,
	mediaTime,
	minMediaTime,
	subMediaTime,
	TICKS_PER_SECOND,
} from "@/wasm";
import {
	computeGroupResize,
	type GroupResizeMember,
	type GroupResizeResult,
	type GroupResizeUpdate,
	type ResizeSide,
} from "@/timeline/group-resize";
import {
	buildTimelineSnapPoints,
	getTimelineSnapThresholdInTicks,
	resolveTimelineSnap,
	type SnapPoint,
} from "@/timeline/snapping";
import { getElementEdgeSnapPoints } from "@/timeline/element-snap-source";
import { getPlayheadSnapPoints } from "@/timeline/playhead-snap-source";
import { getAnimationKeyframeSnapPointsForTimeline } from "@/timeline/animation-snap-points";
import {
	isRetimableElement,
	type SceneTracks,
	type TimelineElement,
	type TimelineTrack,
	type TScene,
} from "@/timeline";
import { stretchedContent } from "@/templates/stretch";
import type { ElementRef } from "@/timeline/types";
import type { FrameRate } from "opencut-wasm";
import type { SourceWord } from "@/media/words";
import { wordEdgeTimes } from "@/timeline/word-cuts";
import { isHeldAtMainStart } from "@/timeline/main-start";
import { listenForTimelineMouseDrag, touchPointerId } from "./mouse-drag";

// --- Session ---

interface ResizeSession {
	kind: "active";
	side: ResizeSide;
	startX: number;
	/** The pointer's latest x: the trim follows the timeline time under it (see trimSeconds). */
	pointerX: number;
	/**
	 * Where the tracks area was at the press: its left edge on screen and the timeline seconds under the
	 * pointer. Null without the tracks area (the trim then follows the pointer's travel alone).
	 */
	anchor: { viewportLeft: number; seconds: number } | null;
	fps: FrameRate;
	members: GroupResizeMember[];
	result: GroupResizeResult | null;
	/**
	 * Word edges each member's edge snaps to (worked out once, when the resize starts), or for media
	 * without words, the edges of its sound once its levels are at hand.
	 */
	wordPoints: Map<string, SnapPoint[]>;
	/** Timeline snap points, rebuilt only when the scene or the playhead changes during the trim. */
	snapCache?: { tracks: SceneTracks; playheadTime: MediaTime; points: SnapPoint[] };
}

type Session = { kind: "idle" } | ResizeSession;

// --- Config ---

export interface ResizeConfig {
	zoomLevel: number;
	snappingEnabled: boolean;
	isShiftHeld: () => boolean;
	getSceneTracks: () => SceneTracks;
	getScenes?: () => readonly TScene[];
	getCurrentPlayheadTime: () => MediaTime;
	getActiveProjectFps: () => FrameRate | null;
	selectedElements: ElementRef[];
	/** The scrolling tracks area: a trim follows its scroll as well as the pointer. */
	getTracksViewport?: () => HTMLElement | null;
	discardPreview: () => void;
	beginPreviewGesture: TimelineManager["beginPreviewGesture"];
	previewElements: (updates: GroupResizeUpdate[]) => void;
	commitElements: (updates: GroupResizeUpdate[]) => void;
	/** A trim of the first Main clip's start was held at 0 (the rule in `timeline/main-start.ts`). */
	onHeldAtMainStart?: () => void;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
	/** What is heard (shown beats, words of captions), but not that of the clips being trimmed. */
	getHeard?: (excludeElementIds: ReadonlySet<string>) => SnapPoint[];
	/** Spoken words of the media a clip plays (source seconds), so its edges also snap to word edges. */
	getWords?: (ref: ElementRef) => SourceWord[] | undefined;
	/**
	 * Stretches of sound in the media a clip plays (source seconds), for media without words: from levels
	 * already read for its waveform, never a new decode. Undefined when there are none at hand.
	 */
	getSounds?: (ref: ElementRef) => Promise<SourceWord[]> | undefined;
}

export interface ResizeConfigRef {
	readonly current: ResizeConfig;
}

// --- Pure helpers ---

export function buildResizeMembers({
	tracks,
	selectedElements,
	scenes = [],
}: {
	tracks: SceneTracks;
	selectedElements: ElementRef[];
	/** The project's scenes: the content of a whole template stretches with its clip. */
	scenes?: readonly TScene[];
}): GroupResizeMember[] {
	const trackMap = new Map(
		[...tracks.overlay, tracks.main, ...tracks.audio].map((track) => [
			track.id,
			track,
		]),
	);

	return selectedElements.flatMap(({ trackId, elementId }) => {
		const track = trackMap.get(trackId);
		const element = track?.elements.find((el) => el.id === elementId);
		// A locked clip (or one on a locked track) in the selection keeps its edges: the others trim.
		if (!track || !element || isLockedElement(track, element)) return [];

		// A group trim moves only one edge of each clip, so selected neighbors still bound it.
		const otherElements = track.elements.filter((el) => el.id !== elementId);
		const leftNeighborBound = otherElements
			.filter(
				(el) =>
					addMediaTime({ a: el.startTime, b: el.duration }) <=
					element.startTime,
			)
			.reduce<MediaTime | null>((bound, el) => {
				const elementEnd = addMediaTime({
					a: el.startTime,
					b: el.duration,
				});
				return bound === null
					? elementEnd
					: maxMediaTime({ a: bound, b: elementEnd });
			}, null);
		const rightNeighborBound = otherElements
			.filter(
				(el) =>
					el.startTime >= addMediaTime({ a: element.startTime, b: element.duration }),
			)
			.reduce<MediaTime | null>(
				(bound, el) =>
					bound === null
						? el.startTime
						: minMediaTime({ a: bound, b: el.startTime }),
				null,
			);
		const stretches = stretchedContent(scenes, element) !== null;

		return [
			{
				trackId,
				elementId,
				startTime: element.startTime,
				duration: element.duration,
				trimStart: element.trimStart,
				trimEnd: element.trimEnd,
				...(stretches ? { stretches } : { sourceDuration: element.sourceDuration }),
				retime: isRetimableElement(element) ? element.retime : undefined,
				leftNeighborBound,
				rightNeighborBound,
			},
		];
	});
}

export function hasResizeChanges({
	members,
	result,
}: {
	members: GroupResizeMember[];
	result: GroupResizeResult;
}): boolean {
	return result.updates.some((update) => {
		const member = members.find((m) => m.elementId === update.elementId);
		return (
			member?.trimStart !== update.patch.trimStart ||
			member?.trimEnd !== update.patch.trimEnd ||
			member?.startTime !== update.patch.startTime ||
			member?.duration !== update.patch.duration
		);
	});
}

// --- Controller ---

export class ResizeController {
	private session: Session = { kind: "idle" };
	private gestureOwner: PreviewGesture | null = null;
	private endGesture: (() => void) | null = null;
	private readonly subscribers = new Set<() => void>();
	private readonly configRef: ResizeConfigRef;

	constructor(deps: { configRef: ResizeConfigRef }) {
		this.configRef = deps.configRef;
		this.onResizeStart = this.onResizeStart.bind(this);
		this.handleMouseMove = this.handleMouseMove.bind(this);
		this.handleMouseUp = this.handleMouseUp.bind(this);
	}

	private get config(): ResizeConfig {
		return this.configRef.current;
	}

	get isResizing(): boolean {
		return this.session.kind === "active";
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

	onResizeStart({
		event,
		element,
		track,
		side,
	}: {
		event: ReactMouseEvent;
		element: TimelineElement;
		track: TimelineTrack;
		side: ResizeSide;
	}): void {
		if (event.button !== 0) return;
		event.stopPropagation();
		// For a finger or pen this also keeps the browser from sending the mouse events of a tap.
		event.preventDefault();
		finishFocusedField(event.currentTarget);

		// UI should prevent this, but be explicit: a new resize start
		// means the previous one is abandoned, not silently replaced.
		this.gestureOwner?.cancel();

		const fps = this.config.getActiveProjectFps();
		if (!fps) return;

		const ref = { trackId: track.id, elementId: element.id };
		const activeSelection = this.config.selectedElements.some(
			(el) => el.trackId === track.id && el.elementId === element.id,
		)
			? this.config.selectedElements
			: [ref];

		const members = buildResizeMembers({
			tracks: this.config.getSceneTracks(),
			selectedElements: activeSelection,
			scenes: this.config.getScenes?.(),
		});
		if (members.length === 0) return;

		this.config.discardPreview();
		this.gestureOwner = this.config.beginPreviewGesture(() => this.finishSession());
		// From the press, not the first move: a draft applied in between would be lost on release.
		this.endGesture ??= beginTimelineGesture();

		const withoutWords: GroupResizeMember[] = [];
		const wordPoints = new Map<string, SnapPoint[]>();
		for (const member of members) {
			const words = this.config.getWords?.(member);
			if (words?.length) wordPoints.set(member.elementId, this.edgeSnapPoints(member, side, fps, words, "word"));
			else withoutWords.push(member);
		}
		const session: ResizeSession = {
			kind: "active",
			side,
			startX: event.clientX,
			pointerX: event.clientX,
			anchor: this.pressAnchor(event.clientX),
			fps,
			members,
			result: null,
			wordPoints,
		};
		this.session = session;
		// The edges of the sound arrive after the trim starts; the next pointer move snaps to them.
		for (const member of withoutWords) {
			void this.config.getSounds?.(member)?.then((sounds) => {
				if (this.session !== session || !sounds.length) return;
				session.wordPoints.set(member.elementId, this.edgeSnapPoints(member, side, fps, sounds, "silence"));
			}, () => undefined);
		}
		this.activate(touchPointerId(event as { pointerType?: string; pointerId?: number }));
		this.notify();
	}

	private activate(pointerId?: number): void {
		const stopDrag = listenForTimelineMouseDrag({
			onMove: this.handleMouseMove,
			onRelease: this.handleMouseUp,
			onCancel: () => this.gestureOwner?.cancel(),
			pointerId,
		});
		// The tracks scrolling under a still pointer (edge scrolling while trimming, a wheel) trims too.
		const viewport = this.config.getTracksViewport?.() ?? null;
		const onScroll = () => this.trim();
		viewport?.addEventListener("scroll", onScroll, { passive: true });
		this.stopListening = () => {
			stopDrag();
			viewport?.removeEventListener("scroll", onScroll);
		};
	}

	/** The pointer's x during a trim, read live by edge scrolling; null while not trimming. */
	getPointerX(): number | null {
		return this.session.kind === "active" ? this.session.pointerX : null;
	}

	private stopListening?: () => void;

	private deactivate(): void {
		this.stopListening?.();
		this.stopListening = undefined;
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
		this.config.onSnapPointChange?.(null);
		this.notify();
	}

	private snappedDelta({
		session,
		rawDeltaTime,
	}: {
		session: ResizeSession;
		rawDeltaTime: MediaTime;
	}): MediaTime {
		const { snappingEnabled, isShiftHeld, zoomLevel } = this.config;

		if (!snappingEnabled || isShiftHeld()) {
			this.config.onSnapPointChange?.(null);
			return rawDeltaTime;
		}

		const tracks = this.config.getSceneTracks();
		const playheadTime = this.config.getCurrentPlayheadTime();
		if (session.snapCache?.tracks !== tracks || session.snapCache.playheadTime !== playheadTime) {
			const excludeElementIds = new Set(session.members.map((m) => m.elementId));
			session.snapCache = {
				tracks,
				playheadTime,
				points: buildTimelineSnapPoints({
					sources: [
						() => getElementEdgeSnapPoints({ tracks, excludeElementIds }),
						() => getPlayheadSnapPoints({ playheadTime }),
						() =>
							getAnimationKeyframeSnapPointsForTimeline({
								tracks,
								excludeElementIds,
							}),
						() => this.config.getHeard?.(excludeElementIds) ?? [],
					],
				}),
			};
		}
		const snapPoints = session.snapCache.points;
		const maxSnapDistance = getTimelineSnapThresholdInTicks({ zoomLevel });

		let closestSnapPoint: SnapPoint | null = null;
		let closestSnapDistance = Infinity;
		let deltaTime = rawDeltaTime;

		for (const member of session.members) {
			const baseEdgeTime =
				session.side === "left"
					? member.startTime
					: addMediaTime({ a: member.startTime, b: member.duration });
			const targetTime = addMediaTime({ a: baseEdgeTime, b: rawDeltaTime });
			const onPoints = resolveTimelineSnap({ targetTime, snapPoints, maxSnapDistance });
			const wordPoints = session.wordPoints.get(member.elementId);
			const onWords = wordPoints?.length ? resolveTimelineSnap({ targetTime, snapPoints: wordPoints, maxSnapDistance }) : null;
			const snapResult = onWords?.snapPoint && (!onPoints.snapPoint || onWords.snapDistance < onPoints.snapDistance) ? onWords : onPoints;
			if (
				snapResult.snapPoint &&
				snapResult.snapDistance < closestSnapDistance
			) {
				closestSnapDistance = snapResult.snapDistance;
				closestSnapPoint = snapResult.snapPoint;
				deltaTime = subMediaTime({ a: snapResult.snappedTime, b: baseEdgeTime });
			}
		}

		this.config.onSnapPointChange?.(closestSnapPoint);
		return deltaTime;
	}

	/**
	 * Word (or sound) edges of the member's media on the timeline: starts for its left edge, ends for its
	 * right edge (the clip's own content does not move while one edge is resized).
	 */
	private edgeSnapPoints(member: GroupResizeMember, side: ResizeSide, fps: FrameRate, words: SourceWord[], type: "word" | "silence"): SnapPoint[] {
		const reachable = (time: MediaTime) =>
			side === "left" ? member.leftNeighborBound === null || time >= member.leftNeighborBound : member.rightNeighborBound === null || time <= member.rightNeighborBound;
		return wordEdgeTimes({ clip: member, startTime: member.startTime, words, side, fps }).filter(reachable).map((time) => ({
			time,
			type,
			elementId: member.elementId,
			trackId: member.trackId,
		}));
	}

	private handleMouseMove({ clientX }: MouseEvent): void {
		if (this.session.kind !== "active") return;
		this.session.pointerX = clientX;
		this.trim();
	}

	private pixelsPerSecond(): number {
		return BASE_TIMELINE_PIXELS_PER_SECOND * this.config.zoomLevel;
	}

	private pressAnchor(clientX: number): ResizeSession["anchor"] {
		const viewport = this.config.getTracksViewport?.();
		if (!viewport) return null;
		const viewportLeft = viewport.getBoundingClientRect().left;
		return { viewportLeft, seconds: (clientX - viewportLeft + viewport.scrollLeft) / this.pixelsPerSecond() };
	}

	/**
	 * Seconds the edge moved: from the timeline time under the pointer at the press to the time under it
	 * now. The timeline scrolling under a still pointer (edge scrolling, a wheel) trims with it, and a zoom
	 * during the trim keeps the edge under the pointer.
	 */
	private trimSeconds(session: ResizeSession): number {
		const viewport = this.config.getTracksViewport?.();
		if (!session.anchor || !viewport) return (session.pointerX - session.startX) / this.pixelsPerSecond();
		const seconds = (session.pointerX - session.anchor.viewportLeft + viewport.scrollLeft) / this.pixelsPerSecond();
		return seconds - session.anchor.seconds;
	}

	private trim(): void {
		if (this.session.kind !== "active") return;
		const session = this.session;

		const rawDeltaTime = mediaTime({ ticks: Math.round(this.trimSeconds(session) * TICKS_PER_SECOND) });
		const deltaTime = this.snappedDelta({ session, rawDeltaTime });
		const result = computeGroupResize({
			members: session.members,
			side: session.side,
			deltaTime,
			fps: session.fps,
		});

		// Pointer moves within one frame give the same trim: preview it once, not on every pixel.
		if (session.result?.deltaTime === result.deltaTime) return;
		session.result = result;
		this.config.previewElements(result.updates);
	}

	private handleMouseUp(): void {
		if (this.session.kind !== "active") return;
		const session = this.session;

		this.finishSession();
		this.config.discardPreview();

		if (
			session.result &&
			hasResizeChanges({ members: session.members, result: session.result })
		) {
			const tracks = this.config.getSceneTracks();
			const held = session.result.updates.some((update) =>
				isHeldAtMainStart({ tracks, trackId: update.trackId, elementId: update.elementId, startTime: update.patch.startTime }),
			);
			this.config.commitElements(session.result.updates);
			if (held) this.config.onHeldAtMainStart?.();
		}
	}
}
