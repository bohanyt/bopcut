"use client";

// The transition into a clip, picked at its cut on the timeline: a click on a transition's block, or on the
// ⇄ button at a cut without one, opens this beside it. The same choices as the clip's "Transition in" menu.
import { memo, type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Exchange01Icon } from "@hugeicons/core-free-icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { isTransitionPart } from "@/timeline/transition-link";
import { getTimelinePixelsPerSecond } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { cn } from "@/utils/ui";
import { TIMELINE_LAYERS } from "./layers";
import {
	canHaveTransition,
	type ClipLane,
	TRANSITION_DURATIONS,
	TRANSITION_EASINGS,
	TRANSITION_MENU_GROUPS,
	useTransitionChoices,
} from "./transition-menu";

const KINDS = TRANSITION_MENU_GROUPS.flat();

function Choice({ pressed, disabled, onClick, children, ...rest }: {
	pressed: boolean;
	disabled?: boolean;
	onClick: () => void;
	children: React.ReactNode;
} & Record<`data-${string}`, string>) {
	return (
		<button
			type="button"
			aria-pressed={pressed}
			disabled={disabled}
			onClick={onClick}
			className={cn(
				"focus-visible:ring-ring flex h-8 pointer-coarse:h-10 min-w-0 items-center justify-center rounded-sm border px-1.5 text-xs outline-none focus-visible:ring-1 disabled:cursor-not-allowed disabled:opacity-40",
				pressed ? "border-primary bg-primary/15 text-foreground font-medium" : "hover:bg-accent text-muted-foreground hover:text-foreground",
			)}
			{...rest}
		>
			<span className="truncate">{children}</span>
		</button>
	);
}

function PickerBody({ element, track }: { element: TimelineElement; track: ClipLane }) {
	const { t } = useI18n();
	const choices = useTransitionChoices({ element, track });
	if (!choices) return null;
	const { current, currentSeconds, offered, shownEasing, hasClipBefore, isOff, pickType, pickDuration, pickEasing } = choices;
	return (
		<div className="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-3 p-3" data-transition-picker={element.id}>
			<p className="text-sm font-medium">{t("transitionMenu.title")}</p>
			<div role="group" aria-label={t("transitionMenu.title")} className="grid grid-cols-3 gap-1.5">
				<Choice pressed={current === "none"} onClick={() => void pickType("none")} data-transition-kind="none">
					{t("transitionMenu.none")}
				</Choice>
				{KINDS.map(({ type, labelKey }) => (
					<Choice key={type} pressed={current === type} disabled={isOff(type)} onClick={() => void pickType(type)} data-transition-kind={type}>
						{t(labelKey)}
					</Choice>
				))}
			</div>
			{/* Why the kinds that continue the clip before are off: a disabled button shows no tooltip. */}
			{!hasClipBefore && <p className="text-muted-foreground text-xs">{t("transitionMenu.needsClipBefore")}</p>}
			<div className="flex flex-col gap-1.5">
				<p className="text-muted-foreground text-xs">
					{currentSeconds !== null && offered === undefined
						? `${t("transitionMenu.length")} · ${t("transitionMenu.now", { seconds: Math.round(currentSeconds * 100) / 100 })}`
						: t(current === "none" ? "transitionMenu.lengthNext" : "transitionMenu.length")}
				</p>
				<div role="group" aria-label={t("transitionMenu.length")} className="grid grid-cols-4 gap-1.5">
					{TRANSITION_DURATIONS.map((duration) => (
						<Choice key={duration} pressed={offered === duration} onClick={() => pickDuration(duration)} data-transition-length={String(duration)}>
							{t("transitionMenu.seconds", { seconds: duration })}
						</Choice>
					))}
				</div>
				<div role="group" aria-label={t("transitionMenu.easing")} className="grid grid-cols-2 gap-1.5">
					{TRANSITION_EASINGS.map(({ easing, labelKey }) => (
						<Choice key={easing} pressed={shownEasing === easing} onClick={() => pickEasing(easing)} data-transition-easing={easing}>
							{t(labelKey)}
						</Choice>
					))}
				</div>
			</div>
		</div>
	);
}

/** The picker for the clip `clipId` on `trackId`, as the open timeline has it (gone: nothing). */
export function TransitionPicker({ clipId, trackId }: { clipId: string; trackId: string }) {
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	const track = scene && [...scene.tracks.overlay, scene.tracks.main].find(({ id }) => id === trackId);
	const element = track?.elements.find(({ id }) => id === clipId);
	if (!track || !element) return null;
	return <PickerBody element={element} track={track} />;
}

/**
 * Opens the picker from `trigger`, on a click or a right-click (the block covers the clip's own menu
 * there). Presses on the trigger or in the picker do not reach the timeline (no selection box, no
 * deselect, no track menu): the picker is portaled, but React passes its events up to the row.
 */
