import { useEffect, useReducer, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useKeyframeSelection } from "./use-keyframe-selection";
import {
	KeyframeDragController,
	type KeyframeDragConfig,
	type KeyframeDragState,
} from "@/timeline/controllers/keyframe-drag-controller";
import type { TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";
import { lockedElementIds } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { ownKeyframes, toastFollows } from "@/timeline/follow-toast";

export type { KeyframeDragState };

export function useKeyframeDrag({
	zoomLevel,
	element,
	displayedStartTime,
}: {
	zoomLevel: number;
	element: TimelineElement;
	displayedStartTime: MediaTime;
}) {
	const editor = useEditor();
	const {
		selectedKeyframes,
		isKeyframeSelected,
		setKeyframeSelection,
		toggleKeyframeSelection,
		selectKeyframeRange,
	} = useKeyframeSelection();

	const isLocked = () => {
		const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
		return !!tracks && lockedElementIds(tracks).has(element.id);
	};
	const config: KeyframeDragConfig = {
		zoomLevel,
		element,
		displayedStartTime,
		getFps: () => editor.project.getActiveOrNull()?.settings.fps ?? null,
		selectedKeyframes,
		isKeyframeSelected,
		setKeyframeSelection,
		toggleKeyframeSelection,
		selectKeyframeRange,
		// A locked clip's keyframes do not drag (the press still selects them); the commit checks again.
		refuseDrag: () => {
			if (!isLocked()) return false;
			toastLockedClips(1);
			return true;
		},
		executeCommand: (command) => {
			// Locked mid-drag: the keyframes go back, and the person is told why.
			if (isLocked()) {
				toastLockedClips(1);
				return;
			}
			editor.command.execute({ command });
		},
		beginPreviewGesture: editor.timeline.beginPreviewGesture,
		seek: ({ time }) => editor.playback.seek({ time }),
		getTotalDuration: () => editor.timeline.getTotalDuration(),
	};
	const configRef = useCommittedRef(config);
	const [controller] = useState(
		() => new KeyframeDragController({ configRef }),
	);

	const [, rerender] = useReducer((n: number) => n + 1, 0);
	useEffect(() => controller.subscribe(rerender), [controller]);

	useEffect(() => () => controller.destroy(), [controller]);

	// The keyframes of a property that follows another clip are that one's: a press says so, and a click only moves the playhead to them.
	const handleKeyframeMouseDown: typeof controller.onKeyframeMouseDown = ({ event, keyframes }) => {
		const { own, held } = ownKeyframes(element, keyframes);
		if (own.length > 0 || !held) return controller.onKeyframeMouseDown({ event, keyframes: own });
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		toastFollows(editor, held);
	};
	const handleKeyframeClick: typeof controller.onKeyframeClick = ({ event, keyframes, orderedKeyframes, indicatorTime }) => {
		const { own, held } = ownKeyframes(element, keyframes);
		// Enter and Space click without a press.
		if (own.length === 0 && held && event.detail === 0) toastFollows(editor, held);
		controller.onKeyframeClick({ event, keyframes: own, orderedKeyframes: ownKeyframes(element, orderedKeyframes).own, indicatorTime });
	};

	return {
		keyframeDragState: controller.keyframeDragState,
		handleKeyframeMouseDown,
		handleKeyframeClick,
		getVisualOffsetPx: controller.getVisualOffsetPx,
	};
}
