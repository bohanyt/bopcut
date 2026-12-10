"use client";

import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { canRecoverSourceAudio } from "@/timeline/audio-separation";

/**
 * Over a video clip's sound settings while its own sound is off (Extract audio, or an agent's
 * draft): they change nothing until the sound is back, and one button brings it back, as the
 * timeline's Recover audio does (which also removes the separated audio clip still in place).
 */
export function SourceAudioOffHint({ trackId, elementId }: { trackId: string; elementId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const recover = () => {
		// The command toggles: only when the sound is still off, so a late click never extracts.
		const [shown] = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] });
		if (shown && canRecoverSourceAudio(shown.element)) editor.timeline.toggleSourceAudioSeparation({ trackId, elementId });
	};
	return (
		<div role="note" className="flex flex-col items-start gap-2 px-4 pt-3 pb-1 text-xs text-amber-600 dark:text-amber-400">
			<p>{t("properties.sourceAudioOff")}</p>
			<Button variant="outline" size="sm" onClick={recover}>
				{t("timeline.recoverAudio")}
			</Button>
		</div>
	);
}
