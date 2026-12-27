"use client";

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import {
	canvasToOverlay,
	getDisplayScale,
	positionToOverlay,
	screenPixelsToLogicalThreshold,
	screenToCanvas,
} from "@/preview/preview-coords";
import { clamp, isNearlyEqual } from "@/utils/math";
import { PREVIEW_ZOOM } from "@/preview/zoom";
import { PreviewPan, PreviewPointerCapture } from "@/preview/pointer-capture";

const MIDDLE_MOUSE_BUTTON = 1;
const IS_AT_FIT_EPSILON = 0.001;
const IS_AT_ACTUAL_SIZE_EPSILON = 0.01;

interface PreviewViewportContextValue {
	pointerCapture: PreviewPointerCapture;
	canPan: boolean;
	isAtFit: boolean;
	isAtActualSize: boolean;
	isPanning: boolean;
	sceneHeight: number;
	sceneLeft: number;
	sceneTop: number;
	sceneWidth: number;
	zoomPercent: number;
	/** The area the preview is shown in, in screen pixels. */
	viewSize: { width: number; height: number };
	canvasToOverlay: ({
		canvasX,
		canvasY,
	}: {
		canvasX: number;
		canvasY: number;
	}) => { x: number; y: number };
	fitToScreen: () => void;
	getDisplayScale: () => { x: number; y: number };
	handlePanPointerDown: ({ event }: { event: React.PointerEvent }) => boolean;
	/** The hand tool: while zoomed in, a press of the main button (or one finger) pans instead of editing. */
	handTool: boolean;
	setHandTool: (on: boolean) => void;
	handlePanPointerMove: ({ event }: { event: React.PointerEvent }) => boolean;
	handlePanPointerUp: ({ event }: { event: React.PointerEvent }) => boolean;
	positionToOverlay: ({
		positionX,
		positionY,
	}: {
		positionX: number;
		positionY: number;
	}) => { x: number; y: number };
	panByScreenDelta: ({
		deltaX,
		deltaY,
	}: {
		deltaX: number;
		deltaY: number;
	}) => void;
	resetPan: () => void;
	scaleZoom: ({ factor }: { factor: number }) => void;
	screenPixelsToLogicalThreshold: ({
		screenPixels,
	}: {
		screenPixels: number;
	}) => { x: number; y: number };
	screenToCanvas: ({
		clientX,
		clientY,
	}: {
		clientX: number;
		clientY: number;
	}) => { x: number; y: number } | null;
	setActualSize: () => void;
	setViewportPercent: ({ percent }: { percent: number }) => void;
	zoomIn: () => void;
	zoomOut: () => void;
}

const PreviewViewportContext =
	createContext<PreviewViewportContextValue | null>(null);

const PreviewFramingContext = createContext<{
	zoom: number;
	setZoomState: React.Dispatch<React.SetStateAction<number>>;
	center: { x: number; y: number } | null;
	setCenter: React.Dispatch<React.SetStateAction<{ x: number; y: number } | null>>;
} | null>(null);

export function PreviewFramingProvider({
	canvasWidth,
	canvasHeight,
	children,
}: { canvasWidth: number; canvasHeight: number; children: React.ReactNode }) {
	const [zoom, setZoomState] = useState(1);
	const [center, setCenter] = useState<{ x: number; y: number } | null>(null);
	useLayoutEffect(() => {
		setZoomState(1);
		setCenter(null);
	}, [canvasWidth, canvasHeight]);

	const value = useMemo(() => ({ zoom, setZoomState, center, setCenter }), [zoom, center]);
	return <PreviewFramingContext.Provider value={value}>{children}</PreviewFramingContext.Provider>;
}

export function usePreviewCaptureTarget() {
	const { pointerCapture } = usePreviewViewport();
	return useCallback((target: Element | null) => {
		if (!target) return;
		// Removing a handle before capture takes effect may produce no browser event.
		return () => pointerCapture.cancelCaptureOn(target);
	}, [pointerCapture]);
}

interface PreviewViewportProviderProps {
	children: React.ReactNode;
	value: PreviewViewportContextValue;
}

interface PreviewViewportStateOptions {
	canvasHeight: number;
	canvasWidth: number;
	viewportHeight: number;
	viewportRef: React.RefObject<HTMLDivElement | null>;
	viewportWidth: number;
}

