"use client";

import { useI18n } from "@/i18n/provider";
import { type EditorPanel, hasPanelTitle, isAdobeStyle } from "@/editor/editor-style";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * A panel's name above it, where the editor style's app writes one: "Program: Main", "Composition Main" or
 * "Player" over the preview, "Effect Controls" and the clip over the properties. A phone has no room for it.
 */
export function PanelTitle({ panel, detail }: { panel: EditorPanel; detail?: string }) {
	const { t, style } = useI18n();
	const scene = useEditor((e) => e.scenes.getActiveSceneOrNull()?.name ?? "");
	const isPhone = useIsMobile();
	if (isPhone || !hasPanelTitle(style, panel)) return null;
	const name = panel === "properties" ? t("panelTitle.properties")
		: panel === "timeline" ? scene
		: isAdobeStyle(style) ? `${t("panelTitle.preview")}${style === "premiere" ? ":" : ""} ${scene}` : t("panelTitle.preview");
	return (
		<div data-panel-title={panel} className="flex h-7 w-full shrink-0 items-stretch gap-2 border-b px-3 text-xs">
			<span data-panel-title-name="" className="flex min-w-0 items-center"><span className="truncate">{name}</span></span>
			{detail && <span className="text-muted-foreground flex min-w-0 items-center"><span className="truncate">{detail}</span></span>}
		</div>
	);
}