export function TransitionPickerPopover({ clipId, trackId, trigger, onOpenChange }: {
	clipId: string;
	trackId: string;
	trigger: ReactElement;
	onOpenChange?: (open: boolean) => void;
}) {
	const { t } = useI18n();
	const [open, setOpenState] = useState(false);
	const setOpen = (next: boolean) => {
		setOpenState(next);
		onOpenChange?.(next);
	};
	// Gone while open (scrolled out of view, its clip undone): the owner hears it closed.
	const last = useRef({ open, onOpenChange });
	useEffect(() => {
		last.current = { open, onOpenChange };
	});
	useEffect(() => () => {
		if (last.current.open) last.current.onOpenChange?.(false);
	}, []);
	const stop = (event: React.SyntheticEvent) => event.stopPropagation();
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				asChild
				onMouseDown={(event) => event.stopPropagation()}
				onPointerDown={(event) => event.stopPropagation()}
				onContextMenu={(event) => {
					event.preventDefault();
					event.stopPropagation();
					setOpen(true);
				}}
			>
				{trigger}
			</PopoverTrigger>
			<PopoverContent
				side="top"
				align="center"
				className="w-auto p-0"
				data-transition-popover
				aria-label={t("transitionMenu.title")}
				onContextMenu={stop}
				onMouseDown={stop}
				onPointerDown={stop}
			>
				<TransitionPicker clipId={clipId} trackId={trackId} />
			</PopoverContent>
		</Popover>
	);
}

/** Cuts on `track` between two clips that touch, where the second has no transition yet and can take one. Times in ticks. */
export function cutsWithoutTransition({ track, withTransition, frameTicks, from = -Infinity, to = Infinity }: {
	track: TimelineTrack;
	/** Clips that already have a transition into them. */
	withTransition: ReadonlySet<string>;
	frameTicks: number;
	from?: number;
	to?: number;
}): Array<{ at: number; before: TimelineElement; after: TimelineElement }> {
	if (track.type === "audio" || ("locked" in track && track.locked) || ("hidden" in track && track.hidden)) return [];
	const clips = (track.elements as TimelineElement[])
		.filter((element) => !isTransitionPart(element) && !("hidden" in element && element.hidden))
		.sort((a, b) => a.startTime - b.startTime);
	const cuts: Array<{ at: number; before: TimelineElement; after: TimelineElement }> = [];
	for (let index = 1; index < clips.length; index++) {
		const before = clips[index - 1];
		const after = clips[index];
		if (after.startTime < from || after.startTime > to) continue;
		if (Math.abs(before.startTime + before.duration - after.startTime) > frameTicks / 2) continue;
		if (withTransition.has(after.id) || !canHaveTransition({ element: after, track, sceneIsCompound: false })) continue;
		cuts.push({ at: after.startTime, before, after });
	}
	return cuts;
}

/**
 * A small ⇄ at each cut of a track that has no transition: it shows while the pointer is over the row (with a
 * finger, while a clip at the cut is selected, as its trim handles take the edge from a mouse then).
 */
export const CutTransitionButtons = memo(function CutTransitionButtons({ track, withTransition, zoomLevel, selectedIds, windowStart, windowEnd }: {
	track: TimelineTrack;
	withTransition: ReadonlySet<string>;
	zoomLevel: number;
	selectedIds?: ReadonlySet<string>;
	windowStart: number;
	windowEnd: number;
}) {
	const { t } = useI18n();
	const fps = useEditor((e) => e.project.getActiveOrNull()?.settings.fps);
	const frameTicks = fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : TICKS_PER_SECOND / 30;
	// The cut whose picker is open keeps its ⇄ (the picker's anchor) once a transition is picked there.
	const [held, setHeld] = useState<string | null>(null);
	const cuts = useMemo(() => {
		const without = held && withTransition.has(held) ? new Set([...withTransition].filter((id) => id !== held)) : withTransition;
		return cutsWithoutTransition({ track, withTransition: without, frameTicks, from: windowStart, to: windowEnd });
	}, [track, withTransition, held, frameTicks, windowStart, windowEnd]);
	if (cuts.length === 0) return null;
	const pixelsPerTick = getTimelinePixelsPerSecond({ zoomLevel }) / TICKS_PER_SECOND;
	return (
		<>
			{cuts.map(({ at, before, after }) => {
				const selected = !!(selectedIds?.has(before.id) || selectedIds?.has(after.id));
				// Its picker open: kept in place as its anchor, also once the pick selected the clip.
				const anchoring = held === after.id;
				return (
					<TransitionPickerPopover
						key={after.id}
						clipId={after.id}
						trackId={track.id}
						onOpenChange={(open) => setHeld((now) => (open ? after.id : now === after.id ? null : now))}
						trigger={
							<button
								type="button"
								tabIndex={-1}
								data-cut-transition={after.id}
								aria-label={t("transitionMenu.addAtCut")}
								title={t("transitionMenu.addAtCut")}
								className={cn(
									"bg-background/95 text-foreground absolute top-0.5 grid size-4 -translate-x-1/2 place-items-center rounded-sm border shadow-sm pointer-coarse:size-6",
									"data-[state=open]:opacity-100",
									!anchoring && (selected ? "pointer-fine:hidden" : "opacity-0 group-hover/row:opacity-100 pointer-coarse:hidden"),
								)}
								style={{ left: at * pixelsPerTick, zIndex: TIMELINE_LAYERS.trackContent + 2 }}
							>
								<HugeiconsIcon icon={Exchange01Icon} className="size-3" />
							</button>
						}
					/>
				);
			})}
		</>
	);
});
