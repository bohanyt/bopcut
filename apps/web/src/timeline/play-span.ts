import type { PlaybackManager } from "@/core/managers/playback-manager";
import type { MediaTime } from "@/wasm";

type Playback = Pick<PlaybackManager, "getCurrentTime" | "getIsPlaying" | "seek" | "play" | "pause" | "onUpdate" | "onPlaybackInterrupt" | "subscribeState">;

/** The preview playing now: a new one ends it first. */
let stopCurrent: (() => void) | null = null;

/**
 * Plays the timeline from `from` to `to` (ticks) once, then pauses and puts the playhead back where it
 * was, as an editor does after a transition is picked. A pause, seek or play the person starts meanwhile
 * ends the preview where it is. Returns a function that ends it the same way.
 */
export function playSpanOnce(playback: Playback, { from, to }: { from: MediaTime; to: MediaTime }): () => void {
	stopCurrent?.();
	const back = playback.getCurrentTime();
	playback.seek({ time: from });
	playback.play({ restartAtEnd: false });
	if (!playback.getIsPlaying()) {
		playback.seek({ time: back });
		return () => {};
	}
	const offs: Array<() => void> = [];
	const stop = () => {
		for (const off of offs.splice(0)) off();
		if (stopCurrent === stop) stopCurrent = null;
	};
	const finish = () => {
		stop();
		if (playback.getIsPlaying()) playback.pause();
		playback.seek({ time: back });
	};
	offs.push(
		playback.onUpdate((time) => {
			if (time >= to) finish();
		}),
		// The person paused or moved the playhead: theirs from here.
		playback.onPlaybackInterrupt(stop),
		// Playback ended on its own, at the timeline's end.
		playback.subscribeState(() => {
			if (!playback.getIsPlaying()) finish();
		}),
	);
	stopCurrent = stop;
	return stop;
}
