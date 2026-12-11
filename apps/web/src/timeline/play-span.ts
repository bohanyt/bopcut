import type { PlaybackManager } from "@/core/managers/playback-manager";
import type { SceneTracks } from "@/timeline";
import { transitionPartsOf } from "@/timeline/transition-link";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

type Playback = Pick<
	PlaybackManager,
	| "getCurrentTime" | "getIsPlaying" | "getPlaybackTime" | "getRate" | "setRate" | "seek" | "play" | "pause"
	| "revealPlayhead" | "onUpdate" | "onPlaybackInterrupt" | "subscribeState"
>;

/** The preview each playback is playing, and where its playhead was before the first of them. */
const running = new WeakMap<Playback, { stop: () => void; back: MediaTime }>();

/** Whether a preview of `playSpanOnce` is playing (a new pick may replace it). */
export function isPreviewPlaying(playback: Playback): boolean {
	return running.has(playback);
}

/**
 * Plays the timeline from `from` to `to` (ticks) once, then pauses and puts the playhead back where it
 * was, as an editor does after a transition is picked. A pause, seek or backwards shuttle by the person
 * ends the preview where it is; the timeline's end ends it and goes back too. A new preview replaces
 * one that is playing and goes back where the first one found the playhead.
 */
export function playSpanOnce(playback: Playback, { from, to }: { from: MediaTime; to: MediaTime }): void {
	const earlier = running.get(playback);
	earlier?.stop();
	const back = earlier?.back ?? playback.getCurrentTime();
	// A backwards shuttle left from before (J at the start) would play the preview backwards.
	if (playback.getRate() !== 1) playback.setRate(1);
	playback.seek({ time: from });
	playback.revealPlayhead();
	playback.play({ restartAtEnd: false });
	if (!playback.getIsPlaying()) {
		playback.seek({ time: back });
		return;
	}
	let timer: ReturnType<typeof setTimeout> | null = null;
	const offs: Array<() => void> = [];
	const stop = () => {
		for (const off of offs.splice(0)) off();
		if (timer !== null) clearTimeout(timer);
		timer = null;
		if (running.get(playback)?.stop === stop) running.delete(playback);
	};
	const finish = () => {
		stop();
		if (playback.getIsPlaying()) playback.pause();
		playback.seek({ time: back });
	};
	// The playhead moves on screen frames, which a hidden tab does not get while its sound plays on:
	// a timer for when the preview should be over ends it there too.
	const arm = () => {
		const seconds = (to / TICKS_PER_SECOND - playback.getPlaybackTime()) / Math.max(playback.getRate(), 0.25);
		timer = setTimeout(() => {
			timer = null;
			if (playback.getPlaybackTime() * TICKS_PER_SECOND >= to) finish();
			else arm();
		}, Math.max(50, seconds * 1000 + 100));
	};
	offs.push(
		playback.onUpdate((time) => {
			if (time >= to) finish();
		}),
		// The person paused or moved the playhead: theirs from here.
		playback.onPlaybackInterrupt(stop),
		playback.subscribeState(() => {
			if (!playback.getIsPlaying()) {
				// Ended on its own at the timeline's end: the playhead is put there right after this, so the
				// way back comes after that.
				stop();
				queueMicrotask(() => playback.seek({ time: back }));
			} else if (playback.getRate() <= 0) {
				// The person shuttles backwards: theirs from here.
				stop();
			}
		}),
	);
	running.set(playback, { stop, back });
	arm();
}

/** Half a second before and after a transition, so its cut is seen coming and going. */
const PREVIEW_MARGIN = TICKS_PER_SECOND / 2;

/** What playing a clip's transition covers: its parts, with a margin on each side. */
export function transitionPreviewSpan({ tracks, elementId }: { tracks: SceneTracks; elementId: string }): { from: MediaTime; to: MediaTime } | null {
	const parts = transitionPartsOf({ tracks, elementId });
	if (parts.length === 0) return null;
	const start = Math.min(...parts.map(({ element }) => element.startTime));
	const end = Math.max(...parts.map(({ element }) => element.startTime + element.duration));
	return { from: Math.max(0, start - PREVIEW_MARGIN) as MediaTime, to: (end + PREVIEW_MARGIN) as MediaTime };
}