function getClampedCenterAxis({
	axisSize,
	center,
	scale,
	viewportSize,
}: {
	axisSize: number;
	center: number;
	scale: number;
	viewportSize: number;
}): number {
	if (axisSize <= 0 || scale <= 0 || viewportSize <= 0) {
		return axisSize / 2;
	}

	const visibleHalfSpan = viewportSize / (2 * scale);
	if (visibleHalfSpan >= axisSize / 2) {
		return axisSize / 2;
	}

	return clamp({
		value: center,
		min: visibleHalfSpan,
		max: axisSize - visibleHalfSpan,
	});
}

function clampViewportCenter({
	canvasHeight,
	canvasWidth,
	centerX,
	centerY,
	scale,
	viewportHeight,
	viewportWidth,
}: {
	canvasHeight: number;
	canvasWidth: number;
	centerX: number;
	centerY: number;
	scale: number;
	viewportHeight: number;
	viewportWidth: number;
}): { x: number; y: number } {
	return {
		x: getClampedCenterAxis({
			center: centerX,
			axisSize: canvasWidth,
			scale,
			viewportSize: viewportWidth,
		}),
		y: getClampedCenterAxis({
			center: centerY,
			axisSize: canvasHeight,
			scale,
			viewportSize: viewportHeight,
		}),
	};
}

/**
 * Room kept around the canvas when it fits the preview: half of a handle's hit area (HANDLE_HIT_AREA_SIZE
 * in handle-primitives.tsx), so the handles on a full-frame clip's edges stay inside the clipped viewport.
 */
export const PREVIEW_FIT_MARGIN = 9;

function getFitScale({
	canvasHeight,
	canvasWidth,
	viewportHeight,
	viewportWidth,
}: {
	canvasHeight: number;
	canvasWidth: number;
	viewportHeight: number;
	viewportWidth: number;
}): number {
	if (
		canvasHeight <= 0 ||
		canvasWidth <= 0 ||
		viewportHeight <= 0 ||
		viewportWidth <= 0
	) {
		return 1;
	}

	// A preview too small for the room uses all of it.
	const room = (size: number) => size > 4 * PREVIEW_FIT_MARGIN ? size - 2 * PREVIEW_FIT_MARGIN : size;
	return Math.min(room(viewportWidth) / canvasWidth, room(viewportHeight) / canvasHeight);
}

function getClampedZoom({ zoom }: { zoom: number }): number {
	return clamp({
		value: zoom,
		min: PREVIEW_ZOOM.min,
		max: PREVIEW_ZOOM.max,
	});
}

export function PreviewViewportProvider({
	children,
	value,
}: PreviewViewportProviderProps) {
	return (
		<PreviewViewportContext.Provider value={value}>
			{children}
		</PreviewViewportContext.Provider>
	);
}

