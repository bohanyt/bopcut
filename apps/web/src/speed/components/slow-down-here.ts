// "Slow down here": a slow part around the playhead, on the selected clip or else the clip under it.
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { slowDownAt } from "@/retime/ramp";
import { getElementsAtTime, isRetimableElement } from "@/timeline/element-utils";
import { isLockedElement } from "@/timeline/lock";
import { isTransitionPart } from "@/timeline/transition-link";
import { speedClips, speedSkippedNotes } from "./multi-speed";
import { playheadSource } from "./speed-ramp-view";

/**
 * Slows the selected video and audio clips around the playhead, as one Undo step. With nothing selected it
 * takes the clip under the playhead: the topmost video, or else the first audio clip. Says why when there is
 * no such clip, no room for the longer clip, or it is locked.
 */
export function slowDownHere(editor: EditorCore): void {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return;
	const t = getBrowserTranslator();
	const time = editor.playback.getCurrentTime();
	const selected = editor.selection.getSelectedElements();
	const under = editor.timeline.getElementsWithTracks({ elements: selected.length ? selected : getElementsAtTime({ tracks, time }) })
		.filter(({ element }) => isRetimableElement(element) && !isTransitionPart(element) && time >= element.startTime && time < element.startTime + element.duration);
	const targets = selected.length ? under : [under.find(({ element }) => element.type === "video") ?? under[0]].filter(Boolean);
	if (!targets.length) {
		toast.info(t("timeline.slowDownNoClip"), { id: "slow-down-here" });
		return;
	}
	const clips = speedClips(targets);
	const updates = clips.flatMap(({ trackId, element }) => {
		const source = isRetimableElement(element) ? playheadSource(element, time) : null;
		return isRetimableElement(element) && source !== null ? [{ trackId, elementId: element.id, retime: slowDownAt({ clip: element, time: source }) }] : [];
	});
	const counts = editor.command.named("timeline.slowDownHere", () => editor.timeline.updateElementsRetime({ updates }));
	// Locked clips were left out above; they are told about too.
	counts.locked += targets.filter(({ track, element }) => isLockedElement(track, element)).length;
	if (targets.length > 1) {
		for (const note of speedSkippedNotes({ counts, t })) toast.warning(note);
	} else if (counts.overlap) toast.warning(t("properties.speedOverlap"));
	else if (counts.locked) toast.warning(t("properties.speedLocked"));
}
