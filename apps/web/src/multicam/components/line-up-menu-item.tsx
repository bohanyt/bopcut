"use client";

import { AudioWave01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef } from "@/timeline/types";
import { lineUpSelected, useLiningUp } from "../line-up-selected";

/** Line up by sound in the menu of selected recordings. */
export function LineUpMenuItem({ clips, disabled }: { clips: readonly ElementRef[]; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useLiningUp((state) => state.running);
	return (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={AudioWave01Icon} />}
			disabled={disabled || running}
			title={t("lineUp.hint")}
			data-line-up=""
			onSelect={() => void lineUpSelected({ editor, clips })}
		>
			{t("lineUp.menu")}
		</ContextMenuItem>
	);
}
