// Play changes: the places a draft changed, one after another, each from about a second before it. It
// follows the playback's own events: it jumps to the next place when the playhead passes the end of one,
// and stops as soon as the person pauses or moves the playhead.
import type { EditorCore } from "@/core";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import type { Place } from "./applied-draft";

/** Seconds played before a change, so it is seen arriving. */
export const LEAD_IN = 1;
/** Seconds of a long change that are played: enough to see it, not the whole clip. */
export const MAX_SHOWN = 5;
/** Seconds played after a short change. */
const TAIL = 0.5;

/** The stretches Play changes plays, in order: each change with its lead-in, close ones joined. */
export function playStretches(places: Iterable<Place>, timelineEnd: number): Place[] {
	const stretches = [...places]
		.map(({ start, end }) => ({ start: Math.max(0, start - LEAD_IN), end: Math.min(timelineEnd, Math.min(end, start + MAX_SHOWN) + TAIL) }))
		.filter(({ start, end }) => end > start)
		.sort((a, b) => a.start - b.start);
	const joined: Place[] = [];
	for (const stretch of stretches) {
		const last = joined.at(-1);
		if (last && stretch.start <= last.end) last.end = Math.max(last.end, stretch.end);
		else joined.push({ ...stretch });
	}
	return joined;
}

/** Plays the stretches; the returned function stops it (the playback is left where it is). */
export function playChanges(editor: EditorCore, stretches: readonly Place[], onEnd?: () => void): () => void {
	if (!stretches.length) return () => {};
	let index = 0;
	let jumping = false;
	let done = false;
	const stop = () => {
		if (done) return;
		done = true;
		offUpdate();
		offSeek();
		offState();
		onEnd?.();
	};
	const jump = (seconds: number) => {
		jumping = true;
		try {
			editor.playback.seek({ time: mediaTimeFromSeconds({ seconds }) });
		} finally {
			jumping = false;
		}
	};
	const offUpdate = editor.playback.onUpdate((time) => {
		if (mediaTimeToSeconds({ time }) < stretches[index].end) return;
		index++;
		if (index < stretches.length) {
			jump(stretches[index].start);
			return;
		}
		stop();
		editor.playback.pause();
	});
	// Moving the playhead by hand, or pausing, ends it.
	const offSeek = editor.playback.onSeek(() => { if (!jumping) stop(); });
	const offState = editor.playback.subscribeState(() => { if (!editor.playback.getIsPlaying()) stop(); });
	jump(stretches[0].start);
	// Already playing, it carries on from the first place.
	if (!editor.playback.getIsPlaying()) editor.playback.play({ restartAtEnd: false });
	// Nothing to play (an empty timeline): nothing is left listening.
	if (!editor.playback.getIsPlaying()) stop();
	return stop;
}
