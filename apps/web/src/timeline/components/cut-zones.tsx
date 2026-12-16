"use client";

// The cuts of a track, where two clips touch: dragging one rolls it. The zone is on the lower part of the
// row, a few pixels into each clip; above it the clips' trim handles keep their edges, and a transition's
// own controls are over it. Quiet until the mouse is on it. A click picks the cut, so the arrows move it.
import { memo, useMemo, useRef } from "react";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { type ElementRef, getTimelinePixelsPerSecond, type TimelineElement, type TimelineTrack } from "@/timeline";
import type { FineTrimPress } from "@/timeline/controllers/fine-trim-controller";
import { type Cut, frameTicksOf, touchingCuts } from "@/timeline/cuts";
import { nudgeFineTrim } from "@/timeline/fine-trim-nudge";
import { type FineTrimView, pickCut, useFineTrimStore } from "@/timeline/fine-trim-store";
import { formatSeconds, limitText } from "@/timeline/fine-trim-text";
import { TICKS_PER_SECOND } from "@/wasm";
import { isKeyForFocusedControl } from "@/utils/browser";
import { cn } from "@/utils/ui";
import { FineTrimIcon } from "./fine-trim-tools";
import { TIMELINE_LAYERS } from "./layers";
import { getTrackHeight, isCoarsePointer } from "./track-layout";

/** How far a cut's zone goes into each clip (px), and how much of a clip it may take at most. */
const ZONE_REACH_PX = { mouse: 6, touch: 14 };
const ZONE_MAX_SHARE = 1 / 4;
/** How much of the row's height it takes, from the bottom: the trim handles keep the rest. */
const ZONE_HEIGHT_SHARE = 0.4;
/** A cut beside a clip narrower than this has no zone (the Roll tool, or zooming in, reaches it). */
const ZONE_MIN_CLIP_PX = 12;

/** Where a cut is taken by the hand, in pixels of its row; null when a clip beside it is too narrow. */
export function cutZoneBox({ cut: { before, after }, pixelsPerTick, rowHeight, touch }: {
	cut: Cut;
	pixelsPerTick: number;
	rowHeight: number;
	touch: boolean;
}): { left: number; width: number; top: number; height: number; cutAt: number } | null {
	const widths = [before.duration * pixelsPerTick, after.duration * pixelsPerTick];
	if (Math.min(...widths) < ZONE_MIN_CLIP_PX) return null;
	const [reachBefore, reachAfter] = widths.map((width) => Math.min(touch ? ZONE_REACH_PX.touch : ZONE_REACH_PX.mouse, width * ZONE_MAX_SHARE));
	const height = Math.round(rowHeight * ZONE_HEIGHT_SHARE);
	return { left: after.startTime * pixelsPerTick - reachBefore, width: reachBefore + reachAfter, top: rowHeight - height, height, cutAt: reachBefore };
}

/** The clip on one side of a cut as the target of a press that is the clip's own (Ctrl, Shift, the menu button). */
const clipNode = (zone: HTMLElement, elementId: string) =>
	zone.closest("[data-timeline-track-id]")?.querySelector<HTMLElement>(`[data-timeline-element-id="${CSS.escape(elementId)}"]`) ?? null;

type OnClipPress = (params: { event: React.MouseEvent; element: TimelineElement; track: TimelineTrack }) => void;

/** The frames a focused cut moves by, as a slider's keys (right and up go later). */
const ZONE_KEYS: Readonly<Record<string, { name: string; frames: number }>> = {
	ArrowRight: { name: "right", frames: 1 },
	ArrowUp: { name: "up", frames: 1 },
	ArrowLeft: { name: "left", frames: -1 },
	ArrowDown: { name: "down", frames: -1 },
};

