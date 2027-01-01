"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import { useParams } from "next/navigation";
import {
	ResizablePanelGroup,
	ResizablePanel,
	ResizableHandle,
} from "@/components/ui/resizable";
import { AssetsPanel } from "@/components/editor/panels/assets";
import { PropertiesPanel } from "@/components/editor/panels/properties";
import { Timeline } from "@/timeline/components";
import { TimelineToolStrip } from "@/timeline/components/tool-strip";
import { EditorPreviewFraming, PreviewPanel } from "@/preview/components";
import { EditorHeader } from "@/components/editor/editor-header";
import { EditorProvider } from "@/components/providers/editor-provider";
import { MigrationDialog } from "@/project/components/migration-dialog";
import { EditingElsewhereDialog } from "@/components/editor/editing-elsewhere-dialog";
import { FullVersionsWindow } from "@/components/editor/full-versions-window";
import { rememberPlayhead } from "@/project/playhead-memory";
import { editingTimelineSize, usePanelStore, useStyleLayout } from "@/editor/panel-store";
import { panelsIn } from "@/editor/panel-tree";
import { DockGroups, DockPlace } from "@/components/editor/dock";
import { useStyleShortcuts } from "@/actions/keybindings-store";
import { useRefuseStrayFiles } from "@/media/use-file-drops";
import { usePasteMedia } from "@/media/use-paste-media";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { keepsPhoneSheetOpen, useBackClosesSheet, usePhoneSheet } from "@/components/editor/phone-sheet";
import { installAgentBridge } from "@/agent/bridge";
import { useEditor } from "@/editor/use-editor";
import { Button } from "@/components/ui/button";
import { rendererDevice } from "@/services/renderer/renderer-device";
import { modelGraphics, retryModelGraphics } from "@/model3d/graphics";
import { SplitRecordingHost } from "@/media/split-recording-host";
import { SaveTemplateHost } from "@/templates/components/save-template-host";
import { TightenPausesHost } from "@/editing/components/tighten-pauses-dialog";
import { PreviewWithScript, ScriptPanel, useOpenScript } from "@/recording/script-panel";
import { PHONE_SCRIPT_SHARE } from "@/recording/script-place";
import { useScriptPanel } from "@/recording/script-store";
import { cn } from "@/utils/ui";
import { PickCharacterHost } from "@/editing/components/pick-character-dialog";
import { RemoveAreaHost } from "@/editing/components/remove-area-dialog";
import { SplitLayoutHost } from "@/reframe/components/split-layout-dialog";
import { PhoneAngles } from "@/multicam/components/angles-panel";
import { NotLinedUpHost } from "@/multicam/components/not-lined-up-dialog";
import { ShotSplitHost } from "@/timeline/components/shot-split-dialog";
import { WhichVoiceHost } from "@/revoice/components/which-voice-dialog";
import {
	createPreviewOverlayControl,
	isPreviewOverlayVisible,
	mergePreviewOverlaySources,
} from "@/preview/overlays";
import { usePreviewStore } from "@/preview/preview-store";
import { getGuidePreviewOverlaySource } from "@/guides";
import {
	bookmarkNotesPreviewOverlay,
	getBookmarkPreviewOverlaySource,
} from "@/timeline/bookmarks/index";

export default function Editor() {
	const params = useParams();
	const projectId = params.project_id as string;
	useEffect(() => installAgentBridge(), []);

	return (
			<EditorProvider projectId={projectId}>
				<div className="editor-chrome bg-background flex h-dvh w-screen flex-col overflow-hidden">
					<GraphicsStatusBanner />
					<ModelGraphicsStatusBanner />
					<EditorHeader />
					<div className="min-h-0 min-w-0 flex-1">
						<EditorPreviewFraming>
							<EditorLayout />
						</EditorPreviewFraming>
					</div>
					<MigrationDialog />
					<EditingElsewhereDialog />
					<FullVersionsWindow />
					<SplitLayoutHost />
					<PickCharacterHost />
					<RemoveAreaHost />
					<TightenPausesHost />
					<SaveTemplateHost />
					<SplitRecordingHost />
					<ShotSplitHost />
					<WhichVoiceHost />
					<NotLinedUpHost />
				</div>
			</EditorProvider>
	);
}

