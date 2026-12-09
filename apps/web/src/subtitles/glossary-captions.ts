// The glossary's fixes applied to text already on the timeline (Captions panel → Glossary).
import type { SceneTracks } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { fixText, type GlossaryFix } from "@/transcription/glossary";

/**
 * Updates for every text clip of the scene whose text a fix changes. Locked tracks and clips are left as
 * they are. Word timings follow the text: the update keeps the words that stay and gives a replaced
 * phrase the time of the words it replaces (text/caption.ts editCaptionText).
 */
export function glossaryCaptionUpdates(tracks: SceneTracks, fixes: readonly GlossaryFix[]): ElementUpdate[] {
	if (!fixes.length) return [];
	const updates: ElementUpdate[] = [];
	for (const track of tracks.overlay) {
		if (track.type !== "text" || track.locked) continue;
		for (const element of track.elements) {
			if (element.locked) continue;
			const content = String(element.params.content ?? "");
			const fixed = fixText(content, fixes);
			if (fixed !== content) updates.push({ trackId: track.id, elementId: element.id, patch: { params: { ...element.params, content: fixed } } });
		}
	}
	return updates;
}
