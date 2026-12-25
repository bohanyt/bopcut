"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { getBrowserTranslator } from "@/i18n/browser";
import { useKeybindingsStore } from "@/actions/keybindings-store";

import { useEffect, useState } from "react";
import { pageEditorStyle } from "@/editor/editor-style";
import { useRippleMode } from "@/timeline/ripple-mode";
import { useTimelineStore } from "@/timeline/timeline-store";
import { leaveFineTrim, setFineTrimTool } from "@/timeline/fine-trim-store";
import { useActionHandler } from "@/actions/use-action-handler";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { closeGapAtPlayhead } from "@/timeline/close-gaps";
import { changeGroup } from "@/preview/group-actions";
import { detachClips } from "@/attach/actions";
import { startAttachPick } from "@/attach/pick";
import { invokeAction } from "@/actions/registry";
import { useEditor } from "@/editor/use-editor";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import {
	addMediaTime,
	type MediaTime,
	maxMediaTime,
	mediaTime,
	mediaTimeFromSeconds,
	minMediaTime,
	roundFrameTime,
	subMediaTime,
	TICKS_PER_SECOND,
	ZERO_MEDIA_TIME,
} from "@/wasm";
import { useKeyframeSelection } from "@/timeline/hooks/element/use-keyframe-selection";
import { getElementsAtTime, hasMediaId } from "@/timeline";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { canToggleSourceAudio } from "@/timeline/audio-separation";
import {
	activateScope,
	clearActiveScope,
	type ScopeEntry,
} from "@/selection/scope";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { toggleSelectedKeyframeLanes } from "@/timeline/keyframe-lanes";
import { isMulticamScene } from "@/multicam/angles";
import { isCompoundElement } from "@/timeline/compound";
import { putClipsIn3dScene } from "@/timeline/scene3d-actions";
import { closeAngles } from "@/multicam/angles-store";
import { anglesShow } from "@/multicam/choose-angle";
import { endFreeView } from "@/preview/free-view-store";
import { elementsBesidePlayhead } from "@/timeline/beside-playhead";
import { toast } from "sonner";
import { cutMarkedRangeInEditor, markRangeIn, markRangeOut } from "@/editing/cut-marked-range";
import { useRangeMarksStore } from "@/editing/range-marks-store";
import { nextShuttleRate, shuttleLabel } from "./shuttle";
import { pastedNames, planPasteAttributes } from "@/clipboard/paste-attributes";
import { mediaHere } from "@/clipboard/media-here";
import { elementLutIds, withElementMedia } from "@/timeline/element-media";
import { planPasteEasing } from "@/clipboard/paste-easing";
import { freezeFrameAtPlayhead } from "@/timeline/freeze-frame-action";
import { slowDownHere } from "@/speed/components/slow-down-here";
import { makeCover } from "@/cover/make-cover";
import { splitNeedsSelection, splitWithFeedback } from "@/timeline/split-at-playhead";
import { sourceViewTakes } from "@/media/source-view";
import { cutTimes, markerTimes, stepToPoint } from "@/timeline/edit-points";
import { planNudge } from "@/editing/nudge";
import { marksOf } from "@/editing/range-marks-store";