function GraphicsStatusBanner() {
	const { t } = useI18n();
	const status = useSyncExternalStore(rendererDevice.subscribe, rendererDevice.getSnapshot, rendererDevice.getSnapshot);
	if (status.state === "ready") return null;

	return (
		<div role="status" className="bg-accent border-b flex flex-wrap items-center justify-center gap-2 px-3 py-2 text-xs text-muted-foreground">
			{status.state === "unavailable" ? (
				<>
					<span title={status.detail && localizeErrorDetail(status.detail, t)}>{t("editor.graphicsUnavailable")}</span>
					<Button variant="outline" size="sm" onClick={() => void rendererDevice.retry()}>
						{t("editor.retryGraphics")}
					</Button>
				</>
			) : (
				<span>{t(status.state === "recovering" ? "editor.recoveringGraphics" : "editor.startingGraphics")}</span>
			)}
		</div>
	);
}

function ModelGraphicsStatusBanner() {
	const { t } = useI18n();
	const unavailable = useSyncExternalStore(modelGraphics.subscribe, modelGraphics.getSnapshot, () => false);
	if (!unavailable) return null;
	return (
		<div role="status" className="bg-accent border-b flex flex-wrap items-center justify-center gap-2 px-3 py-2 text-xs text-muted-foreground">
			<span>{t("editor.modelGraphicsUnavailable")}</span>
			<Button variant="outline" size="sm" onClick={retryModelGraphics}>{t("editor.retryModelGraphics")}</Button>
		</div>
	);
}

function EditorLayout() {
	const { t, style } = useI18n();
	usePasteMedia();
	useRefuseStrayFiles();
	const editor = useEditor();
	useStyleLayout(style);
	useStyleShortcuts(style);
	const layout = usePanelStore((state) => state.layout);
	// A new value puts an editor style's whole arrangement in place: the panel groups take it on mount.
	const layoutVersion = usePanelStore((state) => state.layoutVersion);
	const isPreviewRight = layout === "preview-right";
	// Only whether there is one: its sizes change with every pull and are read when the groups mount.
	const isMoved = usePanelStore((state) => state.dock !== null);
	const isScriptApart = usePanelStore(({ dock }) => dock !== null && panelsIn(dock).includes("script"));
	const openScript = useOpenScript();
	const isPhone = useIsMobile();
	const activeGuide = usePreviewStore((state) => state.activeGuide);
	const overlays = usePreviewStore((state) => state.overlays);
	const setOverlayVisibility = usePreviewStore(
		(state) => state.setOverlayVisibility,
	);

	// On editor entry, not when the timeline remounts later.
	useLayoutEffect(() => rememberPlayhead(editor), [editor]);

	const showBookmarkNotes = isPreviewOverlayVisible({
		overlay: bookmarkNotesPreviewOverlay,
		overlays,
	});

	const overlaySource = useMemo(
		() =>
			mergePreviewOverlaySources({
				sources: [
					getGuidePreviewOverlaySource({
						guideId: activeGuide,
					}),
					getBookmarkPreviewOverlaySource({ isVisible: showBookmarkNotes }),
				],
			}),
		[activeGuide, showBookmarkNotes],
	);

	const overlayControls = useMemo(
		() =>
			overlaySource.definitions.map((overlay) =>
				createPreviewOverlayControl({ overlay, overlays }),
			),
		[overlaySource.definitions, overlays],
	);

	// The Script panel docks above or beside the preview while it is open (both stay fully visible), until it is moved.
	const previewPanel = (
		<PreviewWithScript
			scriptShare={isPhone ? PHONE_SCRIPT_SHARE : undefined}
			isMovable={!isPhone}
			preview={
				<PreviewPanel
					fitRenderToViewport={!isPhone && layout !== "classic"}
					overlayControls={overlayControls}
					overlayInstances={overlaySource.instances}
					onOverlayVisibilityChange={setOverlayVisibility}
				/>
			}
		/>
	);

	if (isPhone) return <PhoneLayout preview={previewPanel} />;
	if (isMoved)
		return (
			<DockGroups
				key={layoutVersion}
				panels={{
					assets: <AssetsPanel />,
					preview: previewPanel,
					properties: <PropertiesPanel />,
					timeline: layout === "monitors" ? <TimelineWithTools /> : <Timeline />,
					script: isScriptApart && openScript ? <ScriptPanel projectId={openScript} /> : null,
				}}
			/>
		);
	if (layout === "monitors") return <MonitorsLayout key={layoutVersion} preview={previewPanel} />;
	if (!isPreviewRight) return <EditorWorkArea key={layoutVersion} centerPreview={previewPanel} />;

	const { rightPanels, setRightPanel } = usePanelStore.getState();
	return (
		<ResizablePanelGroup
			key={layoutVersion}
			direction="horizontal"
			className="gap-(--work-gap) px-(--work-pad) pb-(--work-pad)"
			onLayout={([, previewWidth]) =>
				setRightPanel({ panel: "preview", size: previewWidth })
			}
		>
			<ResizablePanel defaultSize={100 - rightPanels.preview} minSize={55}>
				<EditorWorkArea />
			</ResizablePanel>
			<ResizableHandle
				aria-label={t("editor.resizePreview")}
				className="bg-border hover:bg-accent-foreground/40"
			/>
			<ResizablePanel defaultSize={rightPanels.preview} minSize={24} maxSize={45}>
				{previewPanel}
			</ResizablePanel>
		</ResizablePanelGroup>
	);
}

