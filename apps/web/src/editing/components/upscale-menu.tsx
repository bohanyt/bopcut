"use client";

import { FourKIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect } from "react";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef } from "@/timeline/types";
import { loadClipTool, useClipToolRuns, useClipTools } from "../clip-tool";
import { UPSCALE_CHOICES, upscaleClip } from "../upscale-clip";

/** Upscale in the clip menu of a video or a picture, 2 or 4 times: shown only when the server has the command (asked once per page). */
export function UpscaleMenu({ clip, disabled }: { clip: ElementRef; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const available = useClipTools((state) => state.upscale);
	const running = useClipToolRuns((state) => state.running.includes(clip.elementId));
	useEffect(() => {
		void loadClipTool("upscale");
	}, []);
	if (!available) return null;
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={FourKIcon} />} disabled={disabled || running} title={t("upscale.hint")} data-upscale-menu>
				{t("upscale.menu")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				{UPSCALE_CHOICES.map((scale) => (
					<ContextMenuItem key={scale} data-upscale={scale} onSelect={() => void upscaleClip({ editor, clip, scale })}>
						{t("upscale.choice", { scale })}
					</ContextMenuItem>
				))}
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
