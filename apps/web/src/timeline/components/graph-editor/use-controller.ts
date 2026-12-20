"use client";

import { useI18n } from "@/i18n/provider";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useEditor } from "@/editor/use-editor";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { registerCanceller } from "@/editor/cancel-interaction";
import type { NormalizedCubicBezier } from "@/animation/types";
import { isLeafChannelData } from "@/animation/channel-data";
import { isScalarChannel } from "@/animation/interpolation";
import { useKeyframeSelection } from "@/timeline/hooks/element/use-keyframe-selection";
import {
	applyGraphEditorSegmentPreview,
	buildGraphEditorSegmentPatches,
	bounceSegments,
	resolveGraphEditorSelectionState,
	type GraphEditorSelectionState,
} from "./session";

/** Whether the toolbar's graph editor is open: a keyframe's menu opens it too. */
export const useGraphEditorOpen = create<{ open: boolean }>(() => ({ open: false }));
const setOpen = (open: boolean) => useGraphEditorOpen.setState({ open });

export function useGraphEditorController() {
	const { t } = useI18n();
	const editor = useEditor();
	const { selectedKeyframes } = useKeyframeSelection();
	// Without a keyframe there is no curve to follow through a preview: every move of a drag is one.
	const hasKeyframe = selectedKeyframes.length > 0;
	const renderTracks = useEditor(
		(currentEditor) =>
			(hasKeyframe ? currentEditor.timeline.getPreviewTracks() : null) ??
			currentEditor.scenes.getActiveScene().tracks,
	);
	const open = useGraphEditorOpen((state) => state.open);
	const [activeComponentKey, setActiveComponentKey] = useState<string | null>(
		null,
	);
	const hasPreviewRef = useRef(false);

	const state = useMemo<GraphEditorSelectionState>(
		() =>
			resolveGraphEditorSelectionState({
				tracks: renderTracks,
				selectedKeyframes,
				preferredComponentKey: activeComponentKey,
			}),
		[activeComponentKey, renderTracks, selectedKeyframes],
	);

	const stateKey =
		state.status === "ready"
			? `${state.trackId}:${state.elementId}:${state.activeComponentKey}:${state.segments
					.map(
						(segment) =>
							`${segment.propertyPath}:${segment.keyframeId}:${segment.context.componentKey}`,
					)
					.join("|")}`
			: `${state.status}:${state.reason}:${state.activeComponentKey ?? "none"}`;
	const previousStateKeyRef = useRef(stateKey);

	const discardPreview = useCallback(() => {
		if (!hasPreviewRef.current) {
			return;
		}

		editor.timeline.discardPreview();
		hasPreviewRef.current = false;
	}, [editor]);

	useEffect(() => {
		if (hasPreviewRef.current && previousStateKeyRef.current !== stateKey) {
			discardPreview();
		}

		previousStateKeyRef.current = stateKey;
	}, [discardPreview, stateKey]);

	useEffect(() => {
		if (!open) {
			return;
		}

		return registerCanceller({
			fn: () => {
				discardPreview();
				setOpen(false);
			},
		});
	}, [discardPreview, open]);

	const handleOpenChange = useCallback(
		(nextOpen: boolean) => {
			if (!nextOpen) {
				discardPreview();
			}

			setOpen(nextOpen);
		},
		[discardPreview],
	);

	const handleActiveComponentKeyChange = useCallback(
		(nextComponentKey: string) => {
			discardPreview();
			setActiveComponentKey(nextComponentKey);
		},
		[discardPreview],
	);

	const handlePreviewValue = useCallback(
		(nextValue: NormalizedCubicBezier) => {
			if (state.status !== "ready") {
				return;
			}

			const nextAnimations = state.segments.reduce(
				(animations, segment) =>
					applyGraphEditorSegmentPreview({ animations, segment, cubicBezier: nextValue }),
				state.element.animations,
			);
			editor.timeline.previewElements({
				updates: [
					{
						trackId: state.trackId,
						elementId: state.elementId,
						updates: { animations: nextAnimations },
					},
				],
			});
			hasPreviewRef.current = true;
		},
		[editor, state],
	);

	const handleCommitValue = useCallback(
		(nextValue: NormalizedCubicBezier) => {
			if (state.status !== "ready") {
				return;
			}

			editor.timeline.updateKeyframeCurves({
				// The same per-channel patches as the preview, so a commit keeps what was shown.
				keyframes: state.segments.flatMap((segment) =>
					buildGraphEditorSegmentPatches({ segment, cubicBezier: nextValue }).map(
						({ context, keyframeId, patch }) => ({
							trackId: state.trackId,
							elementId: state.elementId,
							propertyPath: segment.propertyPath,
							componentKey: context.componentKey,
							keyframeId,
							patch,
						}),
					),
				),
			});
			hasPreviewRef.current = false;
		},
		[editor, state],
	);

	// A bounce needs a single number to move (not a color's channels).
	const canBounce =
		state.status === "ready" &&
		state.segments.some((segment) => {
			const data = state.element.animations?.[segment.propertyPath];
			return isLeafChannelData(data) && isScalarChannel(data);
		});

	const handleBounce = useCallback(() => {
		if (state.status !== "ready") {
			return;
		}

		// Keys are added to the stored clip, not to a curve being previewed.
		discardPreview();
		const stored = editor.timeline.getElementsWithTracks({
			elements: [{ trackId: state.trackId, elementId: state.elementId }],
		})[0]?.element;
		if (!stored) {
			return;
		}

		const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
		if (tracks && lockedRefs(tracks, [{ trackId: state.trackId, elementId: state.elementId }]).length) {
			toastLockedClips(1);
			return;
		}
		const animations = bounceSegments({ element: stored, segments: state.segments });
		if (animations === stored.animations) {
			return;
		}

		editor.timeline.updateElements({
			updates: [
				{
					trackId: state.trackId,
					elementId: state.elementId,
					patch: { animations },
				},
			],
		});
	}, [discardPreview, editor, state]);

	const message = state.status === "ready" ? "" : t(state.messageKey);

	return {
		open,
		onOpenChange: handleOpenChange,
		canOpen: state.status === "ready",
		tooltip: state.status === "ready" ? t("graph.open") : message,
		message,
		state,
		onActiveComponentKeyChange: handleActiveComponentKeyChange,
		onPreviewValue: handlePreviewValue,
		onCommitValue: handleCommitValue,
		onCancelPreview: discardPreview,
		canBounce,
		onBounce: handleBounce,
	};
}
