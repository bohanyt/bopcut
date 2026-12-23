"use client";

import { useI18n } from "@/i18n/provider";
import { memo } from "react";
import { useEditor } from "@/editor/use-editor";
import { invokeAction } from "@/actions";
import { CurrentTimecode } from "@/components/current-timecode";
import { scrubsUnderPreview } from "@/editor/editor-style";
import type { StaticMessageKey } from "@/i18n/translate";
import { PreviewScrubber } from "./preview-scrubber";
import { Button } from "@/components/ui/button";
import {
	ArrowLeft01Icon,
	ArrowRight01Icon,
	FullScreenIcon,
	Layers01Icon,
	NextIcon,
	PauseIcon,
	PlayIcon,
	PreviousIcon,
	ThreeDViewIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Separator } from "@/components/ui/separator";
import {
	Select,
	SelectTrigger,
	SelectContent,
	SelectItem,
	SelectSeparator,
} from "@/components/ui/select";
import { PREVIEW_ZOOM_PRESETS } from "@/preview/zoom";
import { usePreviewViewport } from "./preview-viewport";
import { GridPopover } from "./guide-popover";
import { BookmarkAreaButton } from "./bookmark-area";
import { AnglesButton } from "@/multicam/components/angles-panel";
import { usePreviewStore } from "@/preview/preview-store";
import { isPreviewQuality } from "@/preview/quality";
import { formatMediaTimecode } from "@/wasm";
import { TIMELINE_COMPOUND_THEME } from "@/timeline/components/theme";
import { is3dScene } from "@/timeline/scene3d";
import { Hand, MoreHorizontal, PanelRight } from "lucide-react";
import { styleLayout, usePanelStore } from "@/editor/panel-store";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PreviewOverlayControl } from "@/preview/overlays";
import { useActionShortcut } from "@/actions/shortcut-label";
import { useMakeCover, usePreviewSnapshotActions } from "./context-menu";
import { cn } from "@/utils/ui";
import { IconTooltip } from "@/components/ui/icon-tooltip";

/** On touch screens, controls of at least 36 px (32 px is the floor); a mouse keeps the compact look. */
export const TOUCH_TARGET = "pointer-coarse:size-9";
const TOUCH_SELECT = "pointer-coarse:h-9";

type OverlayProps = {
	overlayControls?: PreviewOverlayControl[];
	onOverlayVisibilityChange?: (params: { overlayId: string; isVisible: boolean }) => void;
};