/**
 * A phone's editor: the preview on top and the timeline below, each with the whole width; Aset and
 * Properti open from the bottom as sheets, below the preview. The sheet does not dim or block the
 * preview: it stays live while the sheet is open (play, move a caption, see a change land), and a tap
 * there leaves the sheet open. The sheet covers the buttons that open it, so it has the same switch at
 * its top: the other panel opens without closing the sheet first.
 */
function PhoneLayout({ preview }: { preview: ReactNode }) {
	const { t } = useI18n();
	// In a store: a quick tool on the timeline's strip opens the panel it leads to.
	const sheet = usePhoneSheet((state) => state.sheet);
	const setSheet = usePhoneSheet((state) => state.setSheet);
	// The Script panel shares the preview's part of the screen: open, it gets more of it.
	const script = useScriptPanel((state) => state.open);
	const upright = useEditor((e) => { const size = e.project.getActiveOrNull()?.settings.canvasSize; return !!size && size.height > size.width; });
	// An upright video needs the height; a wide one is held by the screen's width. A sheet over the lower part leaves less room.
	const share = script ? "basis-[66%]" : sheet ? "basis-[36%]" : upright ? "basis-[50%]" : "basis-[43%]";
	// Closed when the layout goes (a wider window, another page), as a state of its own would be.
	useEffect(() => () => usePhoneSheet.getState().setSheet(null), []);
	const sheetSwitch = useRef<HTMLDivElement>(null);
	const sheetContent = useRef<HTMLDivElement>(null);
	// Android's Back closes the sheet (or a menu open above it), as in other apps, instead of leaving the editor.
	const closeSheet = useBackClosesSheet({ open: sheet !== null, close: () => setSheet(null), sheetRef: sheetContent });
	return (
		<div className="flex size-full flex-col gap-1.5 px-2 pb-2">
			<div className={cn("min-h-0 shrink-0", share)} data-phone-preview="">{preview}</div>
			<PhoneAngles>
				<Button variant="outline" size="sm" className="flex-1" onClick={() => setSheet("assets")}>{t("editor.phone.assets")}</Button>
				<Button variant="outline" size="sm" className="flex-1" onClick={() => setSheet("properties")}>{t("editor.phone.properties")}</Button>
			</PhoneAngles>
			<div className="min-h-0 flex-1">
				<Timeline />
			</div>
			<Sheet modal={false} open={sheet !== null} onOpenChange={(open) => { if (!open) closeSheet(); }}>
				<SheetContent
					ref={sheetContent}
					side="bottom"
					className="flex h-[60dvh] flex-col gap-0 p-0 pt-2"
					onInteractOutside={(event) => { if (keepsPhoneSheetOpen(event.target)) event.preventDefault(); }}
					// Focus goes onto the sheet's switch, not into a panel (a text field would open the phone's
					// keyboard): from a keyboard, Tab then goes on inside the sheet instead of closing it.
					onOpenAutoFocus={(event) => {
						event.preventDefault();
						sheetSwitch.current?.querySelector<HTMLElement>("[aria-pressed='true']")?.focus({ preventScroll: true });
					}}
				>
					<SheetTitle className="sr-only">{t(sheet === "properties" ? "editor.phone.properties" : "editor.phone.assets")}</SheetTitle>
					<div ref={sheetSwitch} className="flex shrink-0 gap-2 pb-2 pl-3 pr-12">
						{(["assets", "properties"] as const).map((panel) => (
							<Button key={panel} variant={sheet === panel ? "secondary" : "ghost"} size="sm" className="flex-1" aria-pressed={sheet === panel} onClick={() => setSheet(panel)}>
								{t(panel === "assets" ? "editor.phone.assets" : "editor.phone.properties")}
							</Button>
						))}
					</div>
					<div className="min-h-0 flex-1">{sheet === "properties" ? <PropertiesPanel /> : sheet === "assets" ? <AssetsPanel /> : null}</div>
				</SheetContent>
			</Sheet>
		</div>
	);
}

