"use client";

// The transition into a clip, picked at its cut on the timeline: a click on a transition's block, or on the
// ⇄ button at a cut without one, opens this beside it. The same choices as the clip's "Transition in" menu,
// as tiles that play the handover, with a length slider and a way to give every cut on the track the same.
import { memo, type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Exchange01Icon } from "@hugeicons/core-free-icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import type { TransitionType } from "@/agent/clip-transition";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { isTransitionPart, MAX_TRANSITION_SECONDS, type TransitionCurve } from "@/timeline/transition-link";
import { getTimelinePixelsPerSecond } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { cn } from "@/utils/ui";
import { TIMELINE_LAYERS } from "./layers";
import {
	canHaveTransition,
	type ClipLane,
	TRANSITION_EASINGS,
	TRANSITION_MENU_GROUPS,
	useTransitionChoices,
} from "./transition-menu";

const KINDS = TRANSITION_MENU_GROUPS.flat();
/** The slider's range (seconds); a longer transition (dragged on the timeline) keeps its length until moved. */
const SLIDER_MIN = 0.1;
const SLIDER_MAX = 2;

/**
 * The tiles' handover: clip A (on top, as the clip before is) hands over to clip B over 1.6 s: A for the
 * first 30 %, the handover to 65 %, then B. A tile rests on the middle of the handover and plays while
 * hovered or focused; with reduced motion it stays at rest. Rendered with the picker (React keeps one copy).
 */
const TILE_CSS = `
	.tx-stage > * {
	  position: absolute;
	  inset: 0;
	  animation-duration: 1.6s;
	  animation-timing-function: ease-in-out;
	  animation-iteration-count: infinite;
	  animation-play-state: paused;
	  animation-delay: -0.8s;
	}
	.tx-a { background: linear-gradient(135deg, #0ea5e9, #6366f1); }
	.tx-b { background: linear-gradient(135deg, #fbbf24, #f97316); }
	.tx-fx { opacity: 0; }
	@media (prefers-reduced-motion: no-preference) {
	  .tx-tile:is(:hover, :focus-visible) .tx-stage > * { animation-play-state: running; }
	}
	[data-tx="none"] .tx-a { animation-name: tx-cut-a; animation-timing-function: linear; }
	[data-tx="flash"] .tx-a, [data-tx="dip"] .tx-a { animation-name: tx-cut-a; animation-timing-function: linear; }
	[data-tx="flash"] .tx-fx { background: #fff; animation-name: tx-over-cut; }
	[data-tx="dip"] .tx-fx { background: #000; animation-name: tx-over-cut; }
	[data-tx="crossfade"] .tx-a { animation-name: tx-fade-a; }
	[data-tx="blur"] .tx-a { animation-name: tx-blur-a; }
	[data-tx="slide-left"] .tx-a { animation-name: tx-left-a; }
	[data-tx="slide-left"] .tx-b { animation-name: tx-left-b; }
	[data-tx="slide-right"] .tx-a { animation-name: tx-right-a; }
	[data-tx="slide-right"] .tx-b { animation-name: tx-right-b; }
	[data-tx="slide-up"] .tx-a { animation-name: tx-up-a; }
	[data-tx="slide-up"] .tx-b { animation-name: tx-up-b; }
	[data-tx="slide-down"] .tx-a { animation-name: tx-down-a; }
	[data-tx="slide-down"] .tx-b { animation-name: tx-down-b; }
	[data-tx="whip"] .tx-a { animation-name: tx-whip-a; }
	[data-tx="whip"] .tx-b { animation-name: tx-whip-b; }
	[data-tx="zoom-in"] .tx-a { animation-name: tx-zoom-in-a; }
	[data-tx="zoom-out"] .tx-a { animation-name: tx-zoom-out-a; }
	[data-tx="spin"] .tx-a { animation-name: tx-spin-a; }
	@keyframes tx-cut-a { 0%, 47.4% { opacity: 1; } 47.5%, 100% { opacity: 0; } }
	@keyframes tx-over-cut { 0%, 30% { opacity: 0; } 47.5% { opacity: 1; } 65%, 100% { opacity: 0; } }
	@keyframes tx-fade-a { 0%, 30% { opacity: 1; } 65%, 100% { opacity: 0; } }
	@keyframes tx-blur-a { 0%, 30% { opacity: 1; filter: blur(0); } 65%, 100% { opacity: 0; filter: blur(6px); } }
	@keyframes tx-left-a { 0%, 30% { transform: translateX(0); } 65%, 100% { transform: translateX(-100%); } }
	@keyframes tx-left-b { 0%, 30% { transform: translateX(100%); } 65%, 100% { transform: translateX(0); } }
	@keyframes tx-right-a { 0%, 30% { transform: translateX(0); } 65%, 100% { transform: translateX(100%); } }
	@keyframes tx-right-b { 0%, 30% { transform: translateX(-100%); } 65%, 100% { transform: translateX(0); } }
	@keyframes tx-up-a { 0%, 30% { transform: translateY(0); } 65%, 100% { transform: translateY(-100%); } }
	@keyframes tx-up-b { 0%, 30% { transform: translateY(100%); } 65%, 100% { transform: translateY(0); } }
	@keyframes tx-down-a { 0%, 30% { transform: translateY(0); } 65%, 100% { transform: translateY(100%); } }
	@keyframes tx-down-b { 0%, 30% { transform: translateY(-100%); } 65%, 100% { transform: translateY(0); } }
	@keyframes tx-whip-a { 0%, 38% { transform: translateX(0); filter: blur(0); } 56%, 100% { transform: translateX(-100%); filter: blur(4px); } }
	@keyframes tx-whip-b { 0%, 38% { transform: translateX(100%); filter: blur(4px); } 56%, 100% { transform: translateX(0); filter: blur(0); } }
	@keyframes tx-zoom-in-a { 0%, 30% { transform: scale(1); opacity: 1; } 65%, 100% { transform: scale(1.6); opacity: 0; } }
	@keyframes tx-zoom-out-a { 0%, 30% { transform: scale(1); opacity: 1; } 65%, 100% { transform: scale(0.5); opacity: 0; } }
	@keyframes tx-spin-a { 0%, 30% { transform: rotate(0) scale(1); opacity: 1; } 65%, 100% { transform: rotate(180deg) scale(0.4); opacity: 0; } }
`;