function CutZone({ cut, track, box, rowHeight, owner, picked, nudged, onPress, onClipPress }: {
	cut: Cut;
	track: TimelineTrack;
	box: NonNullable<ReturnType<typeof cutZoneBox>>;
	rowHeight: number;
	/** The selected clip beside it, whose trim handles it comes after in the Tab order; undefined when neither is selected. */
	owner: string | undefined;
	picked: boolean;
	/** The arrows' last move of this cut, while it shows: what stopped it is said with the cut's place. */
	nudged: FineTrimView | null;
	onPress: (press: FineTrimPress) => void;
	onClipPress: OnClipPress;
}) {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const { before, after } = cut;
	const ref: ElementRef = { trackId: track.id, elementId: after.id };
	// Set when the press was the clip's own: its click does not pick the cut.
	const clipPress = useRef(false);
	const sideOf = (event: React.MouseEvent<HTMLElement>) =>
		event.clientX < event.currentTarget.getBoundingClientRect().left + box.cutAt ? before : after;
	const at = t("fineTrim.cutAt", { seconds: formatSeconds(after.startTime / TICKS_PER_SECOND, locale) });
	const press = (event: React.MouseEvent) => onPress({ event, kind: "roll", ref, edge: "start" });
	return (
		<button
			type="button"
			role="slider"
			tabIndex={owner ? 0 : -1}
			data-cut-zone={after.id}
			data-cut-owner={owner}
			data-picked={picked || undefined}
			data-control-keys="arrows shift-arrows"
			aria-orientation="horizontal"
			aria-label={t("fineTrim.cut", { before: before.name, after: after.name })}
			aria-valuemin={before.startTime / TICKS_PER_SECOND}
			aria-valuemax={(after.startTime + after.duration) / TICKS_PER_SECOND}
			aria-valuenow={after.startTime / TICKS_PER_SECOND}
			aria-valuetext={nudged?.result.limit ? `${at}. ${limitText({ t, trim: nudged.trim, limit: nudged.result.limit })}` : at}
			title={t("fineTrim.cutHint")}
			className={cn(
				"group/cut absolute cursor-col-resize touch-none outline-none",
				// A finger needs the whole edge to trim: it has the cuts with the Roll tool on, beside the selected
				// clip (from another one it pans the timeline, as anywhere else on it).
				owner ? "group-not-data-[fine-trim-tool=roll]/tracks:pointer-coarse:hidden" : "pointer-coarse:hidden",
				"group-data-[fine-trim-tool=slip]/tracks:hidden group-data-[fine-trim-tool=slide]/tracks:hidden",
			)}
			style={{ left: box.left, width: box.width, top: box.top, height: box.height, zIndex: TIMELINE_LAYERS.trackContent }}
			onPointerDown={(event) => {
				if (event.pointerType === "mouse") return;
				// The row's own menu does not open under a finger that holds the cut.
				event.stopPropagation();
				clipPress.current = false;
				press(event);
			}}
			onMouseDown={(event) => {
				event.stopPropagation();
				const side = sideOf(event);
				const node = clipNode(event.currentTarget, side.id);
				clipPress.current = event.button === 0 && (event.metaKey || event.ctrlKey || event.shiftKey);
				if (event.button === 0 && !clipPress.current) press(event);
				else if (node) onClipPress({ event: Object.create(event, { currentTarget: { value: node } }) as React.MouseEvent, element: side, track });
			}}
			onClick={(event) => {
				event.stopPropagation();
				if (!clipPress.current) pickCut({ trackId: track.id, before: before.id, after: after.id });
				clipPress.current = false;
			}}
			onContextMenu={(event) => {
				// The clip under it has the menu, not the cut.
				event.preventDefault();
				event.stopPropagation();
				const { clientX, clientY } = event;
				const node = clipNode(event.currentTarget, sideOf(event).id);
				node?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY }));
			}}
			onKeyDown={(event) => {
				const key = ZONE_KEYS[event.key];
				if (!key || event.altKey || event.ctrlKey || event.metaKey) return;
				const name = event.shiftKey ? `shift+${key.name}` : key.name;
				if (!isKeyForFocusedControl({ element: event.currentTarget, key: name })) return;
				// As the editor's keys: none while a dialog is open, a shortcut is being recorded or a project loads.
				const { overlayDepth, isRecording, isLoadingProject } = useKeybindingsStore.getState();
				if (overlayDepth > 0 || isRecording || isLoadingProject) return;
				event.preventDefault();
				event.stopPropagation();
				nudgeFineTrim({ editor, kind: "roll", ref, frames: key.frames * (event.shiftKey ? 10 : 1), repeat: event.repeat });
			}}
		>
			{/* The cut along the whole row, with the roll's arrows at the zone: a trim handle has a plain white grip. */}
			<span
				aria-hidden="true"
				data-cut-line=""
				className={cn(
					"bg-primary pointer-events-none absolute bottom-0 w-0.5 -translate-x-1/2 opacity-0 shadow-[0_0_0_1px_rgba(255,255,255,0.9)] pointer-coarse:opacity-100",
					"group-hover/cut:opacity-100 group-focus-visible/cut:opacity-100 group-data-[fine-trim-tool=roll]/tracks:opacity-100",
					// The moving line shows the cut during a drag (fine-trim-marks).
					"group-data-[fine-trim-drag]/tracks:opacity-0!",
					picked && "opacity-100",
				)}
				style={{ left: box.cutAt, height: rowHeight }}
			>
				<span className="bg-primary text-primary-foreground absolute bottom-0 left-1/2 grid h-3.5 w-4 -translate-x-1/2 place-items-center rounded-sm shadow-[0_0_0_1px_rgba(255,255,255,0.9)] group-focus-visible/cut:ring-2 group-focus-visible/cut:ring-white pointer-coarse:h-4.5 pointer-coarse:w-5">
					<FineTrimIcon kind="roll" className="size-3" />
				</span>
			</span>
		</button>
	);
}

