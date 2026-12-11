"use client";

import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { VideoElement } from "@/timeline";
import { canExtractSourceAudio, canRecoverSourceAudio } from "@/timeline/audio-separation";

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
		<div role="note" className="flex flex-col items-start gap-2 px-4 pt-3 pb-1 text-xs text-amber-700 dark:text-amber-400">
			<p>{t("properties.sourceAudioOff")}</p>
			<Button variant="outline" size="sm" onClick={recover}>
				{t("timeline.recoverAudio")}
			</Button>
		</div>
	);
}

/**
 * Extract audio for a video clip whose own sound is on, as the clip menu does: its sound moves to an
 * audio clip of its own below it. Here it is reachable without a pointer (the clip menu is not).
 */
export function ExtractAudioButton({ trackId, element }: { trackId: string; element: VideoElement }) {
	const { t } = useI18n();
	const editor = useEditor();
	const assets = useEditor((current) => current.media.getAssets());
	const assetOf = (clip: VideoElement) => assets.find(({ id }) => id === clip.mediaId);
	if (!canExtractSourceAudio(element, assetOf(element))) return null;
	const extract = () => {
		// The command toggles: only while the sound is still on, so a late click never recovers.
		const [shown] = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId: element.id }] });
		if (shown?.element.type === "video" && canExtractSourceAudio(shown.element, assetOf(shown.element))) {
			editor.timeline.toggleSourceAudioSeparation({ trackId, elementId: element.id });
		}
	};
	return (
		<div className="px-4 pt-3 pb-1">
			<Button variant="outline" size="sm" data-extract-audio onClick={extract}>
				{t("timeline.extractAudio")}
			</Button>
		</div>
	);
}
