import { Fragment, useEffect, useRef } from "react";
import { useHiddenEdges } from "@/hooks/use-hidden-edges";
import { useI18n } from "@/i18n/provider";
import { useEditor } from "@/editor/use-editor";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import {
	TooltipProvider,
	Tooltip,
	TooltipTrigger,
	TooltipContent,
} from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { sliderToZoom, zoomToSlider } from "@/timeline/zoom-utils";
import { type TActionWithOptionalArgs, invokeAction } from "@/actions";
import { IconTooltip, ShortcutHint } from "@/components/ui/icon-tooltip";
import { cn } from "@/utils/ui";
import { useRippleMode } from "@/timeline/ripple-mode";
import { useTimelineStore } from "@/timeline/timeline-store";
import { MixMeter } from "./mix-meter";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useActionShortcut } from "@/actions/shortcut-label";
import {
	Bookmark02Icon,
	Delete02Icon,
	SnowIcon,
	ScissorIcon,
	MagnetIcon,
	SearchAddIcon,
	SearchMinusIcon,
	Copy01Icon,
	AlignLeftIcon,
	AlignRightIcon,
	Chart03Icon,
	Undo02Icon,
	Redo02Icon,
	ArrowLeftDoubleIcon,
	ArrowShrinkIcon,
	ArrowDown01Icon,
	Note01Icon,
	ArrowExpandIcon,
	ArrowLeft01Icon,
	ArrowRight01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import type { EditorStyle } from "@/editor/editor-style";
import type { StaticMessageKey } from "@/i18n/translate";
import { OcRippleIcon } from "@/components/icons";
import { GraphEditorPopover } from "./graph-editor/popover";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NotesList, useRootBookmarks, useSceneBookmarks } from "@/timeline/bookmarks/components/notes-list";
import { noteBookmarks } from "@/timeline/bookmarks/open-notes";
import { reviewCounts } from "@/timeline/bookmarks/review";
import { useGraphEditorController } from "./graph-editor/use-controller";
import { WholeMovement } from "./graph-editor/whole-movement";
import { ScriptToggle, VoiceOverControl } from "@/recording/voice-over-control";
import { ClipToolStrip } from "@/editing/components/quick-tools";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePanelStore } from "@/editor/panel-store";
import { useFineTrimStore } from "@/timeline/fine-trim-store";
import { FINE_TRIM_TOOLS, FineTrimIcon, FineTrimToolItem } from "./fine-trim-tools";

export function TimelineToolbar({
	zoomLevel,
	minZoom,
	setZoomLevel,
}: {
	zoomLevel: number;
	minZoom: number;
	setZoomLevel: ({ zoom }: { zoom: number }) => void;
}) {
	const { t } = useI18n();
	const scrollRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const hidden = useHiddenEdges({ scrollRef, contentRef });
	// On a phone, selected clips get their own strip of tools in the toolbar's place (#1728).
	const phone = useIsMobile();
	const selecting = useEditor((e) => e.selection.getSelectedElements().length > 0);
	const strip = phone && selecting;
	// The other row starts at its own start: Split and Delete are not left scrolled out of view.
	useEffect(() => {
		if (scrollRef.current) scrollRef.current.scrollLeft = 0;
	}, [strip]);
	const scrollTools = (direction: 1 | -1) => {
		const scroller = scrollRef.current;
		scroller?.scrollBy({ left: direction * scroller.clientWidth * 0.8, behavior: "smooth" });
	};

	// On a narrow screen the tools run past the edge: an arrow on that side shows there are more.
	return (
		<div data-timeline-tools="" className="relative border-b">
			<ScrollArea ref={scrollRef} className="scrollbar-hidden">
				<div ref={contentRef} className={cn("flex h-10 pointer-coarse:h-12 w-max min-w-full", strip ? "items-stretch px-1" : "items-center justify-between gap-2 px-2 py-1")}>
					{strip ? (
						<ClipToolStrip />
					) : (
						<>
							<ToolbarLeftSection />
							<ToolbarRightSection
								zoomLevel={zoomLevel}
								minZoom={minZoom}
								onZoomChange={(zoom) => setZoomLevel({ zoom })}
							/>
						</>
					)}
				</div>
			</ScrollArea>
			{hidden.start && (
				<div className="from-background pointer-events-none absolute inset-y-0 left-0 flex items-center bg-gradient-to-r from-60% to-transparent pr-3">
					<Button variant="text" size="icon" className="pointer-events-auto" aria-label={t("timeline.earlierTools")} onClick={() => scrollTools(-1)}>
						<HugeiconsIcon icon={ArrowLeft01Icon} />
					</Button>
				</div>
			)}
			{hidden.end && (
				<div className="from-background pointer-events-none absolute inset-y-0 right-0 flex items-center bg-gradient-to-l from-60% to-transparent pl-3">
					<Button variant="text" size="icon" className="pointer-events-auto" aria-label={t("timeline.moreTools")} onClick={() => scrollTools(1)}>
						<HugeiconsIcon icon={ArrowRight01Icon} />
					</Button>
				</div>
			)}
		</div>
	);
}

