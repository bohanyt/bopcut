"use client";

import { useI18n } from "@/i18n/provider";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import { useElementSelection } from "@/timeline/hooks/element/use-element-selection";
import { usePropertiesStore } from "./stores/properties-store";
import { getPropertiesConfig } from "./registry";
import { cn } from "@/utils/ui";
import { EmptyView, ProjectFrameSummary } from "./empty-view";
import { CaptionProperties } from "@/text/components/caption-properties";
import { MultiVolumeControl } from "./components/multi-volume";
import { NormalizeLoudnessSection } from "@/editing/components/normalize-loudness-section";
import { normalizableClips } from "@/editing/normalize-loudness";
import { MultiTransformControl } from "./components/multi-transform";
import { MultiMotionBlur } from "./components/motion-blur-section";
import { MultiSpeedControl } from "@/speed/components/multi-speed";
import { MultiTemplateSection } from "@/templates/components/template-tab";
import { MultiAnimationSection } from "@/animation/components/multi-animation";
import { MultiRulesSection } from "./rules/multi-rules";
import { isLockedElement } from "@/timeline/lock";
import { is3dScene } from "@/timeline/scene3d";
import { Scene3dSection } from "@/timeline/components/scene3d-tools";
import { TightenPausesSection } from "@/editing/components/tighten-pauses-dialog";
import { propertiesAsList } from "@/editor/editor-style";
import { PropertiesList } from "./components/properties-list";
import type { ReactNode } from "react";
import { QuickToolsBar } from "@/editing/components/quick-tools";

