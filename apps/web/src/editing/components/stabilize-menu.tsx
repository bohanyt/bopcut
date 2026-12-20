"use client";

import { CameraTripodIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ContextMenuCheckboxItem, ContextMenuChoices, ContextMenuItem } from "@/components/ui/context-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef } from "@/timeline/types";
import { useClipToolRuns } from "../clip-tool";
import { STABILIZE_CHOICES, stabilizeClip, useStabilizeCrop } from "../stabilize-clip";

/** Stabilize in the clip menu of a video: a strength, and whether to zoom in to hide the moving edges. FFmpeg's, so always there. */
export function StabilizeMenu({ clip, disabled }: { clip: ElementRef; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useClipToolRuns((state) => state.running.includes(clip.elementId));
	const { crop, setCrop } = useStabilizeCrop();
	return (
		<ContextMenuChoices label={t("stabilize.menu")} icon={<HugeiconsIcon icon={CameraTripodIcon} />} title={t("stabilize.hint")} data-stabilize-menu>
			{STABILIZE_CHOICES.map((strength) => (
				<ContextMenuItem key={strength} inset disabled={disabled || running} data-stabilize={strength}
					onSelect={() => void stabilizeClip({ editor, clip, strength, crop })}>
					{t(`stabilize.${strength}`)}
				</ContextMenuItem>
			))}
			{/* A choice, not a run: the menu stays open so a strength can be picked after it. */}
			<ContextMenuCheckboxItem checked={crop} data-stabilize-crop onCheckedChange={(checked) => setCrop(checked === true)} onSelect={(event) => event.preventDefault()}>
				{t("stabilize.crop")}
			</ContextMenuCheckboxItem>
		</ContextMenuChoices>
	);
}