/**
 * Premiere Pro's Editing workspace: properties (its Effect Controls) beside the preview (its Program
 * Monitor) on top, and assets (its Project panel) beside the timeline below.
 */
function MonitorsLayout({ preview }: { preview: ReactNode }) {
	const { t } = useI18n();
	const { monitorPanels, editingTimeline, setMonitorPanels, setEditingTimeline } = usePanelStore.getState();
	// Editing projects keep their own (taller) timeline here too.
	const editing = useEditor((e) => e.project.getActiveOrNull()?.metadata.mode === "editing");
	const bottomSize = editing ? editingTimeline.monitors ?? editingTimelineSize() : 100 - monitorPanels.top;

	return (
		<ResizablePanelGroup
			direction="vertical"
			className="size-full gap-(--work-gap) px-(--work-pad) pb-(--work-pad)"
			onLayout={([top, bottom]) => {
				if (editing) setEditingTimeline({ layout: "monitors", size: bottom });
				else setMonitorPanels({ top });
			}}
		>
			<ResizablePanel defaultSize={100 - bottomSize} minSize={30} maxSize={75} className="min-h-0">
				<ResizablePanelGroup
					direction="horizontal"
					className="gap-(--work-gap)"
					onLayout={([properties]) => setMonitorPanels({ properties })}
				>
					<ResizablePanel defaultSize={monitorPanels.properties} minSize={20} maxSize={60} className="min-w-0">
						<DockPlace panel="properties"><PropertiesPanel /></DockPlace>
					</ResizablePanel>
					<ResizableHandle withHandle aria-label={t("editor.resizeProperties")} />
					<ResizablePanel defaultSize={100 - monitorPanels.properties} minSize={40} className="min-h-0 min-w-0">
						{preview}
					</ResizablePanel>
				</ResizablePanelGroup>
			</ResizablePanel>

			<ResizableHandle withHandle aria-label={t("editor.resizeTimeline")} />

			<ResizablePanel defaultSize={bottomSize} minSize={25} maxSize={70} className="min-h-0">
				<ResizablePanelGroup
					direction="horizontal"
					className="gap-(--work-gap)"
					onLayout={([assets]) => setMonitorPanels({ assets })}
				>
					<ResizablePanel defaultSize={monitorPanels.assets} minSize={15} maxSize={45} className="min-w-0">
						<DockPlace panel="assets"><AssetsPanel /></DockPlace>
					</ResizablePanel>
					<ResizableHandle withHandle aria-label={t("editor.resizeAssets")} />
					<ResizablePanel defaultSize={100 - monitorPanels.assets} minSize={55} className="min-h-0 min-w-0">
						<DockPlace panel="timeline"><TimelineWithTools /></DockPlace>
					</ResizablePanel>
				</ResizablePanelGroup>
			</ResizablePanel>
		</ResizablePanelGroup>
	);
}