/** Not drawn again with the preview's picture, which changes on every move of a drag: each control follows what it shows. */
export const PreviewToolbar = memo(function PreviewToolbar({
	compact,
	narrow = compact,
	isFullscreen = false,
	onToggleFullscreen,
	overlayControls = [],
	onOverlayVisibilityChange,
}: {
	compact: boolean;
	/** Too narrow for a bar across it: the same controls in rows. */
	narrow?: boolean;
	isFullscreen?: boolean;
	onToggleFullscreen: () => void;
} & OverlayProps) {
	const { t, style } = useI18n();
	const view = (
		<>
			<HandToolToggle />
			<BookmarkAreaButton />
			<AnglesButton className={TOUCH_TARGET} />
			<PreviewMoreMenu overlayControls={overlayControls} onOverlayVisibilityChange={onOverlayVisibilityChange} />
			{!isFullscreen && <PreviewLayoutToggle />}
			<IconTooltip label={t("preview.fullscreen")}>
				<Button variant="text" className={TOUCH_TARGET} onClick={onToggleFullscreen} aria-label={t("preview.fullscreen")}>
					<HugeiconsIcon icon={FullScreenIcon} />
				</Button>
			</IconTooltip>
		</>
	);
	if (!narrow && scrubsUnderPreview(style)) {
		// Filmora: the bar and the time on one line. Premiere Pro: the times at both ends, the bar under them.
		const inline = style === "filmora";
		return (
			<div data-preview-bar={style} className="flex shrink-0 flex-col gap-1.5 px-3 pt-2 pb-2">
				{inline ? (
					<div className="flex items-center gap-3"><PreviewScrubber /><TimecodeDisplay /></div>
				) : (
					<>
						<div className="flex items-center gap-3">
							<CurrentTimecode />
							<ZoomSelect />
							<CompoundSceneLabel />
							<span className="ml-auto" />
							<QualitySelect />
							<TotalTime />
						</div>
						<div className="flex items-center"><PreviewScrubber /></div>
					</>
				)}
				<div className={cn("items-center", inline ? "flex justify-between" : "grid grid-cols-[1fr_auto_1fr]")}>
					{inline ? null : <span />}
					<Transport />
					<div className="flex items-center justify-self-end gap-2">
						{inline && <><CompoundSceneLabel /><QualitySelect /><ZoomSelect /></>}
						{view}
					</div>
				</div>
			</div>
		);
	}
	return (
		<div className={
			compact
				? "flex flex-wrap items-center justify-between gap-2 px-2 pb-3 pt-3"
				: "grid grid-cols-[1fr_auto_1fr] items-center pb-3 pt-5 px-5"
		}>
			<div className="flex min-w-0 items-center gap-3">
				<TimecodeDisplay />
				<CompoundSceneLabel />
			</div>
			<PlayPauseButton />
			<div className="ml-auto justify-self-end flex flex-wrap items-center justify-end gap-2.5">
				<QualitySelect />
				<ZoomSelect />
				<HandToolToggle />
				<BookmarkAreaButton />
				<AnglesButton className={TOUCH_TARGET} />
				<PreviewMoreMenu overlayControls={overlayControls} onOverlayVisibilityChange={onOverlayVisibilityChange} />
				<Separator orientation="vertical" className="h-4" />
				{/* v0.4.0 */}
				{/* <GridPopover>
					<Button
						variant={activeGuideDefinition ? "secondary" : "text"}
						size="icon"
					>
						{activeGuideDefinition ? (
							activeGuideDefinition.renderTriggerIcon()
						) : (
							<HugeiconsIcon icon={GridTableIcon} />
						)}
					</Button>
				</GridPopover> */}
				{!isFullscreen && <PreviewLayoutToggle />}
				<IconTooltip label={t("preview.fullscreen")}>
					<Button variant="text" className={TOUCH_TARGET} onClick={onToggleFullscreen} aria-label={t("preview.fullscreen")}>
						<HugeiconsIcon icon={FullScreenIcon} />
					</Button>
				</IconTooltip>
			</div>
		</div>
	);
});

/**
 * Preview on the right, or above the timeline: with the other view controls, not among the header's
 * project actions. Not in full screen (the preview would move out of it) nor on a phone, whose layout has
 * one place for the preview.
 */
export function PreviewLayoutToggle() {
	const { t, style } = useI18n();
	const layout = usePanelStore((state) => state.layout);
	const setLayout = usePanelStore((state) => state.setLayout);
	const isExportRunning = useEditor((editor) => editor.renderer.isExportRunning());
	const isPreviewRight = layout === "preview-right";
	// Off goes back to the editor style's own arrangement (Premiere Pro's has the preview on top).
	const baseLayout = styleLayout(style).layout;
	return (
		<Button
			variant="text"
			className={cn(TOUCH_TARGET, "max-md:hidden", isPreviewRight && "text-primary")}
			aria-pressed={isPreviewRight}
			aria-label={t("editor.previewRight")}
			disabled={isExportRunning}
			title={isExportRunning ? t("editor.changeLayoutAfterExport") : t("editor.previewRight")}
			onClick={() => setLayout(isPreviewRight ? baseLayout : "preview-right")}
		>
			<PanelRight />
		</Button>
	);
}

/**
 * While zoomed in: the hand tool, so a finger (or the main button) pans the picture. Without it,
 * panning needs the middle button or the wheel, which touch screens do not have.
 */
