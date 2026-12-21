import type { WheelEvent as ReactWheelEvent } from "react";
import { TIMELINE_ZOOM_ANCHOR_PLAYHEAD_THRESHOLD } from "@/timeline/components/interaction";
import { timelineTimeToPixels } from "@/timeline/pixel-utils";
import { TIMELINE_ZOOM_MAX } from "@/timeline/scale";
import { getTimelineZoomFit, zoomToSlider } from "@/timeline/zoom-utils";
import type { MediaTime } from "@/wasm";

type ZoomUpdater = number | ((prev: number) => number);

export interface ZoomConfig {
	minZoom: number;
	getContainerEl: () => HTMLDivElement | null;
	getTracksScrollEl: () => HTMLDivElement | null;
	getRulerScrollEl: () => HTMLDivElement | null;
	getCurrentPlayheadTime: () => MediaTime;
	setTimelineViewState: (viewState: {
		zoomLevel: number;
		scrollLeft: number;
		playheadTime: MediaTime;
	}) => void;
	/** After the saved scroll is back: the playhead may be out of that view. */
	onScrollRestored?: () => void;
}

export interface ZoomConfigRef {
	readonly current: ZoomConfig;
}

function clampZoom({
	zoomLevel,
	minZoom,
}: {
	zoomLevel: number;
	minZoom: number;
}): number {
	return Math.max(minZoom, Math.min(TIMELINE_ZOOM_MAX, zoomLevel));
}

export class ZoomController {
	private readonly configRef: ZoomConfigRef;
	private readonly subscribers = new Set<() => void>();

	private zoomLevelValue: number;
	private hasInitialized = false;
	private hasRestoredScroll = false;
	private previousZoom: number;
	private preZoomScrollLeft = 0;
	private prePlayheadAnchorScrollLeft = 0;
	private isInPlayheadAnchorMode = false;
	/** The person zoomed in: their zoom is kept when the first clip lands. */
	private isChosen = false;
	private wasEmpty = false;
	/** The zoom being laid out is the whole timeline's: it shows from its start. */
	private isFitting = false;

	constructor(deps: { configRef: ZoomConfigRef; initialZoom?: number }) {
		this.configRef = deps.configRef;

		const minZoom = this.config.minZoom;
		this.zoomLevelValue =
			deps.initialZoom !== undefined
				? clampZoom({ zoomLevel: deps.initialZoom, minZoom })
				: minZoom;
		this.previousZoom = this.zoomLevelValue;
		this.hasInitialized = deps.initialZoom !== undefined;

		this.setZoomLevel = this.setZoomLevel.bind(this);
		this.fit = this.fit.bind(this);
		this.handleWheel = this.handleWheel.bind(this);
		this.saveScrollPosition = this.saveScrollPosition.bind(this);
	}

	private get config(): ZoomConfig {
		return this.configRef.current;
	}

	get zoomLevel(): number {
		return this.zoomLevelValue;
	}

	subscribe(fn: () => void): () => void {
		this.subscribers.add(fn);
		return () => this.subscribers.delete(fn);
	}

	setZoomLevel(zoomLevelOrUpdater: ZoomUpdater): void {
		this.changeZoom(zoomLevelOrUpdater);
		this.isChosen = this.zoomLevelValue > this.config.minZoom;
	}

	/** Shows the whole timeline, from its start. */
	fit(): void {
		const zoomLevel = getTimelineZoomFit({ minZoom: this.config.minZoom });
		// Not a zoom of the person's own: a first clip that lands later is still fitted.
		this.isChosen = false;
		if (zoomLevel === this.zoomLevelValue) {
			this.showStart();
			this.saveScrollPosition();
			return;
		}
		this.isFitting = true;
		this.changeZoom(zoomLevel);
	}

	/** Scrolls to the start, where zooming back out also returns to. */
	private showStart(): void {
		for (const element of [this.config.getTracksScrollEl(), this.config.getRulerScrollEl()]) {
			if (element) element.scrollLeft = 0;
		}
		this.prePlayheadAnchorScrollLeft = 0;
	}

	private changeZoom(zoomLevelOrUpdater: ZoomUpdater): void {
		const scrollElement = this.config.getTracksScrollEl();
		if (scrollElement) {
			this.preZoomScrollLeft = scrollElement.scrollLeft;
		}

		const nextZoomRaw =
			typeof zoomLevelOrUpdater === "function"
				? zoomLevelOrUpdater(this.zoomLevelValue)
				: zoomLevelOrUpdater;
		const nextZoom = clampZoom({
			zoomLevel: nextZoomRaw,
			minZoom: this.config.minZoom,
		});
		if (nextZoom === this.zoomLevelValue) return;

		this.zoomLevelValue = nextZoom;
		this.notify();
	}

	handleWheel(event: ReactWheelEvent): void {
		const isZoomGesture = event.ctrlKey || event.metaKey;
		const isHorizontalScrollGesture =
			event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);

		if (isHorizontalScrollGesture) {
			return;
		}