/** Premiere Pro's timeline, with its tools in a strip beside it. */
function TimelineWithTools() {
	return (
		<div className="flex size-full min-h-0 min-w-0 gap-(--work-gap)">
			<TimelineToolStrip />
			<div className="min-w-0 flex-1"><Timeline /></div>
		</div>
	);
}

function EditorWorkArea({ centerPreview }: { centerPreview?: ReactNode }) {
	const { t } = useI18n();
	const { panels, rightPanels, editingTimeline, setPanels, setRightPanel, setEditingTimeline } = usePanelStore.getState();
	const isClassic = centerPreview != null;
	// Editing projects keep their own (taller) timeline: other pipelines' layouts stay as they are.
	const editing = useEditor((e) => e.project.getActiveOrNull()?.metadata.mode === "editing");
	const layoutKey = isClassic ? "classic" : "right";
	const timelineSize = editing
		? editingTimeline[layoutKey] ?? editingTimelineSize()
		: isClassic ? panels.timeline : rightPanels.timeline;

	return (
		<ResizablePanelGroup
			direction="vertical"
			className="size-full gap-(--work-gap)"
			onLayout={([mainContent, timeline]) => {
				if (editing) {
					setEditingTimeline({ layout: layoutKey, size: timeline });
				} else if (isClassic) {
					setPanels({ mainContent, timeline });
				} else {
					setRightPanel({ panel: "timeline", size: timeline });
				}
			}}
		>
			<ResizablePanel
				defaultSize={isClassic && !editing ? panels.mainContent : 100 - timelineSize}
				minSize={30}
				maxSize={isClassic ? 85 : 75}
				className="min-h-0"
			>
				<ResizablePanelGroup
					direction="horizontal"
					className={isClassic ? "gap-(--work-gap) px-(--work-pad)" : "gap-(--work-gap)"}
					onLayout={([tools, second, third]) => {
						if (isClassic) {
							setPanels({ tools, preview: second, properties: third });
						} else {
							setRightPanel({ panel: "tools", size: tools });
						}
					}}
				>
					<ResizablePanel
						defaultSize={isClassic ? panels.tools : rightPanels.tools}
						minSize={isClassic ? 15 : 30}
						maxSize={isClassic ? 40 : 70}
						className="min-w-0"
					>
						<DockPlace panel="assets"><AssetsPanel /></DockPlace>
					</ResizablePanel>

					<ResizableHandle withHandle aria-label={t("editor.resizeAssets")} />

					{isClassic && (
						<>
							<ResizablePanel
								defaultSize={panels.preview}
								minSize={30}
								className="min-h-0 min-w-0 flex-1"
							>
								{centerPreview}
							</ResizablePanel>
							<ResizableHandle withHandle aria-label={t("editor.resizeProperties")} />
						</>
					)}

					<ResizablePanel
						defaultSize={isClassic ? panels.properties : 100 - rightPanels.tools}
						minSize={isClassic ? 15 : 30}
						maxSize={isClassic ? 40 : 70}
						className="min-w-0"
					>
						<DockPlace panel="properties"><PropertiesPanel /></DockPlace>
					</ResizablePanel>
				</ResizablePanelGroup>
			</ResizablePanel>

			<ResizableHandle withHandle aria-label={t("editor.resizeTimeline")} />

			<ResizablePanel
				defaultSize={timelineSize}
				minSize={isClassic ? 15 : 25}
				maxSize={70}
				className={isClassic ? "min-h-0 px-(--work-pad) pb-(--work-pad)" : "min-h-0"}
			>
				<DockPlace panel="timeline"><Timeline /></DockPlace>
			</ResizablePanel>
		</ResizablePanelGroup>
	);
}
