"use client";

import { CleanIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { Section, SectionContent } from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef } from "@/timeline/types";
import { useClipToolRuns } from "../clip-tool";
import { DENOISE_STRENGTH_CHOICES, denoiseClip, loadDenoiseAi, useDenoiseAi } from "../denoise-clip";

/** Whether a clip tool is running on the clip: its buttons wait. */
const useRunning = (elementId: string) => useClipToolRuns((state) => state.running.includes(elementId));

/** Whether the server has a voice model for "AI (voice)" (asked once per page). */
function useAiChoice() {
	const available = useDenoiseAi((state) => state.available);
	useEffect(() => {
		void loadDenoiseAi();
	}, []);
	return available === true;
}

/** Reduce noise for a clip, from its Audio properties tab: one button per strength, and AI (voice) when the server has a voice model. */
export function DenoiseSection({ clip, disabled }: { clip: ElementRef; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useRunning(clip.elementId);
	const ai = useAiChoice();
	return (
		<Section sectionKey="denoise" className="border-t">
			<SectionContent className="flex flex-col gap-2 pt-4">
				<span className="text-muted-foreground text-xs" title={t("denoise.hint")}>{t("denoise.menu")}</span>
				<div className="grid grid-cols-3 gap-2">
					{DENOISE_STRENGTH_CHOICES.map((strength) => (
						<Button
							key={strength}
							variant="outline"
							size="sm"
							disabled={disabled || running}
							data-denoise={strength}
							title={t("denoise.hint")}
							onClick={() => void denoiseClip({ editor, clip, strength })}
						>
							{t(`denoise.${strength}`)}
						</Button>
					))}
					{ai && (
						<Button
							variant="outline"
							size="sm"
							className="col-span-3"
							disabled={disabled || running}
							data-denoise="ai"
							title={t("denoise.aiHint")}
							onClick={() => void denoiseClip({ editor, clip, strength: "ai" })}
						>
							{t("denoise.ai")}
						</Button>
					)}
				</div>
			</SectionContent>
		</Section>
	);
}

/** Reduce noise in the clip menu, with its strengths, and AI (voice) when the server has a voice model. */
export function DenoiseMenu({ clip, disabled }: { clip: ElementRef; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useRunning(clip.elementId);
	const ai = useAiChoice();
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={CleanIcon} />} disabled={disabled || running} data-denoise-menu>
				{t("denoise.menu")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				{DENOISE_STRENGTH_CHOICES.map((strength) => (
					<ContextMenuItem key={strength} data-denoise={strength} onSelect={() => void denoiseClip({ editor, clip, strength })}>
						{t(`denoise.${strength}`)}
					</ContextMenuItem>
				))}
				{ai && (
					<ContextMenuItem data-denoise="ai" title={t("denoise.aiHint")} onSelect={() => void denoiseClip({ editor, clip, strength: "ai" })}>
						{t("denoise.ai")}
					</ContextMenuItem>
				)}
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