		if (isZoomGesture) {
			const normalizedDelta =
				event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
			const cappedDelta =
				Math.sign(normalizedDelta) * Math.min(Math.abs(normalizedDelta), 30);
			const zoomFactor = Math.exp(-cappedDelta / 300);
			this.setZoomLevel((prev) => prev * zoomFactor);
		}
	}

	reconcileInitialAndMinZoom({
		minZoom,
		initialZoom,
		isEmpty = false,
	}: {
		minZoom: number;
		initialZoom?: number;
		/** Nothing is on the timeline: its zoom fits one second, and the first clip that lands is fitted. */
		isEmpty?: boolean;
	}): void {
		const isFirstContent = this.wasEmpty && !isEmpty;
		this.wasEmpty = isEmpty;
		if (initialZoom !== undefined && !this.hasInitialized) {
			this.hasInitialized = true;
			this.changeZoom(clampZoom({ zoomLevel: initialZoom, minZoom }));
			return;
		}

		if (this.zoomLevelValue < minZoom || (isFirstContent && !this.isChosen)) {
			this.changeZoom(minZoom);
		}
	}

	applyZoomLayout(zoomLevel: number): void {
		const previousZoom = this.previousZoom;
		const isFitting = this.isFitting;
		this.isFitting = false;
		if (previousZoom === zoomLevel) return;

		const scrollElement = this.config.getTracksScrollEl();
		if (!scrollElement) {
			this.previousZoom = zoomLevel;
			return;
		}

		const currentScrollLeft = this.preZoomScrollLeft;
		const playheadTime = this.config.getCurrentPlayheadTime();
		const sliderPercent = zoomToSlider({
			zoomLevel,
			minZoom: this.config.minZoom,
		});
		const previousSliderPercent = zoomToSlider({
			zoomLevel: previousZoom,
			minZoom: this.config.minZoom,
		});
		const isCrossingThresholdUp =
			previousSliderPercent < TIMELINE_ZOOM_ANCHOR_PLAYHEAD_THRESHOLD &&
			sliderPercent >= TIMELINE_ZOOM_ANCHOR_PLAYHEAD_THRESHOLD;
		const isCrossingThresholdDown =
			previousSliderPercent >= TIMELINE_ZOOM_ANCHOR_PLAYHEAD_THRESHOLD &&
			sliderPercent < TIMELINE_ZOOM_ANCHOR_PLAYHEAD_THRESHOLD;

		const syncScroll = (scrollLeft: number) => {
			scrollElement.scrollLeft = scrollLeft;
			const ruler = this.config.getRulerScrollEl();
			if (ruler) {
				ruler.scrollLeft = scrollLeft;
			}
		};

		const clampScrollLeft = (scrollLeft: number) => {
			const maxScrollLeft =
				scrollElement.scrollWidth - scrollElement.clientWidth;
			return Math.max(0, Math.min(maxScrollLeft, scrollLeft));
		};

		if (isCrossingThresholdUp) {
			this.prePlayheadAnchorScrollLeft = currentScrollLeft;
			this.isInPlayheadAnchorMode = true;
		}

		if (sliderPercent >= TIMELINE_ZOOM_ANCHOR_PLAYHEAD_THRESHOLD) {
			const playheadPixelsBefore = timelineTimeToPixels({
				time: playheadTime,
				zoomLevel: previousZoom,
			});
			const playheadPixelsAfter = timelineTimeToPixels({
				time: playheadTime,
				zoomLevel,
			});
			const viewportOffset = playheadPixelsBefore - currentScrollLeft;
			const nextScrollLeft = playheadPixelsAfter - viewportOffset;
			syncScroll(clampScrollLeft(nextScrollLeft));
		} else if (isCrossingThresholdDown && this.isInPlayheadAnchorMode) {
			syncScroll(clampScrollLeft(this.prePlayheadAnchorScrollLeft));
			this.isInPlayheadAnchorMode = false;
		}
		if (isFitting) this.showStart();

		this.previousZoom = zoomLevel;

		this.config.setTimelineViewState({
			zoomLevel,
			scrollLeft: scrollElement.scrollLeft,
			playheadTime,
		});
	}

	saveScrollPosition(): void {
		const scrollElement = this.config.getTracksScrollEl();
		if (!scrollElement) return;
		// Capture the view before the project can close. Its save session debounces disk writes.
		this.config.setTimelineViewState({
			zoomLevel: this.zoomLevelValue,
			scrollLeft: scrollElement.scrollLeft,
			playheadTime: this.config.getCurrentPlayheadTime(),
		});
	}

	restoreInitialScrollIfNeeded(
		initialScrollLeft?: number,
	): (() => void) | undefined {
		if (initialScrollLeft === undefined) return;
		if (this.hasRestoredScroll) return;

		const scrollElement = this.config.getTracksScrollEl();
		if (!scrollElement) return;

		const restoreScroll = () => {
			scrollElement.scrollLeft = initialScrollLeft;
			const ruler = this.config.getRulerScrollEl();
			if (ruler) {
				ruler.scrollLeft = initialScrollLeft;
			}
			this.hasRestoredScroll = true;
			this.preZoomScrollLeft = initialScrollLeft;
			this.config.onScrollRestored?.();
		};

		if (scrollElement.scrollWidth > 0) {
			restoreScroll();
			return;
		}

		const observer = new ResizeObserver(() => {
			if (scrollElement.scrollWidth > 0) {
				restoreScroll();
				observer.disconnect();
			}
		});
		observer.observe(scrollElement);
		return () => observer.disconnect();
	}

	bindPreventBrowserZoom(): () => void {
		const preventZoom = (event: WheelEvent) => {
			const isZoomKeyPressed = event.ctrlKey || event.metaKey;
			const container = this.config.getContainerEl();
			const isInContainer = container?.contains(event.target as Node) ?? false;
			if (isZoomKeyPressed && isInContainer) {
				event.preventDefault();
			}
		};

		document.addEventListener("wheel", preventZoom, {
			passive: false,
			capture: true,
		});

		return () => {
			document.removeEventListener("wheel", preventZoom, { capture: true });
		};
	}

	private notify(): void {
		for (const fn of this.subscribers) {
			fn();
		}
	}
}