function ToolbarLeftSection() {
	const { t, style } = useI18n();
	const { selectedElements } = useElementSelection();
	const isCurrentlyBookmarked = useEditor((e) =>
		e.scenes.isBookmarked({ time: e.playback.getCurrentTime() }),
	);
	const hasSelection = selectedElements.length > 0;
	// Delete also takes selected keys and mask points away.
	const canDelete = useEditor((e) => e.selection.getActiveSelectionKind() !== null);
	// Premiere Pro's layout has these tools in a strip beside the timeline.
	const phone = useIsMobile();
	const hasToolStrip = usePanelStore((state) => state.layout === "monitors") && !phone;

	const canUndo = useEditor((e) => e.command.canUndo());
	// With older steps let go, Undo past the kept ones says so instead of doing nothing.
	const hasDroppedSteps = useEditor((e) => e.command.hasDroppedSteps());
	const canRedo = useEditor((e) => e.command.canRedo());
	// The step each one takes back or does again, by name where it has one ("Undo Split").
	const undoLabel = useEditor((e) => e.command.getUndoLabel());
	const redoLabel = useEditor((e) => e.command.getRedoLabel());
	// CapCut's row is undo, redo, the cuts, Delete and the marker: what it has not comes after, and its microphone is at the right.
	const capcut = style === "capcut" && !phone;
	// With a selection, Split cuts only the selected clips (as W does); without, every clip (as S does). CapCut's needs a selection.
	const splitAction = hasSelection || capcut ? "split-selected" : "split";

	const handleAction = ({
		action,
		event,
	}: {
		action: TActionWithOptionalArgs;
		event: React.MouseEvent;
	}) => {
		event.stopPropagation();
		invokeAction(action);
	};

	// The other cuts at the playhead, one click behind Split.
	const moreSplits = (
		<DropdownMenu modal={false}>
			<ToolbarButton
				icon={<HugeiconsIcon icon={ArrowDown01Icon} />}
				tooltip={t("timeline.moreSplits")}
				narrow
				buttonWrapper={(button) => <DropdownMenuTrigger asChild data-split-more>{button}</DropdownMenuTrigger>}
			/>
			<DropdownMenuContent align="start" className="min-w-60" data-split-more>
				{splitMenuActions(capcut ? style : "bopcut").map((action) => {
					const { icon, labelKey, needsSelection } = SPLIT_MENU_ITEMS[action];
					return (
						<Fragment key={action}>
							{action === "freeze-frame" && <DropdownMenuSeparator />}
							<SplitMenuItem action={action} icon={icon} label={t(labelKey)} disabled={needsSelection && !hasSelection} />
						</Fragment>
					);
				})}
			</DropdownMenuContent>
		</DropdownMenu>
	);
	const more = (
		<>
			{!hasToolStrip && <FineTrimMenu />}
			<ToolbarButton
				icon={<HugeiconsIcon icon={Copy01Icon} />}
				tooltip={t("timeline.duplicateElement")}
				action="duplicate-selected"
				disabled={!hasSelection}
				onClick={({ event }) =>
					handleAction({ action: "duplicate-selected", event })
				}
			/>
		</>
	);

	return (
		<div className="flex items-center gap-1">
			{!capcut && <VoiceOverControl />}
			{!capcut && <ScriptToggle />}
			<TooltipProvider delayDuration={500}>
				{/* Visible buttons for touch screens, where there are no keyboard shortcuts. */}
				<ToolbarButton
					icon={<HugeiconsIcon icon={Undo02Icon} />}
					tooltip={undoLabel ? t("history.undoNamed", { step: t(undoLabel) }) : t("shortcuts.action.undo")}
					action="undo"
					disabled={!canUndo && !hasDroppedSteps}
					onClick={({ event }) => handleAction({ action: "undo", event })}
				/>
				<ToolbarButton
					icon={<HugeiconsIcon icon={Redo02Icon} />}
					tooltip={redoLabel ? t("history.redoNamed", { step: t(redoLabel) }) : t("shortcuts.action.redo")}
					action="redo"
					disabled={!canRedo}
					onClick={({ event }) => handleAction({ action: "redo", event })}
				/>

				<div className="bg-border mx-1 h-6 w-px" />

				<ToolbarButton
					icon={capcut ? <CutIcon /> : <HugeiconsIcon icon={ScissorIcon} />}
					tooltip={t("timeline.splitElement")}
					action={splitAction}
					disabled={capcut && !hasSelection}
					onClick={({ event }) => handleAction({ action: splitAction, event })}
				/>
				{!capcut && moreSplits}
				{/* CapCut keeps Delete left and Delete right beside Split. */}
				{capcut && (
					<>
						<ToolbarButton
							icon={<CutIcon gone="left" />}
							tooltip={t("timeline.splitLeft")}
							action="split-left"
							disabled={!hasSelection}
							onClick={({ event }) => handleAction({ action: "split-left", event })}
						/>
						<ToolbarButton
							icon={<CutIcon gone="right" />}
							tooltip={t("timeline.splitRight")}
							action="split-right"
							disabled={!hasSelection}
							onClick={({ event }) => handleAction({ action: "split-right", event })}
						/>
					</>
				)}

				{!capcut && more}

				<ToolbarButton
					icon={<HugeiconsIcon icon={Delete02Icon} />}
					tooltip={t("timeline.deleteElement")}
					action="delete-selected"
					disabled={!canDelete}
					onClick={({ event }) =>
						handleAction({ action: "delete-selected", event })
					}
				/>

				<div className="bg-border mx-1 h-6 w-px" />

				<Tooltip>
					<ToolbarButton
						icon={<HugeiconsIcon icon={Bookmark02Icon} />}
						isActive={isCurrentlyBookmarked}
						tooltip={isCurrentlyBookmarked ? t("timeline.removeBookmark") : t("timeline.addBookmark")}
						action="toggle-bookmark"
						onClick={({ event }) =>
							handleAction({ action: "toggle-bookmark", event })
						}
					/>
				</Tooltip>

				{capcut && (
					<>
						<div className="bg-border mx-1 h-6 w-px" />
						{moreSplits}
						{more}
					</>
				)}

				<NotesButton />

				<GraphEditorButton />
			</TooltipProvider>
			{capcut && <ScriptToggle />}
		</div>
	);
}

