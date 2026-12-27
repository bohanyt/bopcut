import { useCallback, useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { useHeardSnapPoints } from "@/timeline/hooks/use-heard-snap-points";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useShiftKey } from "@/hooks/use-shift-key";
import { clipBehind } from "@/timeline/cuts";
import { FineTrimController, type FineTrimConfig } from "@/timeline/controllers/fine-trim-controller";
import { touchPointerId } from "@/timeline/controllers/mouse-drag";
import type { TimelineTrackContent } from "@/timeline/components/timeline-track";
import { hideFineTrim, pickCut, refuseFineTrim, setFineTrimTool, showFineTrim, useFineTrimStore } from "@/timeline/fine-trim-store";
import type { SnapPoint } from "@/timeline/snapping";
import { useTimelineStore } from "@/timeline/timeline-store";

type OnElementMouseDown = React.ComponentProps<typeof TimelineTrackContent>["onElementMouseDown"];

/** Rolling a cut by hand, and the Roll, Slip and Slide tools on the clips. */
export function useFineTrim({ zoomLevel, tracksScrollRef, onSnapPointChange, onElementMouseDown }: {
	zoomLevel: number;
	tracksScrollRef: RefObject<HTMLDivElement | null>;
	onSnapPointChange?: (snapPoint: SnapPoint | null) => void;
	/** What a press on a clip does with the normal pointer. */
	onElementMouseDown: OnElementMouseDown;
}) {
	const editor = useEditor();
	const isShiftHeldRef = useShiftKey();
	const snappingEnabled = useTimelineStore((state) => state.snappingEnabled);
	const getHeard = useHeardSnapPoints();
	const config: FineTrimConfig = {
		zoomLevel,
		snappingEnabled,
		isShiftHeld: () => isShiftHeldRef.current,
		getSceneTracks: () => editor.scenes.getActiveScene().tracks,
		getCurrentPlayheadTime: () => editor.playback.getCurrentTime(),
		getActiveProjectFps: () => editor.project.getActiveOrNull()?.settings.fps ?? null,
		getTracksViewport: () => tracksScrollRef.current,
		beginPreviewGesture: editor.timeline.beginPreviewGesture,
		start: (request) => editor.timeline.startFineTrim(request),
		preview: (edit) => editor.timeline.previewFineTrim(edit),
		commit: (edit) => { editor.timeline.commitFineTrim(edit); },
		// What was dragged is what the arrows move next: the clip, or with the Roll tool the cut.
		onStart: ({ kind, ref, before }) => {
			if (kind !== "roll") editor.selection.setSelectedElements({ elements: [ref] });
			else if (before && useFineTrimStore.getState().tool === "roll") pickCut({ trackId: ref.trackId, before: before.elementId, after: ref.elementId });
		},
		onShow: (view) => (view ? showFineTrim(view) : hideFineTrim()),
		onRefuse: refuseFineTrim,
		onSnapPointChange,
		getHeard,
	};
	const configRef = useCommittedRef(config);
	const [controller] = useState(() => new FineTrimController({ configRef }));
	const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller]);
	const getTrim = useCallback(() => controller.trim, [controller]);
	const trim = useSyncExternalStore(subscribe, getTrim, getTrim);

	useEffect(() => () => {
		controller.destroy();
		// Another project, or the editor closed: the next timeline opens with the normal pointer.
		setFineTrimTool(null);
		pickCut(null);
		hideFineTrim();
	}, [controller]);

	const onCutPress = useCallback<FineTrimController["press"]>((press) => controller.press(press), [controller]);

	const normalPress = useCommittedRef(onElementMouseDown);
	const onClipPress = useCallback<OnElementMouseDown>((params) => {
		const { event, element, track } = params;
		const { tool } = useFineTrimStore.getState();
		const { button, ctrlKey, metaKey, shiftKey } = event;
		// Ctrl, Cmd and Shift select, and the right button opens the menu, as with the normal pointer.
		if (!tool || button !== 0 || ctrlKey || metaKey || shiftKey) return normalPress.current(params);
		const ref = { trackId: track.id, elementId: element.id };
		if ("pointerType" in event) {
			// A mouse goes on with its mouse down. A finger takes a selected clip; another one pans or is tapped.
			if (touchPointerId(event as unknown as PointerEvent) === undefined || !editor.selection.getSelectedElements().some(({ elementId }) => elementId === element.id)) return;
		}
		controller.press({ event, kind: tool, ref: clipBehind({ tracks: editor.scenes.getActiveScene().tracks, ref }) });
	}, [controller, editor, normalPress]);

	return {
		/** A drag is under way. */
		isFineTrimming: trim !== null,
		/** One that scrolls the timeline at its edges: a slip's clip stays in place. */
		scrollsAtEdges: trim !== null && trim.kind !== "slip",
		getFineTrimPointerX: controller.getPointerX,
		onCutPress,
		onClipPress,
	};
}
