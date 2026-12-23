"use client";

import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cursor01Icon, ScissorIcon } from "@hugeicons/core-free-icons";
import { invokeAction, type TActionWithOptionalArgs } from "@/actions";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { useI18n } from "@/i18n/provider";
import { useFineTrimStore } from "@/timeline/fine-trim-store";
import { FINE_TRIM_TOOLS, FineTrimIcon } from "./fine-trim-tools";

/** Premiere Pro's Tools panel: the pointers one above the other beside the timeline, then the cut at the playhead. */
export function TimelineToolStrip() {
	const { t } = useI18n();
	const tool = useFineTrimStore((state) => state.tool);
	const button = (key: string, label: string, action: TActionWithOptionalArgs, icon: ReactNode, on?: boolean) => (
		<IconTooltip key={key} label={label} action={action}>
			<Button
				variant={on ? "default" : "text"}
				size="icon"
				className="size-7 pointer-coarse:size-9"
				aria-label={label}
				aria-pressed={on}
				data-tool={key}
				// A tool that is on stays on (its key would turn it off).
				onClick={() => { if (!on) invokeAction(action); }}
			>
				{icon}
			</Button>
		</IconTooltip>
	);
	return (
		// A group, not a toolbar: the arrow keys keep moving the playhead and the cut.
		<div role="group" aria-label={t("fineTrim.menu")} data-tool-strip="" className="panel bg-background scrollbar-hidden flex w-9 shrink-0 flex-col items-center gap-1 overflow-y-auto rounded-sm border py-1.5 pointer-coarse:w-11">
			{FINE_TRIM_TOOLS.map((entry) => button(entry.tool ?? "pointer", t(entry.nameKey), entry.action, entry.tool ? <FineTrimIcon kind={entry.tool} /> : <HugeiconsIcon icon={Cursor01Icon} />, tool === entry.tool))}
			{button("split", t("timeline.splitElement"), "split", <HugeiconsIcon icon={ScissorIcon} />)}
		</div>
	);
}