/** A kind as a tile that shows its handover (TILE_CSS). */
function KindTile({ kind, label, pressed, disabled, onClick }: {
	kind: TransitionType | "none";
	label: string;
	pressed: boolean;
	disabled?: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			aria-pressed={pressed}
			disabled={disabled}
			onClick={onClick}
			data-transition-kind={kind}
			className={cn(
				"tx-tile focus-visible:ring-ring flex min-w-0 flex-col gap-1 rounded-md border p-1 text-xs outline-none focus-visible:ring-1 disabled:cursor-not-allowed disabled:opacity-40",
				pressed ? "border-primary bg-primary/15 text-foreground font-medium" : "hover:bg-accent text-muted-foreground hover:text-foreground",
			)}
		>
			<span aria-hidden className="tx-stage relative block aspect-video w-full overflow-hidden rounded-sm" data-tx={kind}>
				<span className="tx-b" />
				<span className="tx-a" />
				<span className="tx-fx" />
			</span>
			<span className="truncate px-0.5">{label}</span>
		</button>
	);
}

/**
 * The transition `type` (length in seconds, easing) into every clip at a cut on `trackId`, replacing one a
 * clip had: one Undo step. Clips the op refuses (no footage to continue, can't blur) keep what they had.
 */
export async function applyTransitionAtEveryCut({ editor, t, trackId, clipId, type, label, duration, easing }: {
	editor: EditorCore;
	t: ReturnType<typeof useI18n>["t"];
	trackId: string;
	/** The clip the picker is for: it stays selected. */
	clipId: string;
	type: TransitionType;
	label: string;
	duration: number;
	easing: TransitionCurve;
}): Promise<void> {
	const project = editor.project.getActiveOrNull();
	const open = editor.scenes.getActiveSceneOrNull();
	if (!project || !open) return;
	const { setClipTransition } = await import("@/agent/clip-transition");
	if (editor.scenes.getActiveSceneOrNull()?.id !== open.id) return;
	let scenes = editor.scenes.getScenes();
	const before = scenes.find(({ id }) => id === open.id)?.tracks;
	const track = before && [...before.overlay, before.main].find(({ id }) => id === trackId);
	if (!before || !track) return;
	const { fps } = project.settings;
	const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const canvas = editor.project.getCanvasSize();
	let after = before;
	let skipped = 0;
	let set = 0;
	for (const { after: clip } of cutsWithoutTransition({ track, withTransition: new Set(), frameTicks })) {
		const result = setClipTransition({ scenes, sceneId: open.id, elementId: clip.id, type, duration, easing, canvas, fps });
		if ("error" in result) {
			skipped += 1;
			continue;
		}
		after = result.tracks;
		scenes = scenes.map((scene) => (scene.id === open.id ? { ...scene, tracks: after } : scene));
		set += 1;
	}
	if (after !== before) {
		editor.command.execute({
			command: new TracksSnapshotCommand({ before, after, ripples: false, selectedElements: [{ trackId, elementId: clipId }] }),
		});
	}
	const message = t("transitionMenu.appliedAll", { kind: label, count: set });
	if (skipped > 0) toast.warning(message, { description: t("transitionMenu.appliedAllSkipped", { count: skipped }) });
	else toast.success(message);
}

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
	const editor = useEditor();
	const choices = useTransitionChoices({ element, track });
	// The length under the slider's thumb while it moves; applied when it is let go (one Undo step).
	const [sliding, setSliding] = useState<number | null>(null);
	if (!choices) return null;
	const { current, next, shownEasing, hasClipBefore, isOff, pickType, pickDuration, pickEasing } = choices;
	const seconds = Math.round((sliding ?? next.duration) * 100) / 100;
	const kindLabel = (type: TransitionType) => t(KINDS.find((kind) => kind.type === type)?.labelKey ?? "transitionMenu.none");
	return (
		<div className="flex max-h-[min(80vh,34rem)] w-96 max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-y-auto p-3" data-transition-picker={element.id}>
			<style href="transition-tiles" precedence="default">{TILE_CSS}</style>
			<p className="text-sm font-medium">{t("transitionMenu.title")}</p>
			<div role="group" aria-label={t("transitionMenu.title")} className="grid grid-cols-4 gap-1.5">
				<KindTile kind="none" label={t("transitionMenu.none")} pressed={current === "none"} onClick={() => void pickType("none")} />
				{KINDS.map(({ type, labelKey }) => (
					<KindTile key={type} kind={type} label={t(labelKey)} pressed={current === type} disabled={isOff(type)} onClick={() => void pickType(type)} />
				))}
			</div>
			{/* Why the kinds that continue the clip before are off: a disabled button shows no tooltip. */}
			{!hasClipBefore && <p className="text-muted-foreground text-xs">{t("transitionMenu.needsClipBefore")}</p>}
			<div className="flex flex-col gap-1.5">
				<p className="text-muted-foreground text-xs">{t(current === "none" ? "transitionMenu.lengthNext" : "transitionMenu.length")}</p>
				<div className="flex items-center gap-2">
					<Slider
						min={SLIDER_MIN}
						max={Math.max(SLIDER_MAX, Math.min(MAX_TRANSITION_SECONDS, next.duration))}
						step={0.1}
						value={[sliding ?? next.duration]}
						onValueChange={([value]) => setSliding(value)}
						onValueCommit={([value]) => {
							setSliding(null);
							pickDuration(Math.round(value * 100) / 100);
						}}
						aria-label={t("transitionMenu.length")}
						valueText={t("transitionMenu.seconds", { seconds })}
						data-transition-length-slider
						className="pointer-coarse:py-2"
					/>
					<span className="w-12 shrink-0 text-right text-xs tabular-nums">{t("transitionMenu.seconds", { seconds })}</span>
				</div>
				<div role="group" aria-label={t("transitionMenu.easing")} className="grid grid-cols-2 gap-1.5">
					{TRANSITION_EASINGS.map(({ easing, labelKey }) => (
						<Choice key={easing} pressed={shownEasing === easing} onClick={() => pickEasing(easing)} data-transition-easing={easing}>
							{t(labelKey)}
						</Choice>
					))}
				</div>
			</div>
			{current !== "none" && (
				<Button
					variant="outline"
					size="sm"
					data-transition-apply-all
					onClick={() => void applyTransitionAtEveryCut({
						editor, t, trackId: track.id, clipId: element.id, type: current, label: kindLabel(current), ...next,
					})}
				>
					{t("transitionMenu.applyAll", { kind: kindLabel(current) })}
				</Button>
			)}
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