/** On its own: while a keyframe is selected, it follows every move of a drag. */
function GraphEditorButton() {
	const graphEditor = useGraphEditorController();
	return (
		<GraphEditorPopover
			open={graphEditor.open}
			onOpenChange={graphEditor.onOpenChange}
			value={
				graphEditor.state.status === "ready"
					? graphEditor.state.cubicBezier
					: null
			}
			message={graphEditor.message}
			componentOptions={graphEditor.state.componentOptions}
			activeComponentKey={graphEditor.state.activeComponentKey}
			onActiveComponentKeyChange={graphEditor.onActiveComponentKeyChange}
			onPreviewValue={graphEditor.onPreviewValue}
			onCommitValue={graphEditor.onCommitValue}
			onCancelPreview={graphEditor.onCancelPreview}
			canBounce={graphEditor.canBounce}
			onBounce={graphEditor.onBounce}
			overview={graphEditor.open && <WholeMovement state={graphEditor.state} />}
		>
			<ToolbarButton
				icon={<HugeiconsIcon icon={Chart03Icon} />}
				tooltip={graphEditor.tooltip}
				disabled={!graphEditor.canOpen}
				buttonWrapper={(button) =>
					graphEditor.canOpen ? (
						<PopoverTrigger asChild>{button}</PopoverTrigger>
					) : (
						button
					)
				}
			/>
		</GraphEditorPopover>
	);
}

