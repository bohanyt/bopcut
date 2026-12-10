"use client";

import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";

/**
 * Over a video clip's sound settings while its own sound is off (Extract audio, or an agent's
 * draft): they change nothing until the sound is back, and one button brings it back, as the
 * timeline's Recover audio does.
 */
export function SourceAudioOffHint({ trackId, elementId }: { trackId: string; elementId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	return (
		<div role="status" className="flex flex-col items-start gap-2 px-4 pt-3 pb-1 text-xs text-amber-600 dark:text-amber-400">
			<p>{t("properties.sourceAudioOff")}</p>
			<Button variant="outline" size="sm" onClick={() => editor.timeline.toggleSourceAudioSeparation({ trackId, elementId })}>
				{t("timeline.recoverAudio")}
			</Button>
		</div>
	);
}
