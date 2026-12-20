"use client";

import { FourKIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ContextMenuChoices, ContextMenuItem } from "@/components/ui/context-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef } from "@/timeline/types";
import { useClipToolRuns } from "../clip-tool";
import { UPSCALE_CHOICES, upscaleClip } from "../upscale-clip";

/** Upscale in the clip menu of a video or a picture, 2 or 4 times: placed only when the server has the command. */
export function UpscaleMenu({ clip, disabled }: { clip: ElementRef; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useClipToolRuns((state) => state.running.includes(clip.elementId));
	return (
		<ContextMenuChoices label={t("upscale.menu")} icon={<HugeiconsIcon icon={FourKIcon} />} title={t("upscale.hint")} data-upscale-menu>
			{UPSCALE_CHOICES.map((scale) => (
				<ContextMenuItem key={scale} inset disabled={disabled || running} data-upscale={scale} onSelect={() => void upscaleClip({ editor, clip, scale })}>
					{t("upscale.choice", { scale })}
				</ContextMenuItem>
			))}
		</ContextMenuChoices>
	);
}