export function ToolbarRightSection({
	zoomLevel,
	minZoom,
	onZoomChange,
}: {
	zoomLevel: number;
	minZoom: number;
	onZoomChange: (zoom: number) => void;
}) {
	const { t, style } = useI18n();
	const phone = useIsMobile();
	const capcut = style === "capcut" && !phone;
	const snappingEnabled = useTimelineStore((s) => s.snappingEnabled);
	const toggleSnapping = useTimelineStore((s) => s.toggleSnapping);
	const ripple = useRippleMode();

	const snaps = (
		<ToolbarButton
			icon={<HugeiconsIcon icon={MagnetIcon} />}
			isActive={snappingEnabled}
			pressed={snappingEnabled}
			tooltip={t("timeline.snapping")}
			action="toggle-snapping"
			onClick={() => toggleSnapping()}
		/>
	);
	const ripplesMain = (
		<ToolbarButton
			icon={<OcRippleIcon size={24} className="scale-110" />}
			isActive={ripple.scope !== "off"}
			pressed={ripple.scope !== "off"}
			tooltip={t(ripple.onMain ? "timeline.rippleMain" : "timeline.ripple")}
			action="toggle-ripple-editing"
			onClick={ripple.toggle}
		/>
	);

	return (
		<div className="flex items-center gap-1">
			<MixMeter className="max-md:hidden" />
			{capcut && <VoiceOverControl />}
			<TooltipProvider delayDuration={500}>
				{capcut ? <>{ripplesMain}{snaps}</> : <>{snaps}{ripplesMain}</>}
			</TooltipProvider>

			<div className="bg-border mx-1 h-6 w-px" />

			<div className="flex items-center gap-1">
				{capcut && (
					<IconTooltip label={t("shortcuts.action.timeline-zoom-fit")} action="timeline-zoom-fit">
						<Button
							variant="text"
							size="icon"
							aria-label={t("shortcuts.action.timeline-zoom-fit")}
							onClick={() => invokeAction("timeline-zoom-fit", undefined, "mouseclick")}
						>
							<HugeiconsIcon icon={ArrowExpandIcon} />
						</Button>
					</IconTooltip>
				)}
				{/* As - and = do: the timeline handles both (timeline-zoom-out, timeline-zoom-in). */}
				<IconTooltip label={t("timeline.zoomOut")} action="timeline-zoom-out">
					<Button
						variant="text"
						size="icon"
						aria-label={t("timeline.zoomOut")}
						onClick={() => invokeAction("timeline-zoom-out", undefined, "mouseclick")}
					>
						<HugeiconsIcon icon={SearchMinusIcon} />
					</Button>
				</IconTooltip>
				<Slider
					className="w-28"
					aria-label={t("timeline.zoom")}
					value={[zoomToSlider({ zoomLevel, minZoom })]}
					onValueChange={(values) =>
						onZoomChange(sliderToZoom({ sliderPosition: values[0], minZoom }))
					}
					min={0}
					max={1}
					step={0.005}
				/>
				<IconTooltip label={t("timeline.zoomIn")} action="timeline-zoom-in">
					<Button
						variant="text"
						size="icon"
						aria-label={t("timeline.zoomIn")}
						onClick={() => invokeAction("timeline-zoom-in", undefined, "mouseclick")}
					>
						<HugeiconsIcon icon={SearchAddIcon} />
					</Button>
				</IconTooltip>
			</div>
		</div>
	);
}

/** Two halves with a gap, as CapCut draws its cuts; the half that goes is dashed. */
function CutIcon({ gone }: { gone?: "left" | "right" }) {
	const half = (side: "left" | "right") => gone === side ? "2 2.4" : undefined;
	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
			<path d="M4.5 4.5H9v15H4.5" strokeDasharray={half("left")} />
			<path d="M19.5 4.5H15v15h4.5" strokeDasharray={half("right")} />
		</svg>
	);
}

const SPLIT_MENU_ITEMS = {
	"split-left": { icon: AlignLeftIcon, labelKey: "timeline.splitLeft", needsSelection: true },
	"split-right": { icon: AlignRightIcon, labelKey: "timeline.splitRight", needsSelection: true },
	"split-left-close": { icon: ArrowLeftDoubleIcon, labelKey: "timeline.splitLeftClose", needsSelection: true },
	"close-gap": { icon: ArrowShrinkIcon, labelKey: "timeline.closeGapAtPlayhead", needsSelection: false },
	"freeze-frame": { icon: SnowIcon, labelKey: "timeline.freezeFrame", needsSelection: false },
} as const satisfies Record<string, { icon: IconSvgElement; labelKey: StaticMessageKey; needsSelection: boolean }>;

/**
 * What the arrow beside Split offers: the other cuts at the playhead, Close gap, then Freeze frame. CapCut
 * shows Delete left and Delete right as buttons of their own, so its menu leaves them out.
 */
export function splitMenuActions(style: EditorStyle): Array<keyof typeof SPLIT_MENU_ITEMS> {
	return [...(style === "capcut" ? [] : (["split-left", "split-right"] as const)), "split-left-close", "close-gap", "freeze-frame"];
}

/** A cut in the Split menu, with the key set for it. */
function SplitMenuItem({ action, icon, label, disabled }: {
	action: TActionWithOptionalArgs; icon: IconSvgElement; label: string; disabled?: boolean;
}) {
	const shortcut = useActionShortcut(action);
	return (
		<DropdownMenuItem data-split-action={action} disabled={disabled} icon={<HugeiconsIcon icon={icon} />} onSelect={() => invokeAction(action)}>
			{label}
			{shortcut ? <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut> : null}
		</DropdownMenuItem>
	);
}

