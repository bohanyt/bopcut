import { Command, type CommandResult } from "@/commands/base-command";
import type { SceneTracks } from "@/timeline";
import { EditorCore } from "@/core";
import { findTrackInSceneTracks, updateTrackInSceneTracks } from "@/timeline";

/** The longest track name kept: the track header shows a short one anyway. */
export const MAX_TRACK_NAME = 60;

/** Renames a track (one Undo step). An empty or unchanged name changes nothing. */
export class RenameTrackCommand extends Command {
	private savedState: SceneTracks | null = null;

	constructor(private trackId: string, private name: string) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;
		const track = findTrackInSceneTracks({ tracks: this.savedState, trackId: this.trackId });
		const name = this.name.trim().slice(0, MAX_TRACK_NAME);
		if (!track || !name || name === track.name) return { changed: false };
		editor.timeline.updateTracks(updateTrackInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			update: (current) => ({ ...current, name }),
		}));
	}

	undo(): void {
		if (this.savedState) EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
