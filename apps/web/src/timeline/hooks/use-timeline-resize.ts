import { isLockedElement, lockedRefs } from "@/timeline/lock";
import { useHeardSnapPoints } from "@/timeline/hooks/use-heard-snap-points";
import { useCallback, useEffect, useReducer, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useShiftKey } from "@/hooks/use-shift-key";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import { useTimelineStore } from "@/timeline/timeline-store";
import {
	ResizeController,
	type ResizeConfig,
} from "@/timeline/controllers/resize-controller";
import type { ResizeSide } from "@/timeline/group-resize";
import type { SnapPoint } from "@/timeline/snapping";
import type { ElementRef } from "@/timeline";
import { showMainStartHint } from "@/timeline/main-start";
import { closeMainStartGap } from "@/timeline/close-gaps";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import { audioTrackOf } from "@/media/audio-track";
import { waveformCache } from "@/services/waveform-cache/service";
import { soundSpans } from "@/timeline/sound-edges";
import { toastLockedClips } from "@/timeline/locked-toast";

const NO_RESIZE_PINS: readonly ElementRef[] = [];

export type { ResizeSide };

interface UseTimelineResizeProps {
	zoomLevel: number;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
	/** The scrolling tracks area: a trim follows its scroll (edge scrolling) as well as the pointer. */
	tracksScrollRef?: React.RefObject<HTMLDivElement | null>;
}

export function useTimelineResize({
	zoomLevel,
	onSnapPointChange,
	tracksScrollRef,
}: UseTimelineResizeProps) {
	const editor = useEditor();
	const isShiftHeldRef = useShiftKey();
	const snappingEnabled = useTimelineStore((state) => state.snappingEnabled);
	const { selectedElements } = useElementSelection();
	const getHeard = useHeardSnapPoints();
	const findElement = ({ trackId, elementId }: ElementRef) => {
		const tracks = editor.scenes.getActiveScene().tracks;
		return [...tracks.overlay, tracks.main, ...tracks.audio].find((t) => t.id === trackId)?.elements.find((e) => e.id === elementId);
	};

	const config: ResizeConfig = {
		zoomLevel,
		snappingEnabled,
		isShiftHeld: () => isShiftHeldRef.current,
		getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getScenes: () => editor.scenes.getScenes(),
		getCurrentPlayheadTime: () => editor.playback.getCurrentTime(),
		getActiveProjectFps: () => editor.project.getActiveOrNull()?.settings.fps ?? null,
		selectedElements,
		getTracksViewport: () => tracksScrollRef?.current ?? null,
		discardPreview: () => editor.timeline.discardPreview(),
		beginPreviewGesture: editor.timeline.beginPreviewGesture,
		previewElements: (updates) => editor.timeline.previewElementUpdates({ updates }),
		commitElements: (updates) => editor.timeline.updateElements({ updates }),
		// With Ripple editing the clips after it follow, so no gap opens and nothing needs saying.
		onHeldAtMainStart: () => { if (!editor.command.isRippleEnabled) showMainStartHint("trim", () => closeMainStartGap(editor)); },
		onSnapPointChange,
		getHeard,
		getWords: (ref) => {
			const mediaId = (findElement(ref) as { mediaId?: unknown } | undefined)?.mediaId;
			return typeof mediaId === "string" ? editor.media.getAssets().find((asset) => asset.id === mediaId)?.words : undefined;
		},
		getSounds: (ref) => {
			const element = findElement(ref) as { mediaId?: unknown; sourceType?: unknown; sourceUrl?: unknown } | undefined;
			const mediaId = typeof element?.mediaId === "string" ? element.mediaId : null;
			const sourceKey = element?.sourceType === "library" && typeof element.sourceUrl === "string"
				? buildWaveformSourceKey({ kind: "library", id: element.sourceUrl })
				: mediaId !== null
					// The levels of the audio track the clip plays, as its waveform on screen.
					? buildWaveformSourceKey({ kind: "media", id: mediaId, track: audioTrackOf(editor.media.getAssets().find((asset) => asset.id === mediaId)) })
					: null;
			// Only levels already read for a waveform on screen: a trim never starts a decode.
			return sourceKey ? waveformCache.peekSourceSummary(sourceKey)?.then(soundSpans) : undefined;
		},
	};
	const configRef = useCommittedRef(config);
	const [controller] = useState(() => new ResizeController({ configRef }));
	const [resizePins, setResizePins] =
		useState<readonly ElementRef[]>(NO_RESIZE_PINS);
	const handleResizeStart = useCallback<ResizeController["onResizeStart"]>(
		(args) => {
			// The edge under the pointer is locked: it cannot follow the pointer, so nothing trims (the selection included).
			if (isLockedElement(args.track, args.element)) {
				toastLockedClips(1);
				return;
			}
			controller.onResizeStart(args);
			if (!controller.isResizing) return;
			const { track, element } = args;
			const selection = configRef.current.selectedElements;
			const grabbedIsSelected = selection.some(
				(ref) => ref.trackId === track.id && ref.elementId === element.id,
			);
			// Locked clips elsewhere in the selection keep their edges while the others trim (each edge trims on its own,
			// unlike a move, which keeps the group together and so stops whole); say so once.
			const locked = grabbedIsSelected ? lockedRefs(configRef.current.getSceneTracks(), selection).length : 0;
			if (locked > 0) toastLockedClips(locked);
			setResizePins(
				grabbedIsSelected
					? selection
					: [{ trackId: track.id, elementId: element.id }],
			);
		},
		[controller, configRef],
	);

	const [, rerender] = useReducer((n: number) => n + 1, 0);
	useEffect(() => controller.subscribe(rerender), [controller]);

	useEffect(() => () => controller.destroy(), [controller]);

	const getResizePointerX = useCallback(() => controller.getPointerX(), [controller]);

	return {
		isResizing: controller.isResizing,
		resizePins: controller.isResizing ? resizePins : NO_RESIZE_PINS,
		handleResizeStart,
		getResizePointerX,
	};
}
