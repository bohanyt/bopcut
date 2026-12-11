import { useRef } from "react";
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
import {
	SplitButton,
	SplitButtonLeft,
	SplitButtonRight,
	SplitButtonSeparator,
} from "@/components/ui/split-button";
import { Slider } from "@/components/ui/slider";
import { TIMELINE_ZOOM_BUTTON_FACTOR } from "./interaction";
import { TIMELINE_ZOOM_MAX } from "@/timeline/scale";
import { sliderToZoom, zoomToSlider } from "@/timeline/zoom-utils";
import { ScenesView } from "@/components/editor/scenes-view";
import { type TActionWithOptionalArgs, invokeAction } from "@/actions";
import { IconTooltip, ShortcutHint } from "@/components/ui/icon-tooltip";
import {
	canToggleSourceAudio,
	isSourceAudioSeparated,
} from "@/timeline/audio-separation";
import { hasMediaId } from "@/timeline";
import { cn } from "@/utils/ui";
import { useTimelineStore } from "@/timeline/timeline-store";
import { ScrollArea } from "@/components/ui/scroll-area";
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
	Link02Icon,
	Layers01Icon,
	Chart03Icon,
	Unlink02Icon,
	Undo02Icon,
	Redo02Icon,
	ArrowLeftDoubleIcon,
	AudioWave01Icon,
	Note01Icon,
	ArrowLeft01Icon,
	ArrowRight01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { OcRippleIcon } from "@/components/icons";
import { GraphEditorPopover } from "./graph-editor/popover";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NotesList, useRootBookmarks, useSceneBookmarks } from "@/timeline/bookmarks/components/notes-list";
import { noteBookmarks } from "@/timeline/bookmarks/open-notes";
import { useGraphEditorController } from "./graph-editor/use-controller";
import { ScriptToggle, VoiceOverControl } from "@/recording/voice-over-control";
import { useTightenPausesRequest } from "@/editing/components/tighten-pauses-dialog";

