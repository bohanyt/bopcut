"use client";

// "Show playhead" and "Show selection" over the tracks once the person scrolled them out of view, and on
// touch screens "Show clip end" / "Show clip start" when one selected clip is partly in view with a trim
// edge out of reach (#1168). The view is never moved for them: panning stays where it was put. Checked
// on scroll, seek, resize and selection changes (one check per frame at most), never on a timer.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef, TimelineTrack } from "@/timeline";
import { timelineTimeToPixels } from "@/timeline/pixel-utils";
import { type ClipEdge, type ContentBox, type ContentView, boxInView, clipEdgeOutOfView, scrollToEdge, scrollToShow } from "@/timeline/offscreen";
import { TIMELINE_CONTENT_TOP_PADDING_PX } from "./layout";
import { TIMELINE_LAYERS } from "./layers";
import { getCumulativeHeightBefore, getTrackHeight } from "./track-layout";

const coarsePointer = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
/** The clip's own row, where its trim handles are. */
const rowOf = (box: ContentBox & { rowBottom: number }): ContentBox => ({ left: box.left, right: box.right, top: box.top, bottom: box.rowBottom });
/** The height these buttons take over the bottom of the tracks (bottom-5 and h-7, with room). */
const JUMPS_BAND = 52;

type Props = {
	tracksScrollRef: React.RefObject<HTMLDivElement | null>;
	zoomLevel: number;
	tracks: TimelineTrack[];
	getTrackExpansionHeight: (trackIndex: number) => number;
	selectedElements: ElementRef[];
};

export function OffscreenJumps({ tracksScrollRef, zoomLevel, tracks, getTrackExpansionHeight, selectedElements }: Props) {
	const { t } = useI18n();
	const editor = useEditor();
	const isPlaying = useEditor((e) => e.playback.getIsPlaying());
	const [off, setOff] = useState<{ playhead: boolean; selection: boolean; edge: ClipEdge | null }>({ playhead: false, selection: false, edge: null });

	const viewOf = useCallback((): ContentView | null => {
		const el = tracksScrollRef.current;
		return el && el.clientWidth > 0 ? { scrollLeft: el.scrollLeft, scrollTop: el.scrollTop, width: el.clientWidth, height: el.clientHeight } : null;
	}, [tracksScrollRef]);

	/** The selected clips' boxes (with their keyframe lanes), earliest first; `rowBottom` ends the clip's own row. */
	const selectionBoxes = useCallback((): (ContentBox & { rowBottom: number })[] => {
		if (!selectedElements.length) return [];
		const rows = new Map(tracks.map((track, index) => [track.id, index]));
		return editor.timeline.getElementsWithTracks({ elements: selectedElements })
			.flatMap(({ track, element }) => {
				const index = rows.get(track.id);
				if (index === undefined) return [];
				const top = TIMELINE_CONTENT_TOP_PADDING_PX + getCumulativeHeightBefore({ tracks, trackIndex: index, getExtraHeight: getTrackExpansionHeight });
				const left = timelineTimeToPixels({ time: element.startTime, zoomLevel });
				const right = timelineTimeToPixels({ time: (element.startTime + element.duration) as typeof element.startTime, zoomLevel });
				const rowBottom = top + getTrackHeight({ type: track.type });
				return [{ left, right, top, bottom: rowBottom + getTrackExpansionHeight(index), rowBottom }];
			})
			.sort((a, b) => a.left - b.left || a.top - b.top);
	}, [editor, selectedElements, tracks, zoomLevel, getTrackExpansionHeight]);

	const playheadX = useCallback(() => timelineTimeToPixels({ time: editor.playback.getCurrentTime(), zoomLevel }), [editor, zoomLevel]);

	const check = useCallback(() => {
		const view = viewOf();
		if (!view) return;
		const x = playheadX();
		const playhead = !isPlaying && !boxInView({ left: x, right: x, top: 0, bottom: 0 }, view, { horizontalOnly: true });
		const boxes = selectionBoxes();
		const selection = boxes.length > 0 && !boxes.some((box) => boxInView(box, view));
		// A finger trims at the clip's edges: one it cannot see, it does not know to pan to.
		const edge = boxes.length === 1 && coarsePointer() ? clipEdgeOutOfView(rowOf(boxes[0]), view) : null;
		setOff((current) => (current.playhead === playhead && current.selection === selection && current.edge === edge ? current : { playhead, selection, edge }));
	}, [viewOf, playheadX, selectionBoxes, isPlaying]);

	const frame = useRef(0);
	useEffect(() => {
		const schedule = () => {
			cancelAnimationFrame(frame.current);
			frame.current = requestAnimationFrame(check);
		};
		schedule();
		const el = tracksScrollRef.current;
		el?.addEventListener("scroll", schedule, { passive: true });
		const resize = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
		if (el) resize?.observe(el);
		const stopSeek = editor.playback.onSeek(schedule);
		const stopTimeline = editor.timeline.subscribe(schedule);
		// A mouse plugged in or taken away changes which buttons are offered.
		const pointer = typeof window !== "undefined" ? window.matchMedia?.("(pointer: coarse)") : undefined;
		pointer?.addEventListener?.("change", schedule);
		return () => {
			cancelAnimationFrame(frame.current);
			pointer?.removeEventListener?.("change", schedule);
			el?.removeEventListener("scroll", schedule);
			resize?.disconnect();
			stopSeek();
			stopTimeline();
		};
	}, [check, editor, tracksScrollRef]);

	const showSelection = () => {
		const el = tracksScrollRef.current;
		const view = viewOf();
		const box = selectionBoxes()[0];
		if (!el || !view || !box) return;
		const content = { width: el.scrollWidth, height: el.scrollHeight };
		const row = rowOf(box);
		const edge = off.selection ? null : clipEdgeOutOfView(row, view);
		const { left, top } = edge ? scrollToEdge(row, edge, view, content, { bottomInset: JUMPS_BAND }) : scrollToShow(box, view, content);
		el.scrollLeft = left;
		el.scrollTop = top;
	};

	if (!off.playhead && !off.selection && !off.edge) return null;
	return (
		<div className="pointer-events-none absolute right-4 bottom-5 flex gap-1.5" style={{ zIndex: TIMELINE_LAYERS.snapIndicator + 1 }}>
			{(off.selection || off.edge) && (
				<Button type="button" size="sm" variant="secondary" data-offscreen={off.selection ? "selection" : `clip-${off.edge}`} className="pointer-events-auto h-7 rounded-full px-3 text-xs shadow-md" onClick={showSelection}>
					{t(off.selection || off.edge === "whole" ? "timeline.showSelection" : off.edge === "start" ? "timeline.showClipStart" : "timeline.showClipEnd")}
				</Button>
			)}
			{off.playhead && (
				<Button type="button" size="sm" variant="secondary" data-offscreen="playhead" className="pointer-events-auto h-7 rounded-full px-3 text-xs shadow-md" onClick={() => editor.playback.revealPlayhead()}>
					{t("timeline.showPlayhead")}
				</Button>
			)}
		</div>
	);
}