export function useEditorActions() {
	const editor = useEditor();
	const { selectedElements, setElementSelection } = useElementSelection();
	const { selectedKeyframes } = useKeyframeSelection();
	const selectedMaskPointSelection = useEditor((e) =>
		e.selection.getSelectedMaskPointSelection(),
	);
	const toggleSnapping = useTimelineStore((s) => s.toggleSnapping);
	const ripple = useRippleMode();
	// CapCut's Delete left and Delete right close the gap on its main track: also in a project without that
	// on, but not where the person turned it off.
	const trimAsCapCut = <T,>(trim: () => T): T =>
		(pageEditorStyle() === "capcut" && !ripple.onMain && ripple.scope === "off" ? editor.command.withRipple(trim, "main") : trim());
	const hasTimelineSelection =
		selectedElements.length > 0 ||
		selectedKeyframes.length > 0 ||
		selectedMaskPointSelection !== null;
	const hasTimelineSelectionRef = useCommittedRef(hasTimelineSelection);
	const clearTimelineSelectionRef = useCommittedRef(() => {
		editor.selection.clearSelection();
	});
	const clearTimelineActiveSelectionRef = useCommittedRef(() => {
		editor.selection.clearMostSpecificSelection();
	});
	const [timelineScope] = useState<ScopeEntry>(() => ({
		hasSelection: () => hasTimelineSelectionRef.current,
		clear: () => {
			clearTimelineSelectionRef.current();
		},
		clearActive: () => {
			clearTimelineActiveSelectionRef.current();
		},
	}));

	useEffect(() => {
		if (!hasTimelineSelection) {
			return;
		}

		return activateScope({ entry: timelineScope });
	}, [hasTimelineSelection, timelineScope]);

	// Keyboard moves land on the project's frame grid: whole seconds are not whole frames at
	// 29.97 fps, and a split at the playhead must stay on a frame. The end of the timeline stays reachable.
	const navigate = ({ time }: { time: MediaTime }) => {
		const end = editor.timeline.getTotalDuration();
		const onGrid = roundFrameTime({ time, fps: editor.project.getActive().settings.fps });
		editor.playback.seek({ time: time >= end ? end : minMediaTime({ a: end, b: maxMediaTime({ a: ZERO_MEDIA_TIME, b: onGrid }) }) });
		editor.playback.revealPlayhead();
	};

	useActionHandler("record-voice-over", () => editor.voiceOver.toggle(), undefined);

	useActionHandler(
		"toggle-play",
		() => {
			// A voice-over take ends first, even with a recording open in the source view.
			if (editor.voiceOver.isCapturing()) void editor.voiceOver.stop();
			else if (!sourceViewTakes("toggle-play")) editor.playback.toggle();
		},
		undefined,
	);

	const shuttle = (direction: 1 | -1) => {
		if (editor.voiceOver.isCapturing()) return;
		const { playback } = editor;
		playback.setRate(nextShuttleRate({ playing: playback.getIsPlaying(), rate: playback.getRate(), direction }));
		if (!playback.getIsPlaying()) playback.play();
		if (playback.getIsPlaying()) toast(shuttleLabel(playback.getRate()), { id: "shuttle-rate", duration: 900 });
	};
	useActionHandler("shuttle-forward", () => sourceViewTakes("shuttle-forward") || shuttle(1), undefined);
	useActionHandler("shuttle-backward", () => sourceViewTakes("shuttle-backward") || shuttle(-1), undefined);
	useActionHandler(
		"shuttle-stop",
		() => {
			if (editor.voiceOver.isCapturing()) void editor.voiceOver.stop();
			else if (!sourceViewTakes("shuttle-stop")) editor.playback.pause();
		},
		undefined,
	);

	useActionHandler(
		"stop-playback",
		() => {
			// As Space and Escape do while a voice-over records: the take ends, the playhead stays where it is.
			if (editor.voiceOver.isCapturing()) {
				void editor.voiceOver.stop();
				return;
			}
			if (sourceViewTakes("stop-playback")) return;
			if (editor.playback.getIsPlaying()) {
				editor.playback.toggle();
			}
			editor.playback.seek({ time: ZERO_MEDIA_TIME });
		},
		undefined,
	);

	useActionHandler(
		"seek-forward",
		(args) => {
			const seconds = args?.seconds ?? 1;
			if (sourceViewTakes("seek-forward", seconds)) return;
			const delta = mediaTimeFromSeconds({ seconds });
			navigate({
				time: minMediaTime({
					a: editor.timeline.getTotalDuration(),
					b: addMediaTime({
						a: editor.playback.getCurrentTime(),
						b: delta,
					}),
				}),
			});
		},
		undefined,
	);

	useActionHandler(
		"seek-backward",
		(args) => {
			const seconds = args?.seconds ?? 1;
			if (sourceViewTakes("seek-backward", seconds)) return;
			const delta = mediaTimeFromSeconds({ seconds });
			navigate({
				time: maxMediaTime({
					a: ZERO_MEDIA_TIME,
					b: subMediaTime({
						a: editor.playback.getCurrentTime(),
						b: delta,
					}),
				}),
			});
		},
		undefined,
	);

	useActionHandler(
		"frame-step-forward",
		() => {
			if (sourceViewTakes("frame-step-forward")) return;
			const fps = editor.project.getActive().settings.fps;
			const ticksPerFrame = mediaTime({
				ticks: Math.round(
					(TICKS_PER_SECOND * fps.denominator) / fps.numerator,
				),
			});
			navigate({
				time: minMediaTime({
					a: editor.timeline.getTotalDuration(),
					b: addMediaTime({
						a: editor.playback.getCurrentTime(),
						b: ticksPerFrame,
					}),
				}),
			});
		},
		undefined,
	);

	useActionHandler(
		"frame-step-backward",
		() => {
			if (sourceViewTakes("frame-step-backward")) return;
			const fps = editor.project.getActive().settings.fps;
			const ticksPerFrame = mediaTime({
				ticks: Math.round(
					(TICKS_PER_SECOND * fps.denominator) / fps.numerator,
				),
			});
			navigate({
				time: maxMediaTime({
					a: ZERO_MEDIA_TIME,
					b: subMediaTime({
						a: editor.playback.getCurrentTime(),
						b: ticksPerFrame,
					}),
				}),
			});
		},
		undefined,
	);

	useActionHandler(
		"jump-forward",
		(args) => {
			const seconds = args?.seconds ?? 5;
			if (sourceViewTakes("jump-forward", seconds)) return;
			const delta = mediaTimeFromSeconds({ seconds });
			navigate({
				time: minMediaTime({
					a: editor.timeline.getTotalDuration(),
					b: addMediaTime({
						a: editor.playback.getCurrentTime(),
						b: delta,
					}),
				}),
			});
		},
		undefined,
	);

	useActionHandler(
		"jump-backward",
		(args) => {
			const seconds = args?.seconds ?? 5;
			if (sourceViewTakes("jump-backward", seconds)) return;
			const delta = mediaTimeFromSeconds({ seconds });
			navigate({
				time: maxMediaTime({
					a: ZERO_MEDIA_TIME,
					b: subMediaTime({
						a: editor.playback.getCurrentTime(),
						b: delta,
					}),
				}),
			});
		},
		undefined,
	);

	useActionHandler(
		"goto-start",
		() => {
			if (sourceViewTakes("goto-start")) return;
			navigate({ time: ZERO_MEDIA_TIME });
		},
		undefined,
	);

	useActionHandler(
		"goto-end",
		() => {
			navigate({ time: editor.timeline.getTotalDuration() });
		},
		undefined,
	);

	// Down and Up: the next or previous cut on any track. Shift+M and Ctrl+Shift+M: the next or previous marker.
	const goToPoint = (points: readonly MediaTime[], direction: 1 | -1) => {
		const time = stepToPoint({ points, time: editor.playback.getCurrentTime(), direction });
		if (time !== undefined) navigate({ time });
	};
	const cutsHere = () => cutTimes({ tracks: editor.scenes.getActiveScene().tracks, fps: editor.project.getActive().settings.fps });
	const markersHere = () => markerTimes({ bookmarks: editor.scenes.getActiveScene().bookmarks, fps: editor.project.getActive().settings.fps });
	useActionHandler("next-cut", () => goToPoint(cutsHere(), 1), undefined);
	useActionHandler("previous-cut", () => goToPoint(cutsHere(), -1), undefined);
	useActionHandler("next-marker", () => goToPoint(markersHere(), 1), undefined);
	useActionHandler("previous-marker", () => goToPoint(markersHere(), -1), undefined);

	// Alt+Left and Alt+Right (Shift for five frames): one Undo step for each press.
	const nudge = (frames: number) => {
		if (editor.selection.getActiveSelectionKind() !== "elements") return;
		const plan = planNudge({
			tracks: editor.scenes.getActiveScene().tracks,
			selected: editor.selection.getSelectedElements(),
			frames,
			fps: editor.project.getActive().settings.fps,
		});
		if (!plan) return;
		if ("locked" in plan) return toastLockedClips(plan.locked);
		if ("blocked" in plan) return void toast.info(getBrowserTranslator()("timeline.nudgeBlocked"), { id: "nudge-blocked" });
		editor.timeline.moveElements({ moves: plan.moves });
	};
	useActionHandler("nudge-right", () => nudge(1), undefined);
	useActionHandler("nudge-left", () => nudge(-1), undefined);
	useActionHandler("nudge-right-more", () => nudge(5), undefined);
	useActionHandler("nudge-left-more", () => nudge(-5), undefined);

	useActionHandler(
		"split",
		() => {
			const currentTime = editor.playback.getCurrentTime();
			const elements = getElementsAtTime({
				tracks: editor.scenes.getActiveScene().tracks,
				time: currentTime,
			});
			splitWithFeedback(editor, {
				elements,
				splitTime: currentTime,
				selected: selectedElements,
			});
		},
		undefined,
	);

	useActionHandler(
		"split-selected",
		() => {
			if (selectedElements.length === 0) return splitNeedsSelection();

			splitWithFeedback(editor, {
				elements: selectedElements,
				splitTime: editor.playback.getCurrentTime(),
			});
		},
		undefined,
	);

	useActionHandler(
		"split-left",
		() => {
			if (selectedElements.length === 0) return splitNeedsSelection();

			const [first, rippled] = trimAsCapCut(() => {
				const [kept] = splitWithFeedback(editor, {
					elements: selectedElements,
					splitTime: editor.playback.getCurrentTime(),
					retainSide: "right",
				});
				return [kept, kept !== undefined && editor.command.ripplesOn(kept.trackId)] as const;
			});
			const moved = rippled ? editor.timeline.getElementsWithTracks({ elements: [first] })[0] : undefined;
			if (moved) editor.playback.seek({ time: moved.element.startTime });
		},
		undefined,
	);

	// While a recording is open in the preview (#1726), I and O mark its part instead.
	useActionHandler("mark-in", () => sourceViewTakes("mark-in") || markRangeIn(editor), undefined);
	useActionHandler("mark-out", () => sourceViewTakes("mark-out") || markRangeOut(editor), undefined);
	useActionHandler("clear-range-marks", () => useRangeMarksStore.getState().clear(), undefined);
	useActionHandler(
		"cut-marked-range",
		(_args, trigger) => {
			// Shift+Delete with nothing marked: the selected clips go and later clips move back, as Ripple Delete.
			const marks = marksOf(useRangeMarksStore.getState().marks, editor.scenes.getActiveSceneOrNull()?.id);
			const marked = marks?.in !== undefined && marks.out !== undefined;
			if (trigger === "keypress" && !marked && editor.selection.getActiveSelectionKind() === "elements" && editor.selection.getSelectedElements().length > 0) {
				invokeAction("ripple-delete-selected", undefined, trigger);
				return;
			}
			void cutMarkedRangeInEditor(editor);
		},
		undefined,
	);

	// Q, then the rest moves back to where the clip started: the hole closes without ripple editing,
	// and nothing else moves. The playhead goes to the join, so playing on checks it.
	useActionHandler(
		"split-left-close",
		() => {
			if (selectedElements.length === 0) return splitNeedsSelection();

			const rightSideElements = splitWithFeedback(editor, {
				elements: selectedElements,
				splitTime: editor.playback.getCurrentTime(),
				retainSide: "right",
				closeGap: true,
			});
			const first = rightSideElements.length > 0
				? editor.timeline.getElementsWithTracks({ elements: [rightSideElements[0]] })[0]
				: undefined;
			if (first) editor.playback.seek({ time: first.element.startTime });
		},
		undefined,
	);

	// The gap at the playhead, on a selected clip's track or else Main (#1722).
	useActionHandler(
		"close-gap",
		() => { closeGapAtPlayhead(editor); },
		undefined,
	);

	useActionHandler(
		"freeze-frame",
		() => {
			void freezeFrameAtPlayhead(editor).then((outcome) => {
				const t = getBrowserTranslator();
				if (outcome === "noClip") toast.info(t("timeline.freezeNoClip"));
				else if (outcome === "locked") toastLockedClips(1);
				else if (outcome === "failed") toast.error(t("timeline.freezeFailed"));
			});
		},
		undefined,
	);

	useActionHandler(
		"add-transition",
		() => {
			const { editorStyle: style } = useKeybindingsStore.getState();
			// With the picker's tiles and the transition op: loaded on first use, as the Transitions tab is.
			void import("@/timeline/components/transitions-view").then(({ addLastTransition }) => addLastTransition({ editor, t: getBrowserTranslator(), style }));
		},
		undefined,
	);
	useActionHandler("slow-down-here", () => slowDownHere(editor), undefined);
	useActionHandler("make-cover", () => { void makeCover(editor); }, undefined);

	useActionHandler(
		"split-right",
		() => {
			if (selectedElements.length === 0) return splitNeedsSelection();

			trimAsCapCut(() => splitWithFeedback(editor, {
				elements: selectedElements,
				splitTime: editor.playback.getCurrentTime(),
				retainSide: "left",
			}));
		},
		undefined,
	);

	// Premiere Pro's ripple trims: always ripple, whatever the ripple editing toggle says. As there, with
	// nothing selected they trim the clips under the playhead (every track is targeted by default).
	const rippleTrim = (retainSide: "left" | "right") => {
		const time = editor.playback.getCurrentTime();
		const elements = selectedElements.length > 0
			? selectedElements
			: getElementsAtTime({ tracks: editor.scenes.getActiveScene().tracks, time });
		const kept = editor.command.named("history.rippleTrim", () => editor.command.withRipple(() =>
			splitWithFeedback(editor, { elements, splitTime: time, retainSide }),
		));
		if (retainSide === "left") return;
		// The playhead goes to the join, as Q does in Premiere.
		const [first] = editor.timeline.getElementsWithTracks({ elements: kept })
			.map(({ element }) => element.startTime)
			.sort((a, b) => a - b);
		if (first !== undefined) editor.playback.seek({ time: first });
	};
	useActionHandler("ripple-trim-left", () => rippleTrim("right"), undefined);
	useActionHandler("ripple-trim-right", () => rippleTrim("left"), undefined);

	useActionHandler(
		"delete-selected",
		() => {
			switch (editor.selection.getActiveSelectionKind()) {
				case "mask-points":
					if (!selectedMaskPointSelection) {
						return;
					}
					editor.timeline.deleteFreeformPathMaskPoints({
						trackId: selectedMaskPointSelection.trackId,
						elementId: selectedMaskPointSelection.elementId,
						maskId: selectedMaskPointSelection.maskId,
						pointIds: selectedMaskPointSelection.pointIds,
					});
					return;
				case "keyframes":
					if (selectedKeyframes.length === 0) {
						return;
					}
					editor.timeline.removeKeyframes({ keyframes: selectedKeyframes, clearSelection: true });
					return;
				case "elements":
					if (selectedElements.length === 0) {
						return;
					}
					editor.timeline.deleteElements({
						elements: selectedElements,
					});
					return;
				default:
					return;
			}
		},
		undefined,
	);

	// Ripple Delete: what Delete does, and later clips move back into the space.
	useActionHandler(
		"ripple-delete-selected",
		(_args, trigger) => {
			const remove = () => editor.command.withRipple(() => invokeAction("delete-selected", undefined, trigger));
			// Only clips ripple: selected keys or mask points are deleted, under Delete's own name.
			return editor.selection.getActiveSelectionKind() === "elements" ? editor.command.named("history.rippleDelete", remove) : remove();
		},
		undefined,
	);

	useActionHandler(
		"toggle-source-audio",
		() => {
			if (selectedElements.length !== 1) {
				return;
			}

			const selectedElement = editor.timeline.getElementsWithTracks({
				elements: selectedElements,
			})[0];
			if (!selectedElement) {
				return;
			}

			const mediaAsset = (() => {
				const { element } = selectedElement;
				if (!hasMediaId(element)) {
					return null;
				}

				return (
					editor.media
						.getAssets()
						.find((asset) => asset.id === element.mediaId) ?? null
				);
			})();
			if (!canToggleSourceAudio(selectedElement.element, mediaAsset)) {
				return;
			}

			editor.timeline.toggleSourceAudioSeparation({
				trackId: selectedElement.track.id,
				elementId: selectedElement.element.id,
			});
		},
		undefined,
	);

	useActionHandler(
		"select-all",
		() => {
			const scene = editor.scenes.getActiveScene();
			const allElements = [
				...scene.tracks.overlay,
				scene.tracks.main,
				...scene.tracks.audio,
			].flatMap((track) =>
				track.elements.map((element) => ({
					trackId: track.id,
					elementId: element.id,
				})),
			);
			setElementSelection({ elements: allElements });
		},
		undefined,
	);

	useActionHandler(
		"select-right-of-playhead",
		() => setElementSelection({ elements: elementsBesidePlayhead({ tracks: editor.scenes.getActiveScene().tracks, time: editor.playback.getCurrentTime(), side: "right" }) }),
		undefined,
	);

	// On the tracks of the clips selected now (Ctrl+Shift+click picks a whole track); with none, on every track.
	const besideOnSelectedTracks = (side: "left" | "right") => {
		const picked = new Set(editor.selection.getSelectedElements().map(({ trackId }) => trackId));
		setElementSelection({ elements: elementsBesidePlayhead({
			tracks: editor.scenes.getActiveScene().tracks, time: editor.playback.getCurrentTime(), side,
			...(picked.size && { onTracks: picked }),
		}) });
	};
	useActionHandler("select-right-on-selected-tracks", () => besideOnSelectedTracks("right"), undefined);
	useActionHandler("select-left-on-selected-tracks", () => besideOnSelectedTracks("left"), undefined);

	useActionHandler(
		"select-left-of-playhead",
		() => setElementSelection({ elements: elementsBesidePlayhead({ tracks: editor.scenes.getActiveScene().tracks, time: editor.playback.getCurrentTime(), side: "left" }) }),
		undefined,
	);

	useActionHandler(
		"cancel-interaction",
		() => {
			if (cancelInteraction()) return;
			// Roll, Slip or Slide: back to the normal pointer, the selection kept.
			if (leaveFineTrim()) return;
			// A recording open in the source view closes before the timeline's selection clears.
			if (sourceViewTakes("close")) return;
			// Esc clears the selection first; with nothing left to clear it leaves a compound clip.
			if (clearActiveScope() || editor.selection.clearMostSpecificSelection()) return;
			if (anglesShow(editor)) return closeAngles();
			// Then out of the free view of a 3D scene, which is not the scene's own view.
			if (endFreeView()) return;
			editor.scenes.exitCompound();
		},
		undefined,
	);

	useActionHandler(
		"deselect-all",
		() => {
			if (!clearActiveScope()) {
				editor.selection.clearMostSpecificSelection();
			}
		},
		undefined,
	);

	useActionHandler("group-selected", () => changeGroup(editor, false), undefined);
	useActionHandler("ungroup-selected", () => changeGroup(editor, true), undefined);
	useActionHandler("attach-selected", () => startAttachPick(editor, selectedElements), undefined);
	useActionHandler("detach-selected", () => detachClips(editor, selectedElements), undefined);

	useActionHandler(
		"create-compound",
		() => {
			if (selectedElements.length === 0) return;
			// A compound moves its clips into a new scene: locked ones stay where they are, so nothing is made.
			const locked = lockedRefs(editor.scenes.getActiveScene().tracks, selectedElements);
			if (locked.length) {
				toastLockedClips(locked.length);
				return;
			}
			try {
				editor.timeline.createCompound({ elements: selectedElements });
			} catch (error) {
				toast.error(
					error instanceof Error
						? localizeErrorDetail(error.message, getBrowserTranslator())
						: getBrowserTranslator()("timeline.createCompoundFailed"),
				);
			}
		},
		undefined,
	);

	useActionHandler("put-in-3d-scene", () => putClipsIn3dScene(editor, selectedElements), undefined);

	useActionHandler(
		"break-apart-compound",
		() => {
			const compounds = editor.timeline
				.getElementsWithTracks({ elements: selectedElements })
				.filter(({ element }) => isCompoundElement(element));
			const scenes = editor.scenes.getScenes();
			const pieces = compounds.filter(({ element }) => isCompoundElement(element) && isMulticamScene(scenes.find(({ id }) => id === element.sceneId)));
			if (compounds.length !== 1 && pieces.length !== compounds.length) {
				if (compounds.length > 1) toast.error(getBrowserTranslator()("timeline.selectOneCompound"));
				return;
			}
			const refs = compounds.map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));
			const locked = lockedRefs(editor.scenes.getActiveScene().tracks, refs).length;
			if (locked) {
				toastLockedClips(locked);
				return;
			}
			if (refs.length) editor.timeline.ungroupCompounds(refs);
		},
		undefined,
	);

	useActionHandler(
		"exit-compound",
		() => {
			editor.scenes.exitCompound();
		},
		undefined,
	);

	useActionHandler(
		"duplicate-selected",
		() => {
			editor.timeline.duplicateElements({
				elements: selectedElements,
			});
		},
		undefined,
	);

	useActionHandler(
		"toggle-elements-muted-selected",
		() => {
			editor.timeline.toggleElementsMuted({ elements: selectedElements });
		},
		undefined,
	);

	useActionHandler(
		"toggle-elements-visibility-selected",
		() => {
			editor.timeline.toggleElementsVisibility({ elements: selectedElements });
		},
		undefined,
	);

	useActionHandler(
		"toggle-bookmark",
		() => {
			editor.scenes.toggleBookmark({ time: editor.playback.getCurrentTime() });
		},
		undefined,
	);

	useActionHandler(
		"copy-selected",
		() => {
			editor.clipboard.copy();
		},
		undefined,
	);

	useActionHandler(
		"cut-selected",
		() => {
			// Copy, then remove as Delete does (a gap, no ripple): only the removal is an Undo step.
			if (editor.selection.getActiveSelectionKind() !== "elements" || selectedElements.length === 0) return;
			// Locked clips stay on the timeline and so stay off the clipboard: a Paste must not make a second one.
			const locked = lockedRefs(editor.scenes.getActiveScene().tracks, selectedElements);
			const removable = selectedElements.filter((ref) => !locked.some((item) => item.trackId === ref.trackId && item.elementId === ref.elementId));
			if (locked.length) toastLockedClips(locked.length);
			if (!removable.length) return;
			if (locked.length) editor.selection.setSelectedElements({ elements: removable });
			if (!editor.clipboard.copy()) return;
			editor.command.named("history.cut", () => editor.timeline.deleteElements({ elements: removable }));
		},
		undefined,
	);

	useActionHandler(
		"paste-attributes",
		() => {
			const t = getBrowserTranslator();
			const entry = editor.clipboard.getEntry();
			if (entry?.type === "keyframes") {
				// With copied keyframes: only their easing, onto the selected keyframes.
				const easing = entry.items.find((item) => item.easing !== undefined)?.easing;
				// A locked clip's properties are not editable (the panel shows them inert): its keyframes keep their easing.
				const selectedKeyframes = editor.selection.getSelectedKeyframes();
				const lockedKeyframes = lockedRefs(editor.scenes.getActiveScene().tracks, selectedKeyframes);
				const keyframes = selectedKeyframes.filter((ref) => !lockedKeyframes.includes(ref));
				if (lockedKeyframes.length) toastLockedClips(new Set(lockedKeyframes.map((ref) => ref.elementId)).size);
				if (easing === undefined) {
					toast.info(t("clipboard.easingNoSource"));
					return;
				}
				if (!keyframes.length) {
					if (lockedKeyframes.length) return;
					toast.info(t("clipboard.easingNoKeyframes"));
					return;
				}
				const plan = planPasteEasing({
					easing,
					keyframes,
					getElement: (ref) => editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element,
				});
				if (!plan.pasted) {
					toast.info(t("clipboard.easingNothing"));
					return;
				}
				editor.timeline.updateElements({ updates: plan.updates });
				toast.success(
					t("clipboard.easingPasted", { pasted: plan.pasted }),
					plan.skipped ? { description: t("clipboard.easingSkipped", { skipped: plan.skipped }) } : undefined,
				);
				return;
			}
			const copied = entry?.type === "elements" ? entry.items[0]?.element : undefined;
			if (entry?.type !== "elements" || !copied) {
				toast.error(t("clipboard.attributesNoSource"));
				return;
			}
			// A LUT is a file of the project the clip was copied in; the clip's own file does not come along.
			const luts = mediaHere({ editor, mediaIds: elementLutIds(copied), files: entry.files });
			if (!luts) {
				toast.error(t("clipboard.missingMedia"));
				return;
			}
			const source = withElementMedia(copied, luts);
			const selected = editor.selection.getSelectedElements();
			// Locked clips keep their look, as in the properties panel.
			const locked = lockedRefs(editor.scenes.getActiveScene().tracks, selected);
			if (locked.length) toastLockedClips(locked.length);
			const targets = editor.timeline.getElementsWithTracks({ elements: selected.filter((ref) => !locked.includes(ref)) });
			if (!targets.length && locked.length) return;
			const plan = planPasteAttributes({ source, targets });
			if (!plan.keys.length && !plan.effects) {
				toast.info(t("clipboard.attributesNothing"));
				return;
			}
			editor.command.named("history.pasteAttributes", () => editor.timeline.updateElements({ updates: plan.updates }));
			toast.success(t("clipboard.attributesPasted", { updated: plan.updated.length, skipped: plan.skipped.length }), {
				description: [
					pastedNames(source).filter((name) => !plan.keyed.includes(name)).map((name) => t(name)).join(", "),
					plan.keyed.length ? t("clipboard.attributesKeyed", { names: plan.keyed.map((name) => t(name)).join(", ") }) : "",
				].filter(Boolean).join(". "),
			});
		},
		undefined,
	);

	useActionHandler(
		"paste-copied",
		() => {
			editor.clipboard.paste();
		},
		undefined,
	);

	useActionHandler(
		"toggle-snapping",
		() => {
			toggleSnapping();
		},
		undefined,
	);

	useActionHandler(
		"toggle-keyframe-lanes",
		() => {
			toggleSelectedKeyframeLanes(editor);
		},
		undefined,
	);

	useActionHandler("roll-tool", () => setFineTrimTool("roll"), undefined);
	useActionHandler("slip-tool", () => setFineTrimTool("slip"), undefined);
	useActionHandler("slide-tool", () => setFineTrimTool("slide"), undefined);
	useActionHandler("pointer-tool", () => { leaveFineTrim(); }, undefined);

	useActionHandler(
		"toggle-ripple-editing",
		() => {
			ripple.toggle();
		},
		undefined,
	);

	useActionHandler(
		"undo",
		() => {
			editor.command.undo();
		},
		undefined,
	);

	useActionHandler(
		"redo",
		() => {
			editor.command.redo();
		},
		undefined,
	);

	// todo: potnetially unify these two actions:
	useActionHandler(
		"remove-media-asset",
		(args) => {
			if (!args) return;
			editor.media.removeMediaAsset({
				projectId: args.projectId,
				id: args.assetId,
			});
		},
		undefined,
	);

	useActionHandler(
		"remove-media-assets",
		(args) => {
			if (!args) return;
			editor.media.removeMediaAssets({
				projectId: args.projectId,
				ids: args.assetIds,
			});
		},
		undefined,
	);
}