export function usePreviewViewportState({
	canvasHeight,
	canvasWidth,
	viewportHeight,
	viewportRef,
	viewportWidth,
}: PreviewViewportStateOptions): PreviewViewportContextValue {
	const framing = useContext(PreviewFramingContext);
	if (!framing) throw new Error("usePreviewViewportState requires a PreviewFramingProvider");
	const { zoom, setZoomState, center: requestedCenter, setCenter } = framing;
	const [isPanning, setIsPanning] = useState(false);
	const [pointerCapture] = useState(() => new PreviewPointerCapture());
	const [pan] = useState(() => new PreviewPan(pointerCapture));

	const fitScale = useMemo(
		() =>
			getFitScale({
				canvasHeight,
				canvasWidth,
				viewportHeight,
				viewportWidth,
			}),
		[canvasHeight, canvasWidth, viewportHeight, viewportWidth],
	);
	const viewportScale = fitScale * zoom;
	const constrainCenter = useCallback(
		(center: { x: number; y: number } | null) => clampViewportCenter({
			canvasHeight,
			canvasWidth,
			centerX: center?.x ?? canvasWidth / 2,
			centerY: center?.y ?? canvasHeight / 2,
			scale: viewportScale,
			viewportHeight,
			viewportWidth,
		}),
		[canvasHeight, canvasWidth, viewportHeight, viewportScale, viewportWidth],
	);
	// The new viewport may constrain the displayed center more than the old one.
	const center = constrainCenter(requestedCenter);
	const centerRef = useCommittedRef(center);
	const previousZoom = useRef(zoom);
	useLayoutEffect(() => {
		if (previousZoom.current === zoom) return;
		previousZoom.current = zoom;
		setCenter((current) => current && constrainCenter(current));
	}, [constrainCenter, setCenter, zoom]);
	const geometry = useMemo(
		() => ({
			canvasHeight,
			canvasWidth,
			centerX: center.x,
			centerY: center.y,
			scale: viewportScale,
			viewportHeight,
			viewportWidth,
		}),
		[
			canvasHeight,
			canvasWidth,
			center.x,
			center.y,
			viewportHeight,
			viewportScale,
			viewportWidth,
		],
	);

	const scaleZoom = useCallback(({ factor }: { factor: number }) => {
		setZoomState((previousZoom) =>
			getClampedZoom({
				zoom: previousZoom * factor,
			}),
		);
	}, [setZoomState]);

	const panByScreenDelta = useCallback(
		({ deltaX, deltaY }: { deltaX: number; deltaY: number }) => {
			if (zoom <= 1 || (deltaX === 0 && deltaY === 0)) {
				return;
			}

			setCenter((previousCenter) => {
				const visibleCenter = constrainCenter(previousCenter);
				return constrainCenter({
					x: visibleCenter.x + deltaX / viewportScale,
					y: visibleCenter.y + deltaY / viewportScale,
				});
			});
		},
		[
			constrainCenter,
			setCenter,
			viewportScale,
			zoom,
		],
	);

	const resetPan = useCallback(() => {
		setCenter(null);
	}, [setCenter]);

	const fitToScreen = useCallback(() => {
		setZoomState(1);
		resetPan();
	}, [resetPan, setZoomState]);

	const zoomIn = useCallback(() => {
		setZoomState((previousZoom) =>
			getClampedZoom({
				zoom: previousZoom * PREVIEW_ZOOM.step,
			}),
		);
	}, [setZoomState]);

	const zoomOut = useCallback(() => {
		setZoomState((previousZoom) =>
			getClampedZoom({
				zoom: previousZoom / PREVIEW_ZOOM.step,
			}),
		);
	}, [setZoomState]);

	const setActualSize = useCallback(() => {
		const actualSizeZoom = fitScale > 0 ? 1 / fitScale : 1;
		setZoomState(
			getClampedZoom({
				zoom: actualSizeZoom,
			}),
		);
	}, [fitScale, setZoomState]);

	const setViewportPercent = useCallback(
		({ percent }: { percent: number }) => {
			const targetZoom = fitScale > 0 ? percent / 100 / fitScale : 1;
			setZoomState(getClampedZoom({ zoom: targetZoom }));
		},
		[fitScale, setZoomState],
	);

	const getViewportRect = useCallback(
		() => viewportRef.current?.getBoundingClientRect() ?? null,
		[viewportRef],
	);

	const screenToCanvasWithViewport = useCallback(
		({ clientX, clientY }: { clientX: number; clientY: number }) => {
			const viewportRect = getViewportRect();
			if (!viewportRect) return null;

			return screenToCanvas({
				clientX,
				clientY,
				geometry,
				viewportRect,
			});
		},
		[getViewportRect, geometry],
	);

	const canvasToOverlayWithViewport = useCallback(
		({ canvasX, canvasY }: { canvasX: number; canvasY: number }) =>
			canvasToOverlay({
				canvasX,
				canvasY,
				geometry,
			}),
		[geometry],
	);

	const positionToOverlayWithViewport = useCallback(
		({ positionX, positionY }: { positionX: number; positionY: number }) =>
			positionToOverlay({
				geometry,
				positionX,
				positionY,
			}),
		[geometry],
	);

	const getDisplayScaleWithViewport = useCallback(
		() => getDisplayScale({ geometry }),
		[geometry],
	);

	const getLogicalThresholdForScreenPixels = useCallback(
		({ screenPixels }: { screenPixels: number }) =>
			screenPixelsToLogicalThreshold({
				geometry,
				screenPixels,
			}),
		[geometry],
	);

	const [handTool, setHandTool] = useState(false);
	// Back at fit there is nothing to pan: the tool turns itself off.
	useEffect(() => {
		if (zoom <= 1) setHandTool(false);
	}, [zoom]);

	const handlePanPointerDown = useCallback(
		({ event }: { event: React.PointerEvent }) => {
			const target = viewportRef.current;
			const panButton = event.button === MIDDLE_MOUSE_BUTTON || (handTool && event.button === 0);
			if (!target || !panButton || zoom <= 1) {
				return false;
			}

			event.preventDefault();
			event.stopPropagation();

			const { pointerId, clientX, clientY } = event;
			if (pan.start(
				{ currentTarget: target, pointerId, clientX, clientY },
				centerRef.current,
				() => setIsPanning(false),
			)) setIsPanning(true);
			return true;
		},
		[centerRef, handTool, pan, viewportRef, zoom],
	);

	const handlePanPointerMove = useCallback(
		({ event }: { event: React.PointerEvent }) => {
			const center = pan.move(event, viewportScale);
			if (!center) return false;

			event.preventDefault();
			event.stopPropagation();

			setCenter(constrainCenter(center));
			return true;
		},
		[constrainCenter, pan, setCenter, viewportScale],
	);

	const handlePanPointerUp = useCallback(
		({ event }: { event: React.PointerEvent }) => {
			if (!pan.finish(event)) return false;
			setIsPanning(false);
			return true;
		},
		[pan],
	);

	useEffect(() => {
		setIsPanning(false);
		return () => {
			pan.finish();
		};
	}, [canvasHeight, canvasWidth, pan]);

	const sceneWidth = canvasWidth * viewportScale;
	const sceneHeight = canvasHeight * viewportScale;
	const sceneLeft = viewportWidth / 2 - center.x * viewportScale;
	const sceneTop = viewportHeight / 2 - center.y * viewportScale;
	const canPan = zoom > 1;
	const zoomPercent = Math.round(viewportScale * 100);

	return useMemo(
		() => ({
			pointerCapture,
			canPan,
			isAtActualSize: isNearlyEqual({
				leftValue: viewportScale,
				rightValue: 1,
				epsilon: IS_AT_ACTUAL_SIZE_EPSILON,
			}),
			isAtFit: isNearlyEqual({
				leftValue: zoom,
				rightValue: 1,
				epsilon: IS_AT_FIT_EPSILON,
			}),
			isPanning,
			sceneHeight,
			sceneLeft,
			sceneTop,
			sceneWidth,
			zoomPercent,
			viewSize: { width: viewportWidth, height: viewportHeight },
			canvasToOverlay: canvasToOverlayWithViewport,
			fitToScreen,
			getDisplayScale: getDisplayScaleWithViewport,
			handlePanPointerDown,
			handlePanPointerMove,
			handlePanPointerUp,
			handTool,
			setHandTool,
			panByScreenDelta,
			positionToOverlay: positionToOverlayWithViewport,
			resetPan,
			scaleZoom,
			screenPixelsToLogicalThreshold: getLogicalThresholdForScreenPixels,
			screenToCanvas: screenToCanvasWithViewport,
			setActualSize,
			setViewportPercent,
			zoomIn,
			zoomOut,
		}),
		[
			pointerCapture,
			canPan,
			viewportScale,
			zoom,
			isPanning,
			sceneHeight,
			sceneLeft,
			sceneTop,
			sceneWidth,
			viewportWidth,
			viewportHeight,
			zoomPercent,
			canvasToOverlayWithViewport,
			fitToScreen,
			getDisplayScaleWithViewport,
			handlePanPointerDown,
			handlePanPointerMove,
			handlePanPointerUp,
			handTool,
			panByScreenDelta,
			positionToOverlayWithViewport,
			resetPan,
			scaleZoom,
			getLogicalThresholdForScreenPixels,
			screenToCanvasWithViewport,
			setActualSize,
			setViewportPercent,
			zoomIn,
			zoomOut,
		],
	);
}

export function usePreviewViewport() {
	const context = useContext(PreviewViewportContext);
	if (!context) {
		throw new Error(
			"usePreviewViewport must be used within PreviewViewportProvider",
		);
	}

	return context;
}
