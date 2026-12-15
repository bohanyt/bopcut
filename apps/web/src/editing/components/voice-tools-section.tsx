"use client";

import { Mic01Icon, VolumeLowIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { Section, SectionContent } from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import { canCleanVoice, cleanVoice } from "../clean-voice";
import { canDuckMusic, lowerMusicUnderSpeech } from "../duck-music";
import { useNormalizing } from "../normalize-loudness";

/** Clean voice and Lower music under speech for a clip, from its Audio properties tab: the ones it can take. */
export function VoiceToolsSection({ clip, element }: { clip: ElementRef; element: TimelineElement }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useNormalizing((state) => state.running);
	// A video whose file has no sound has no voice to clean.
	const silentFile = useEditor((e) => element.type === "video" && e.media.getAssets().find(({ id }) => id === element.mediaId)?.hasAudio === false);
	const clean = canCleanVoice(element) && !silentFile;
	const duck = canDuckMusic(element);
	if (!clean && !duck) return null;
	const disabled = running || !!element.locked;
	return (
		<Section sectionKey="voice-tools" className="border-t">
			<SectionContent className="flex flex-col gap-2 pt-4">
				{clean && (
					<Button variant="outline" size="sm" disabled={disabled} title={t("cleanVoice.hint")} data-clean-voice="" onClick={() => void cleanVoice({ editor, clip })}>
						<HugeiconsIcon icon={Mic01Icon} />
						{t("cleanVoice.button")}
					</Button>
				)}
				{duck && (
					<Button variant="outline" size="sm" disabled={disabled} title={t("duck.hint")} data-duck-music="" onClick={() => void lowerMusicUnderSpeech({ editor, clip })}>
						<HugeiconsIcon icon={VolumeLowIcon} />
						{t("duck.button")}
					</Button>
				)}
			</SectionContent>
		</Section>
	);
}

/** Clean voice in the clip menu. */
export function CleanVoiceMenuItem({ clip, disabled }: { clip: ElementRef; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useNormalizing((state) => state.running);
	return (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={Mic01Icon} />}
			disabled={disabled || running}
			title={t("cleanVoice.hint")}
			data-clean-voice-menu=""
			onSelect={() => void cleanVoice({ editor, clip })}
		>
			{t("cleanVoice.button")}
		</ContextMenuItem>
	);
}

/** Lower music under speech in the clip menu. */
export function DuckMusicMenuItem({ clip, disabled }: { clip: ElementRef; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useNormalizing((state) => state.running);
	return (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={VolumeLowIcon} />}
			disabled={disabled || running}
			title={t("duck.hint")}
			data-duck-music-menu=""
			onSelect={() => void lowerMusicUnderSpeech({ editor, clip })}
		>
			{t("duck.button")}
		</ContextMenuItem>
	);
}