/** Roll, Slip and Slide, behind one button: it shows the tool that is on. */
function FineTrimMenu() {
	const { t } = useI18n();
	const tool = useFineTrimStore((state) => state.tool);
	return (
		<DropdownMenu modal={false}>
			<ToolbarButton
				icon={<FineTrimIcon kind={tool ?? "roll"} />}
				isActive={tool !== null}
				tooltip={t("fineTrim.menu")}
				buttonWrapper={(button) => <DropdownMenuTrigger asChild data-fine-trim-menu>{button}</DropdownMenuTrigger>}
			/>
			<DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-1rem)]">
				{FINE_TRIM_TOOLS.map((entry) => <FineTrimToolItem key={entry.action} entry={entry} />)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The scene's open notes, one click away when the person comes back from their AI app. */
function NotesButton() {
	const { t } = useI18n();
	const bookmarks = useSceneBookmarks();
	// Inside a compound clip, the root timeline's notes count too (the list shows them).
	const root = useRootBookmarks();
	const notes = [...noteBookmarks(bookmarks), ...noteBookmarks(root.bookmarks)];
	const open = notes.length;
	// Reviews waiting for the person's answer come first: the badge counts only them, in their own
	// colour; the tooltip also says how many other notes are open.
	const { review, others } = reviewCounts(notes);
	return (
		<Popover>
			<ToolbarButton
				icon={<HugeiconsIcon icon={Note01Icon} />}
				tooltip={review ? (others ? t("notes.reviewCount", { review, count: others }) : t("notes.reviewOnly", { review })) : open ? t("notes.openCount", { count: open }) : t("notes.title")}
				badge={review || open}
				badgeTone={review ? "attention" : undefined}
				buttonWrapper={(button) => <PopoverTrigger asChild>{button}</PopoverTrigger>}
			/>
			<PopoverContent align="start" className="w-80 p-3">
				<NotesList />
			</PopoverContent>
		</Popover>
	);
}

function ToolbarButton({
	icon,
	tooltip,
	action,
	onClick,
	disabled,
	isActive,
	pressed,
	badge,
	badgeTone,
	buttonWrapper,
	narrow,
}: {
	icon: React.ReactNode;
	tooltip: string;
	/** The action the button runs: the tooltip shows the key set for it. */
	action?: TActionWithOptionalArgs;
	onClick?: ({ event }: { event: React.MouseEvent }) => void;
	disabled?: boolean;
	isActive?: boolean;
	/** An on/off toggle whose name stays the same: its state for screen readers. */
	pressed?: boolean;
	/** A count in the corner (left out at 0); the tooltip says it in words. */
	badge?: number;
	/** "attention": the count is of things waiting for the person, in amber. */
	badgeTone?: "attention";
	buttonWrapper?: (button: React.ReactElement) => React.ReactElement;
	/** Half as wide: an arrow that opens a menu next to the button it belongs to. */
	narrow?: boolean;
}) {
	const button = (
		<Button
			variant={isActive ? "secondary" : "text"}
			size="icon"
			disabled={disabled}
			aria-label={tooltip}
			aria-pressed={pressed}
			onClick={onClick ? (event) => onClick({ event }) : undefined}
			className={cn(
				"rounded-sm",
				narrow ? "-ml-1 w-6 pointer-coarse:w-9 aria-expanded:bg-muted [&_svg]:size-3.5" : "",
				badge ? "relative" : "",
				disabled ? "cursor-not-allowed opacity-50" : "",
			)}
		>
			{icon}
			{badge ? (
				<span aria-hidden="true" data-badge={badgeTone ?? ""} className={cn("absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full px-0.5 text-center text-[9px] leading-3.5 font-semibold", badgeTone === "attention" ? "bg-amber-400 text-black" : "bg-primary text-primary-foreground")}>
					{badge > 99 ? "99+" : badge}
				</span>
			) : null}
		</Button>
	);
	const trigger = disabled ? (
		<span className="inline-flex">{button}</span>
	) : buttonWrapper ? (
		buttonWrapper(button)
	) : (
		button
	);

	return (
		<Tooltip delayDuration={200}>
			<TooltipTrigger asChild>{trigger}</TooltipTrigger>
			<TooltipContent>
				{tooltip}
				{action ? <ShortcutHint action={action} /> : null}
			</TooltipContent>
		</Tooltip>
	);
}
