// A part of a recording, played by itself before anything is made of it: over the preview when it has a picture.
import { onFrame, report, send, wake } from "./bridge.js";
import { media } from "./media.js";
import { say } from "./words.js";

const screen = Object.assign(document.createElement("video"), { id: "watched", playsInline: true, hidden: true });
/** What plays: `{ key, parts, at }`, with the number of the part. */
let now = null;

const keyOf = ({ media: id, parts }) => JSON.stringify([id, parts]);
const note = (text) => send({ kind: "note", text });

/** Whether this one plays. */
export const isWatched = (given) => !!now && now.key === keyOf(given);

/** Plays these seconds of a file, one part after another, or all of it without `parts`; a picture is only shown. Stops what plays already. */
export function watch(given) {
	const same = isWatched(given);
	stop();
	const file = media.get(given.media);
	if (same) return;
	if (!file?.url) return note(say("This file is gone. Import it again in Media.", "File ini sudah tidak ada. Import lagi di Media."));
	if (report()?.playing) send({ kind: "pause" });
	const mine = { key: keyOf(given), parts: given.parts?.length ? given.parts : [[0, Infinity]], at: 0 };
	now = mine;
	if (!screen.isConnected) document.body.append(screen);
	screen.hidden = file.what === "sound";
	if (file.what === "image") screen.poster = file.url;
	else {
		screen.src = file.url;
		screen.currentTime = mine.parts[0][0];
		screen.play().catch((error) => {
			// Another one took its place, or it was stopped.
			if (now !== mine || error.name === "AbortError") return;
			stop();
			note(error.message);
		});
	}
	stand();
	requestAnimationFrame(follow);
	wake();
}

function stop() {
	if (!now) return;
	now = null;
	screen.pause();
	screen.hidden = true;
	screen.removeAttribute("src");
	screen.removeAttribute("poster");
	screen.load();
	wake();
}

function stand() {
	const box = document.getElementById("preview")?.getBoundingClientRect();
	if (!box) return;
	for (const side of ["left", "top", "width", "height"]) {
		const next = `${box[side]}px`;
		if (screen.style[side] !== next) screen.style[side] = next;
	}
}

/** Goes to the next part where one ends. */
function look() {
	if (!now) return;
	const [, end] = now.parts[now.at];
	if (screen.currentTime < end || screen.poster) return;
	now.at++;
	if (now.at === now.parts.length) stop();
	else screen.currentTime = now.parts[now.at][0];
}

function follow() {
	if (!now) return;
	stand();
	look();
	requestAnimationFrame(follow);
}

// A hidden page has no frames, and is heard on.
screen.addEventListener("timeupdate", look);
screen.addEventListener("ended", stop);
screen.addEventListener("click", stop);
window.addEventListener(
	"keydown",
	(event) => {
		if (!now || event.key !== "Escape") return;
		event.preventDefault();
		event.stopImmediatePropagation();
		stop();
	},
	true,
);
let project = null;
onFrame(({ state }) => {
	const other = state.opened !== project;
	project = state.opened;
	// The listener is called in the middle of a frame.
	if (now && (state.playing || other)) setTimeout(stop);
});
