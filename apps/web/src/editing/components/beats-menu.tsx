"use client";

import { MusicNote03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ContextMenuChoices, ContextMenuItem } from "@/components/ui/context-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { shownBeats } from "@/media/beats";
import type { MediaAsset } from "@/media/types";
import { BEAT_STEPS } from "@/timeline/clip-beats";
import type { ElementRef } from "@/timeline/types";
import { cutClipsOnBeats, showBeats, useFindingBeats } from "../clip-beats";

const STEP_LABELS = { 1: "beats.every1", 2: "beats.every2", 4: "beats.every4", 8: "beats.every8" } as const;

/** Show beats, or Hide beats, on the clips that play this file. */
export function ShowBeatsMenuItem({ media }: { media: MediaAsset }) {
	const editor = useEditor();
	const { t } = useI18n();
	const finding = useFindingBeats((state) => state.media.includes(media.id));
	const shown = shownBeats(media) !== null;
	return (
		<ContextMenuItem data-clip-menu="show-beats" icon={<HugeiconsIcon icon={MusicNote03Icon} />} disabled={finding}
			onSelect={() => void showBeats({ editor, mediaId: media.id, show: !shown })}>
			{t(shown ? "beats.hide" : "beats.show")}
		</ContextMenuItem>
	);
}

/** Cut on the beats for the selected clips: how long each one runs. */
export function CutOnBeatsMenu({ clips, disabled }: { clips: readonly ElementRef[]; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	return (
		<ContextMenuChoices label={t("beats.cut")} icon={<HugeiconsIcon icon={MusicNote03Icon} />} title={t("beats.cutHint")} data-cut-on-beats>
			{BEAT_STEPS.map((every) => (
				<ContextMenuItem key={every} inset disabled={disabled} data-beats={every} onSelect={() => cutClipsOnBeats({ editor, clips, every })}>
					{t(STEP_LABELS[every])}
				</ContextMenuItem>
			))}
		</ContextMenuChoices>
	);
}
