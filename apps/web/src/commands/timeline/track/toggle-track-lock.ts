import { Command, type CommandResult } from "@/commands/base-command";
import type { SceneTracks } from "@/timeline";
import { EditorCore } from "@/core";
import { findTrackInSceneTracks, updateTrackInSceneTracks } from "@/timeline";

/** Locks a track, or unlocks it: its clips are not moved, trimmed, split, deleted or changed by drafts. */
export class ToggleTrackLockCommand extends Command {
	private savedState: SceneTracks | null = null;

	constructor(private trackId: string) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;
		if (!findTrackInSceneTracks({ tracks: this.savedState, trackId: this.trackId })) return { changed: false };
		editor.timeline.updateTracks(updateTrackInSceneTracks({
			tracks: this.savedState,
			trackId: this.trackId,
			update: (track) => ({ ...track, locked: track.locked ? undefined : true }),
		}));
	}

	undo(): void {
		if (this.savedState) EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
