import { expect, test } from "bun:test";
import { holdPlayback } from "./preview-scrubber";

const player = (playing: boolean) => {
	const calls: string[] = [];
	return {
		calls,
		getIsPlaying: () => playing,
		pause: () => { calls.push("pause"); },
		setScrubbing: ({ isScrubbing }: { isScrubbing: boolean }) => { calls.push(isScrubbing ? "held" : "let go"); },
	};
};

test("dragging the bar under the preview stops playback, and counts as scrubbing until the hand lets go anywhere", () => {
	const page = new EventTarget();
	const playback = player(true);
	holdPlayback(playback, page);
	expect(playback.calls).toEqual(["pause", "held"]);
	page.dispatchEvent(new Event("pointerup"));
	page.dispatchEvent(new Event("pointerup"));
	expect(playback.calls).toEqual(["pause", "held", "let go"]);
});

test("a paused video stays paused, and a bar that goes away lets go once", () => {
	const page = new EventTarget();
	const playback = player(false);
	const letGo = holdPlayback(playback, page);
	letGo();
	page.dispatchEvent(new Event("pointercancel"));
	expect(playback.calls).toEqual(["held", "let go"]);
});