export function PropertiesPanel() {
	const editor = useEditor();
	useEditor((e) => e.scenes.getActiveSceneOrNull());
	useEditor((e) => e.media.getAssets());
	const { t, style } = useI18n();
	const { selectedElements } = useElementSelection();
	const { activeTabPerType, setActiveTab, request } = usePropertiesStore();

	const scene = editor.scenes.getActiveSceneOrNull();
	const in3dScene = is3dScene(scene);

	if (selectedElements.length === 0 && scene && in3dScene) {
		return (
			<div className="panel bg-background flex h-full flex-col overflow-auto rounded-sm border">
				<Scene3dSection sceneId={scene.id} />
				<div className="flex shrink-0 grow flex-col justify-center">
					<EmptyView>
						<ProjectFrameSummary />
					</EmptyView>
				</div>
			</div>
		);
	}

	if (selectedElements.length === 0) {
		return (
			<div className="panel bg-background flex h-full flex-col items-center justify-center overflow-hidden rounded-sm border">
				<EmptyView>
					<ProjectFrameSummary />
				</EmptyView>
			</div>
		);
	}

	if (selectedElements.length > 1) {
		const selected = editor.timeline.getElementsWithTracks({ elements: selectedElements });
		const text = selected.find(({ element }) => element.type === "text");
		// The selected audio takes, as the clip menu's Tighten pauses takes them.
		const takes = selected.filter(({ element }) => element.type === "audio").map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));
		const loud = normalizableClips(editor, selectedElements);
		return (
			<div className="panel bg-background flex h-full flex-col overflow-auto rounded-sm border">
				{text?.element.type === "text" && <CaptionProperties element={text.element} trackId={text.track.id} presetsOnly />}
				<MultiTemplateSection refs={selectedElements} />
				<MultiAnimationSection refs={selectedElements} />
				<MultiRulesSection key={selectedElements.map(({ elementId }) => elementId).join()} refs={selectedElements} />
				<MultiTransformControl refs={selectedElements} />
				<MultiMotionBlur refs={selectedElements} />
				<MultiSpeedControl refs={selectedElements} />
				<MultiVolumeControl refs={selectedElements} />
				{loud.length > 0 && <NormalizeLoudnessSection clips={loud} />}
				{takes.length > 0 && <TightenPausesSection takes={takes} />}
				<p className="text-muted-foreground text-sm">
					{t("properties.selected", { count: selectedElements.length })}
				</p>
			</div>
		);
	}

	const mediaAssets = editor.media.getAssets();

	const elementsWithTracks = editor.timeline.getElementsWithTracks({
		elements: selectedElements,
	});
	const elementWithTrack = elementsWithTracks[0];

	if (!elementWithTrack) return null;

	const { element, track } = elementWithTrack;
	const isTemplate = element.type === "compound" && editor.scenes.getScenes().some(({ id, template }) => id === element.sceneId && template);
	const config = getPropertiesConfig({ element, mediaAssets, in3dScene, isTemplate });
	const visibleTabs = config.tabs;

	const storedTabId = activeTabPerType[element.type];
	const isStoredTabVisible = visibleTabs.some((t) => t.id === storedTabId);
	const activeTabId = isStoredTabVisible ? storedTabId : config.defaultTab;
	const activeTab =
		visibleTabs.find((t) => t.id === activeTabId) ?? visibleTabs[0];

	if (!activeTab) return null;

	// A locked clip's properties show as they are, but not editable until it is unlocked.
	const locked = isLockedElement(track, element);
	const shown = (content: ReactNode) => locked ? (
		<>
			<div role="note" data-locked-properties className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm">
				<span>{t(track.locked ? "properties.trackLocked" : "properties.locked")}</span>
				<Button size="sm" variant="outline" onClick={() => {
					if (track.locked) editor.timeline.toggleTrackLock({ trackId: track.id });
					else editor.timeline.setElementsLocked({ elements: [{ trackId: track.id, elementId: element.id }], locked: false });
				}}>
					{t(track.locked ? "timeline.unlockTrack" : "timeline.unlock")}
				</Button>
			</div>
			<div inert className="opacity-60">{content}</div>
		</>
	) : content;

	// One-click tools that fit the clip, above its properties (#1728); none for a locked clip.
	const quickTools = !locked && <QuickToolsBar clip={{ trackId: track.id, elementId: element.id }} />;

	if (propertiesAsList(style) && visibleTabs.length > 1) {
		return (
			<div className="panel bg-background flex h-full flex-col overflow-hidden rounded-sm border">
				{quickTools}
				<div className="flex min-h-0 flex-1">
				<PropertiesList
					parts={visibleTabs}
					elementId={element.id}
					trackId={track.id}
					opening={activeTab.id}
					remembered={storedTabId}
					request={request?.elementType === element.type ? request : null}
					onInView={(tabId) => setActiveTab({ elementType: element.type, tabId })}
					wrap={shown}
				/>
				</div>
			</div>
		);
	}

	return (
		<div className="panel bg-background flex h-full flex-col overflow-hidden rounded-sm border">
			{quickTools}
			<div className="flex min-h-0 flex-1">
			{/* One tab needs no strip: its sections carry their own titles. */}
			{visibleTabs.length > 1 && (<TooltipProvider delayDuration={0}>
				<div data-properties-tabs className="flex shrink-0 flex-col gap-0.5 border-r p-1 scrollbar-hidden overflow-y-auto">
					{visibleTabs.map((tab) => (
						<Tooltip key={tab.id}>
							<TooltipTrigger asChild>
								<Button
									variant={tab.id === activeTab.id ? "secondary" : "ghost"}
									size="icon"
									onClick={() =>
										setActiveTab({
											elementType: element.type,
											tabId: tab.id,
										})
									}
									aria-label={t(tab.labelKey)}
									className={cn(
										"shrink-0",
										"h-8 w-8",
										tab.id !== activeTab.id && "text-muted-foreground",
									)}
								>
									{tab.icon}
								</Button>
							</TooltipTrigger>
							<TooltipContent side="right">{t(tab.labelKey)}</TooltipContent>
						</Tooltip>
					))}
				</div>
			</TooltipProvider>)}
			<ScrollArea className="flex-1 scrollbar-hidden">
				{shown(activeTab.content({ trackId: track.id }))}
			</ScrollArea>
			</div>
		</div>
	);
}
