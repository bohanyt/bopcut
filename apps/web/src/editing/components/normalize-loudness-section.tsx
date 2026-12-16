"use client";

import { VolumeHighIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { Section, SectionContent } from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { NormalizeTarget } from "@/media/clip-loudness";
import type { ElementRef } from "@/timeline/types";
import { menuClips, normalizeLoudness, useNormalizing } from "../normalize-loudness";

const TARGETS: { target: NormalizeTarget; labelKey: "loudness.voice" | "loudness.music" }[] = [
	{ target: "voice", labelKey: "loudness.voice" },
	{ target: "music", labelKey: "loudness.music" },
];

/** Normalize loudness for a clip, from its Audio properties tab, or for the clips selected. */
export function NormalizeLoudnessSection({ clips }: { clips: ElementRef[] }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useNormalizing((state) => state.running);
	return (
		<Section sectionKey="normalize-loudness" className="border-t">
			<SectionContent className="flex flex-col gap-2 pt-4">
				<span className="text-muted-foreground text-xs" title={t("loudness.hint")}>{t("loudness.menu")}</span>
				<div className="grid grid-cols-2 gap-2">
					{TARGETS.map(({ target, labelKey }) => (
						<Button
							key={target}
							variant="outline"
							size="sm"
							disabled={running}
							data-normalize={target}
							title={t("loudness.hint")}
							onClick={() => void normalizeLoudness({ editor, clips, target })}
						>
							{t(labelKey)}
						</Button>
					))}
				</div>
			</SectionContent>
		</Section>
	);
}

/** Normalize loudness in the clip menu: for the selected clips when this clip is among them, else for this one. */
export function NormalizeLoudnessMenu({ clip, selected, disabled }: { clip: ElementRef; selected: readonly ElementRef[]; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useNormalizing((state) => state.running);
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={VolumeHighIcon} />} disabled={disabled || running} data-normalize-menu>
				{t("loudness.menu")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				{TARGETS.map(({ target, labelKey }) => (
					<ContextMenuItem
						key={target}
						data-normalize={target}
						onSelect={() => void normalizeLoudness({ editor, clips: menuClips(editor, clip, selected), target })}
					>
						{t(labelKey)}
					</ContextMenuItem>
				))}
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