function HandToolToggle() {
	const { t } = useI18n();
	const { canPan, handTool, setHandTool } = usePreviewViewport();
	if (!canPan) return null;
	return (
		<Button
			variant="text"
			className={cn(TOUCH_TARGET, handTool && "text-primary")}
			aria-pressed={handTool}
			aria-label={t("preview.handTool")}
			title={t("preview.handTool")}
			onClick={() => setHandTool(!handTool)}
		>
			<Hand />
		</Button>
	);
}

/** What the preview's right-click menu has, for screens without a right click. */
function PreviewMoreMenu({ overlayControls = [], onOverlayVisibilityChange }: OverlayProps) {
	const { t } = useI18n();
	const snapshots = usePreviewSnapshotActions();
	const cover = useMakeCover();
	const groupKey = useActionShortcut("group-selected");
	const ungroupKey = useActionShortcut("ungroup-selected");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="text" className={TOUCH_TARGET} aria-label={t("preview.more")} title={t("preview.more")}>
					<MoreHorizontal />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-52">
				<DropdownMenuItem onClick={() => invokeAction("group-selected")}>
					{t("timeline.group")}
					{groupKey && <DropdownMenuShortcut>{groupKey}</DropdownMenuShortcut>}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={() => invokeAction("ungroup-selected")}>
					{t("timeline.ungroup")}
					{ungroupKey && <DropdownMenuShortcut>{ungroupKey}</DropdownMenuShortcut>}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem onClick={() => void snapshots.save()}>{t("preview.saveSnapshot")}</DropdownMenuItem>
				<DropdownMenuItem onClick={() => void snapshots.copy()}>{t("preview.copySnapshot")}</DropdownMenuItem>
				<DropdownMenuItem onClick={cover.make}>{t("preview.makeCover")}</DropdownMenuItem>
				{cover.makeWide && <DropdownMenuItem onClick={cover.makeWide}>{t("preview.makeCoverWide")}</DropdownMenuItem>}
				{overlayControls.length > 0 && onOverlayVisibilityChange && <DropdownMenuSeparator />}
				{onOverlayVisibilityChange && overlayControls.map((overlay) => (
					<DropdownMenuCheckboxItem
						key={overlay.id}
						checked={overlay.isVisible}
						onCheckedChange={(checked) => onOverlayVisibilityChange({ overlayId: overlay.id, isVisible: !!checked })}
					>
						{t(overlay.labelKey)}
					</DropdownMenuCheckboxItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Name of the open compound clip, so the preview says what it is showing. */
function CompoundSceneLabel() {
	const { t } = useI18n();
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull());
	if (scene?.kind !== "compound") return null;
	const space3d = is3dScene(scene);
	return (
		<span
			className="flex min-w-0 items-center gap-1 text-xs"
			title={t(space3d ? "scene3d.editing" : "preview.compound")}
		>
			<HugeiconsIcon
				icon={space3d ? ThreeDViewIcon : Layers01Icon}
				size={12}
				className="shrink-0"
				style={{ color: TIMELINE_COMPOUND_THEME.accentColor }}
			/>
			<span className="truncate">{scene.name}</span>
		</span>
	);
}

function TimecodeDisplay() {
	return (
		<div className="flex items-center">
			<CurrentTimecode className="text-center" />
			<span className="text-muted-foreground px-2 font-mono text-xs">/</span>
			<TotalTime />
		</div>
	);
}

function TotalTime() {
	const total = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	return <span data-total-time="" className="text-muted-foreground font-mono text-xs">{formatMediaTimecode({ time: total, format: "HH:MM:SS:FF", fps })}</span>;
}

/** The buttons around Play that Premiere Pro and Filmora have under the picture: the ends, and one frame back or on. */
function TransportButton({ action, icon, labelKey }: { action: "goto-start" | "frame-step-backward" | "frame-step-forward" | "goto-end"; icon: IconSvgElement; labelKey: StaticMessageKey }) {
	const { t } = useI18n();
	return (
		<IconTooltip label={t(labelKey)} action={action}>
			<Button variant="text" size="icon" className={TOUCH_TARGET} aria-label={t(labelKey)} onClick={() => invokeAction(action, undefined, "mouseclick")}>
				<HugeiconsIcon icon={icon} />
			</Button>
		</IconTooltip>
	);
}

function Transport() {
	return (
		<div data-transport="" className="flex items-center gap-1">
			<TransportButton action="goto-start" icon={PreviousIcon} labelKey="shortcuts.action.goto-start" />
			<TransportButton action="frame-step-backward" icon={ArrowLeft01Icon} labelKey="shortcuts.action.frame-step-backward" />
			<PlayPauseButton />
			<TransportButton action="frame-step-forward" icon={ArrowRight01Icon} labelKey="shortcuts.action.frame-step-forward" />
			<TransportButton action="goto-end" icon={NextIcon} labelKey="shortcuts.action.goto-end" />
		</div>
	);
}

function QualitySelect() {
	const { t } = useI18n();
	const quality = usePreviewStore((state) => state.quality);
	const setQuality = usePreviewStore((state) => state.setQuality);
	const labels = { full: t("preview.full"), half: "\u00bd", quarter: "\u00bc" };
	return (
		<Select
			value={quality}
			onValueChange={(value) => {
				if (isPreviewQuality(value)) setQuality(value);
			}}
		>
			<SelectTrigger className={TOUCH_SELECT} aria-label={t("preview.quality")}>
				{labels[quality]}
			</SelectTrigger>
			<SelectContent>
				<SelectItem value="full">{labels.full}</SelectItem>
				<SelectItem value="half">{"\u00bd"}</SelectItem>
				<SelectItem value="quarter">{"\u00bc"}</SelectItem>
			</SelectContent>
		</Select>
	);
}

/** The zoom menu's percents: the presets, plus the current one when wheel zoom left it between them. */
export function zoomMenuPercents({ zoomPercent, isAtFit }: { zoomPercent: number; isAtFit: boolean }): number[] {
	const presets: number[] = [...PREVIEW_ZOOM_PRESETS];
	if (isAtFit || presets.includes(zoomPercent)) return presets;
	return [...presets, zoomPercent].sort((a, b) => a - b);
}

function ZoomSelect() {
	const { t } = useI18n();
	const { isAtFit, zoomPercent, fitToScreen, setViewportPercent } =
		usePreviewViewport();

	const displayLabel = isAtFit ? t("preview.fit") : `${zoomPercent}%`;

	const onValueChange = (value: string) => {
		if (value === "fit") {
			fitToScreen();
		} else {
			setViewportPercent({ percent: Number(value) });
		}
	};

	return (
		<Select
			value={isAtFit ? "fit" : String(zoomPercent)}
			onValueChange={onValueChange}
		>
			<SelectTrigger className={`tabular-nums ${TOUCH_SELECT}`} aria-label={t("preview.zoom")}>{displayLabel}</SelectTrigger>
			<SelectContent>
				<SelectItem value="fit">{t("preview.fit")}</SelectItem>
				<SelectSeparator />
				{/* The value in use is always one of the items, so the menu shows which is chosen. */}
				{zoomMenuPercents({ zoomPercent, isAtFit }).map((preset) => (
					<SelectItem key={preset} value={String(preset)}>
						{preset}%
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function PlayPauseButton() {
	const { t } = useI18n();
	const isPlaying = useEditor((e) => e.playback.getIsPlaying());

	return (
		<IconTooltip label={t(isPlaying ? "preview.pause" : "preview.play")} action="toggle-play">
			<Button
				variant="text"
				size="icon"
				className={TOUCH_TARGET}
				aria-label={t(isPlaying ? "preview.pause" : "preview.play")}
				onClick={() => invokeAction("toggle-play")}
			>
				<HugeiconsIcon icon={isPlaying ? PauseIcon : PlayIcon} />
			</Button>
		</IconTooltip>
	);
}