export const CutZones = memo(function CutZones({ track, zoomLevel, selectedIds, windowStart, windowEnd, onPress, onClipPress }: {
	track: TimelineTrack;
	zoomLevel: number;
	selectedIds?: ReadonlySet<string>;
	windowStart: number;
	windowEnd: number;
	onPress: (press: FineTrimPress) => void;
	onClipPress: OnClipPress;
}) {
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps);
	const picked = useFineTrimStore((state) => (state.picked?.trackId === track.id ? state.picked : null));
	const nudged = useFineTrimStore((state) => (state.view?.byKeys && state.view.trim.kind === "roll" && state.view.trim.ref.trackId === track.id ? state.view : null));
	const cuts = useMemo(
		() => (fps && !track.locked ? touchingCuts({ elements: track.elements, frameTicks: frameTicksOf(fps) }).filter(({ before, after }) => !before.locked && !after.locked) : []),
		[track, fps],
	);
	const pixelsPerTick = getTimelinePixelsPerSecond({ zoomLevel }) / TICKS_PER_SECOND;
	const rowHeight = getTrackHeight({ type: track.type });
	const touch = isCoarsePointer();
	return (
		<>
			{cuts.map((cut) => {
				const { before, after } = cut;
				const isPicked = picked?.before === before.id && picked.after === after.id;
				// The cut in hand or picked stays while the timeline scrolls away from it.
				if (!isPicked && (after.startTime < windowStart || after.startTime > windowEnd)) return null;
				const box = cutZoneBox({ cut, pixelsPerTick, rowHeight, touch });
				if (!box) return null;
				return (
					<CutZone
						key={after.id}
						cut={cut}
						track={track}
						box={box}
						rowHeight={rowHeight}
						owner={selectedIds?.has(after.id) ? after.id : selectedIds?.has(before.id) ? before.id : undefined}
						picked={isPicked}
						nudged={nudged?.trim.ref.elementId === after.id ? nudged : null}
						onPress={onPress}
						onClipPress={onClipPress}
					/>
				);
			})}
		</>
	);
});

/** The cuts that move during a drag, as lines down the row: the one of a roll, both of a slide. */
export function FineTrimMarks({ trackId, zoomLevel, height }: { trackId: string; zoomLevel: number; height: number }) {
	const view = useFineTrimStore((state) => (state.view && state.view.trim.kind !== "slip" && state.view.trim.ref.trackId === trackId ? state.view : null));
	if (!view) return null;
	const { tracks } = view.result;
	const clip = [...tracks.overlay, tracks.main, ...tracks.audio].find(({ id }) => id === trackId)?.elements.find(({ id }) => id === view.trim.ref.elementId);
	if (!clip) return null;
	const pixelsPerTick = getTimelinePixelsPerSecond({ zoomLevel }) / TICKS_PER_SECOND;
	const times = view.trim.kind === "roll" ? [clip.startTime] : [clip.startTime, clip.startTime + clip.duration];
	return times.map((time, index) => (
		<span
			key={index}
			aria-hidden="true"
			data-fine-trim-mark=""
			className="bg-primary pointer-events-none absolute top-0 w-0.5 -translate-x-1/2 shadow-[0_0_0_1px_rgba(255,255,255,0.9)]"
			style={{ left: time * pixelsPerTick, height, zIndex: TIMELINE_LAYERS.trackContent + 2 }}
		/>
	));
}
