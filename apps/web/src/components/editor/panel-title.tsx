"use client";

import { useI18n } from "@/i18n/provider";
import { type EditorPanel, hasPanelTitle, isAdobeStyle } from "@/editor/editor-style";
import { useEditor } from "@/editor/use-editor";
import { CurrentTimecode, TotalTime } from "@/components/current-timecode";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * A panel's name above it, where the editor style's app writes one: "Program: Main", "Composition Main" or
 * "Player" over the preview (DaVinci Resolve: the video's length, the timeline's name and the time), "Effect Controls" and the clip over the properties. A phone has no room for it.
 */
export function PanelTitle({ panel, detail }: { panel: EditorPanel; detail?: string }) {
	const { t, style } = useI18n();
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull()?.name ?? "");
	const isPhone = useIsMobile();
	if (isPhone || !hasPanelTitle(style, panel)) return null;
	const viewer = style === "resolve" && panel === "preview";
	const name = panel === "properties" ? t("panelTitle.properties")
		: panel === "timeline" || viewer ? scene
		: isAdobeStyle(style) ? `${t("panelTitle.preview")}${style === "premiere" ? ":" : ""} ${scene}` : t("panelTitle.preview");
	return (
		<div data-panel-title={panel} className="flex h-7 w-full shrink-0 items-stretch gap-2 border-b px-3 text-xs">
			{viewer && <span className="flex flex-1 items-center"><TotalTime /></span>}
			<span data-panel-title-name="" className="flex min-w-0 items-center"><span className="truncate">{name}</span></span>
			{viewer && <span className="flex flex-1 items-center justify-end"><CurrentTimecode /></span>}
			{detail && <span className="text-muted-foreground flex min-w-0 items-center"><span className="truncate">{detail}</span></span>}
		</div>
	);
}
