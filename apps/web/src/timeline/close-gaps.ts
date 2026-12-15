// Close gap and Close all gaps in the editor: one step in Undo, and a word when something did not move
// with the clips (#1722). The gaps themselves are found and closed in track-gaps.ts.
import { toast } from "sonner";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { TimelineTrack } from "@/timeline";
import { closeTrackGaps, gapAt, trackGaps, type TrackGap } from "./track-gaps";

/** Closes gaps on one track of the open scene. False when nothing moved (a locked clip holds them open). */
export function closeGaps(editor: EditorCore, gaps: TrackGap[]): boolean {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene || gaps.length === 0) return false;
	const t = getBrowserTranslator();
	const before = scene.tracks;
	const result = closeTrackGaps({ tracks: before, gaps });
	if (result.moved === 0) {
		toast.info(t("timeline.gapLocked"), { id: "close-gap" });
		return false;
	}
	editor.command.named(gaps.length > 1 ? "history.closeGaps" : "history.closeGap", () => editor.command.execute({
		command: new TracksSnapshotCommand({ before, after: result.tracks, ripples: false }),
	}));
	if (result.stayed > 0) toast.info(t("timeline.gapClosedStayed", { count: result.stayed }), { id: "close-gap" });
	return true;
}

const findTrack = (editor: EditorCore, trackId: string): TimelineTrack | undefined => {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	return tracks ? [...tracks.overlay, tracks.main, ...tracks.audio].find(({ id }) => id === trackId) : undefined;
};

/** Close gap: the gap at `time` (ticks) on the track. */
export function closeGapAt(editor: EditorCore, { trackId, time }: { trackId: string; time: number }): boolean {
	const track = findTrack(editor, trackId);
	const gap = track ? gapAt(track, time) : null;
	return gap ? closeGaps(editor, [gap]) : false;
}

/** Close all gaps on the track. */
export function closeAllGaps(editor: EditorCore, { trackId }: { trackId: string }): boolean {
	const track = findTrack(editor, trackId);
	return track ? closeGaps(editor, trackGaps(track)) : false;
}

/** The gap a trim of the first clip on Main left after it (see showMainStartHint). */
export function closeMainStartGap(editor: EditorCore): boolean {
	const main = editor.scenes.getActiveSceneOrNull()?.tracks.main;
	const first = main ? [...main.elements].sort((a, b) => a.startTime - b.startTime)[0] : undefined;
	const gap = main && first ? trackGaps(main)[0] : undefined;
	return gap && gap.from === first!.startTime + first!.duration ? closeGaps(editor, [gap]) : false;
}

/**
 * The Close gap shortcut: the gap at the playhead on the track of a selected clip, or else on Main. Says so
 * when there is none.
 */
export function closeGapAtPlayhead(editor: EditorCore): boolean {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return false;
	const time = editor.playback.getCurrentTime();
	const selected = editor.selection.getSelectedElements().map(({ trackId }) => trackId);
	for (const trackId of [...new Set([...selected, tracks.main.id])]) {
		const track = findTrack(editor, trackId);
		if (!track || track.locked) continue;
		const gap = gapAt(track, time);
		if (gap) return closeGaps(editor, [gap]);
	}
	toast.info(getBrowserTranslator()("timeline.noGapAtPlayhead"), { id: "close-gap" });
	return false;
}
