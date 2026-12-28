// A sound of a panel, played by itself before it is put on the timeline.
import { onFrame, report, send, wake } from "./bridge.js";

const player = new Audio();
let now = "";

/** The address of the sound that plays, or nothing. */
export const heard = () => now;

/** Plays the sound at an address, or stops it when it plays already. */
export function listen(address) {
	const same = address === now;
	hush();
	if (same) return;
	if (report()?.playing) send({ kind: "pause" });
	now = address;
	player.src = address;
	player.play().catch((error) => {
		// Another one took its place, or it was stopped.
		if (now !== address || error.name === "AbortError") return;
		hush();
		send({ kind: "note", text: error.message });
	});
	wake();
}

function hush() {
	if (!now) return;
	now = "";
	player.pause();
	wake();
}

player.addEventListener("ended", hush);
onFrame(({ state }) => {
	// The listener is called in the middle of a frame.
	if (now && state.playing) setTimeout(hush);
});