export function TimelineToolbar({
	zoomLevel,
	minZoom,
	setZoomLevel,
}: {
	zoomLevel: number;
	minZoom: number;
	setZoomLevel: ({ zoom }: { zoom: number }) => void;
}) {
	const handleZoom = ({ direction }: { direction: "in" | "out" }) => {
		const newZoomLevel =
			direction === "in"
				? Math.min(TIMELINE_ZOOM_MAX, zoomLevel * TIMELINE_ZOOM_BUTTON_FACTOR)
				: Math.max(minZoom, zoomLevel / TIMELINE_ZOOM_BUTTON_FACTOR);
		setZoomLevel({ zoom: newZoomLevel });
	};

	const { t } = useI18n();
	const scrollRef = useRef<HTMLDivElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const hidden = useHiddenEdges({ scrollRef, contentRef });
	const scrollTools = (direction: 1 | -1) => {
		const scroller = scrollRef.current;
		scroller?.scrollBy({ left: direction * scroller.clientWidth * 0.8, behavior: "smooth" });
	};

	// On a narrow screen the tools run past the edge: an arrow on that side shows there are more.
	return (
		<div className="relative border-b">
			<ScrollArea ref={scrollRef} className="scrollbar-hidden">
				<div ref={contentRef} className="flex h-10 pointer-coarse:h-12 w-max min-w-full items-center justify-between gap-2 px-2 py-1">
					<ToolbarLeftSection />

					<SceneSelector />

					<ToolbarRightSection
						zoomLevel={zoomLevel}
						minZoom={minZoom}
						onZoomChange={(zoom) => setZoomLevel({ zoom })}
						onZoom={handleZoom}
					/>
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
	const { t } = useI18n();
	const editor = useEditor();
	const mediaAssets = useEditor((currentEditor) =>
		currentEditor.media.getAssets(),
	);
	const { selectedElements } = useElementSelection();
	const graphEditor = useGraphEditorController();
	const isCurrentlyBookmarked = useEditor((e) =>
		e.scenes.isBookmarked({ time: e.playback.getCurrentTime() }),
	);
	const selectedElement =
		selectedElements.length === 1
			? (editor.timeline.getElementsWithTracks({
					elements: selectedElements,
				})[0] ?? null)
			: null;
	const selectedMediaAsset = (() => {
		if (!selectedElement) {
			return null;
		}

		const { element } = selectedElement;
		if (!hasMediaId(element)) {
			return null;
		}

		return mediaAssets.find((asset) => asset.id === element.mediaId) ?? null;
	})();
	const canToggleSelectedSourceAudio =
		!!selectedElement &&
		canToggleSourceAudio(selectedElement.element, selectedMediaAsset);
	const isSelectedSourceAudioSeparated =
		selectedElement?.element.type === "video" &&
		isSourceAudioSeparated({
			element: selectedElement.element,
		});

	// The selected audio clips (takes), for Tighten pauses.
	const selectedTakes = editor.timeline.getElementsWithTracks({ elements: selectedElements })
		.filter(({ element }) => element.type === "audio")
		.map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));

	const canUndo = useEditor((e) => e.command.canUndo());
	const canRedo = useEditor((e) => e.command.canRedo());
	// The step each one takes back or does again, by name where it has one ("Undo Split").
	const undoLabel = useEditor((e) => e.command.getUndoLabel());
	const redoLabel = useEditor((e) => e.command.getRedoLabel());
	// With a selection, Split cuts only the selected clips (as W does); without, every clip (as S does).
	const splitAction = selectedElements.length > 0 ? "split-selected" : "split";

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

	return (
		<div className="flex items-center gap-1">
			<VoiceOverControl />
			<ScriptToggle />
			<TooltipProvider delayDuration={500}>
				{/* Visible buttons for touch screens, where there are no keyboard shortcuts. */}
				<ToolbarButton
					icon={<HugeiconsIcon icon={Undo02Icon} />}
					tooltip={undoLabel ? t("history.undoNamed", { step: t(undoLabel) }) : t("shortcuts.action.undo")}
					action="undo"
					disabled={!canUndo}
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
					icon={<HugeiconsIcon icon={ScissorIcon} />}
					tooltip={t("timeline.splitElement")}
					action={splitAction}
					onClick={({ event }) => handleAction({ action: splitAction, event })}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={AlignLeftIcon} />}
					tooltip={t("timeline.splitLeft")}
					action="split-left"
					disabled={selectedElements.length === 0}
					onClick={({ event }) => handleAction({ action: "split-left", event })}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={AlignRightIcon} />}
					tooltip={t("timeline.splitRight")}
					action="split-right"
					disabled={selectedElements.length === 0}
					onClick={({ event }) =>
						handleAction({ action: "split-right", event })
					}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={ArrowLeftDoubleIcon} />}
					tooltip={t("timeline.splitLeftClose")}
					action="split-left-close"
					disabled={selectedElements.length === 0}
					onClick={({ event }) => handleAction({ action: "split-left-close", event })}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={AudioWave01Icon} />}
					tooltip={t("pauses.menu")}
					disabled={selectedTakes.length === 0}
					onClick={({ event }) => {
						event.stopPropagation();
						useTightenPausesRequest.setState({ takes: selectedTakes });
					}}
				/>

				<ToolbarButton
					icon={
						<HugeiconsIcon
							icon={isSelectedSourceAudioSeparated ? Unlink02Icon : Link02Icon}
						/>
					}
					tooltip={t(isSelectedSourceAudioSeparated ? "timeline.recoverAudio" : "timeline.extractAudio")}
					action="toggle-source-audio"
					disabled={!canToggleSelectedSourceAudio}
					onClick={({ event }) =>
						handleAction({ action: "toggle-source-audio", event })
					}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={Copy01Icon} />}
					tooltip={t("timeline.duplicateElement")}
					action="duplicate-selected"
					onClick={({ event }) =>
						handleAction({ action: "duplicate-selected", event })
					}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={SnowIcon} />}
					tooltip={t("timeline.freezeFrame")}
					action="freeze-frame"
					onClick={({ event }) => handleAction({ action: "freeze-frame", event })}
				/>

				<ToolbarButton
					icon={<HugeiconsIcon icon={Delete02Icon} />}
					tooltip={t("timeline.deleteElement")}
					action="delete-selected"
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

				<NotesButton />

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
			</TooltipProvider>
		</div>
	);
}

function SceneSelector() {
	const { t } = useI18n();
	const editor = useEditor();
	const currentScene = editor.scenes.getActiveScene();

	return (
		<div>
			<SplitButton className="border-foreground/10 border">
				<SplitButtonLeft>{currentScene?.name || t("timeline.noScene")}</SplitButtonLeft>
				<SplitButtonSeparator />
				<ScenesView>
					<IconTooltip label={t("timeline.scenes")}>
						<SplitButtonRight aria-label={t("timeline.scenes")} onClick={() => {}}>
							<HugeiconsIcon icon={Layers01Icon} className="size-4" />
						</SplitButtonRight>
					</IconTooltip>
				</ScenesView>
			</SplitButton>
		</div>
	);
}

export function ToolbarRightSection({
	zoomLevel,
	minZoom,
	onZoomChange,
	onZoom,
}: {
	zoomLevel: number;
	minZoom: number;
	onZoomChange: (zoom: number) => void;
	onZoom: (options: { direction: "in" | "out" }) => void;
}) {
	const { t } = useI18n();
	const snappingEnabled = useTimelineStore((s) => s.snappingEnabled);
	const rippleEditingEnabled = useTimelineStore((s) => s.rippleEditingEnabled);
	const toggleSnapping = useTimelineStore((s) => s.toggleSnapping);
	const toggleRippleEditing = useTimelineStore((s) => s.toggleRippleEditing);

	return (
		<div className="flex items-center gap-1">
			<TooltipProvider delayDuration={500}>
				<ToolbarButton
					icon={<HugeiconsIcon icon={MagnetIcon} />}
					isActive={snappingEnabled}
					pressed={snappingEnabled}
					tooltip={t("timeline.snapping")}
					action="toggle-snapping"
					onClick={() => toggleSnapping()}
				/>

				<ToolbarButton
					icon={<OcRippleIcon size={24} className="scale-110" />}
					isActive={rippleEditingEnabled}
					pressed={rippleEditingEnabled}
					tooltip={t("timeline.ripple")}
					action="toggle-ripple-editing"
					onClick={() => toggleRippleEditing()}
				/>
			</TooltipProvider>

			<div className="bg-border mx-1 h-6 w-px" />

			<div className="flex items-center gap-1">
				<IconTooltip label={t("timeline.zoomOut")}>
					<Button
						variant="text"
						size="icon"
						aria-label={t("timeline.zoomOut")}
						onClick={() => onZoom({ direction: "out" })}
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
				<IconTooltip label={t("timeline.zoomIn")}>
					<Button
						variant="text"
						size="icon"
						aria-label={t("timeline.zoomIn")}
						onClick={() => onZoom({ direction: "in" })}
					>
						<HugeiconsIcon icon={SearchAddIcon} />
					</Button>
				</IconTooltip>
			</div>
		</div>
	);
}

/** The scene's open notes, one click away when the person comes back from their AI app. */
function NotesButton() {
	const { t } = useI18n();
	const bookmarks = useSceneBookmarks();
	// Inside a compound clip, the root timeline's notes count too (the list shows them).
	const root = useRootBookmarks();
	const open = noteBookmarks(bookmarks).length + noteBookmarks(root.bookmarks).length;
	return (
		<Popover>
			<ToolbarButton
				icon={<HugeiconsIcon icon={Note01Icon} />}
				tooltip={open ? t("notes.openCount", { count: open }) : t("notes.title")}
				badge={open}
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
	buttonWrapper,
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
	buttonWrapper?: (button: React.ReactElement) => React.ReactElement;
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
				badge ? "relative" : "",
				disabled ? "cursor-not-allowed opacity-50" : "",
			)}
		>
			{icon}
			{badge ? (
				<span aria-hidden="true" data-badge className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full px-0.5 text-center text-[9px] leading-3.5 font-semibold">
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
