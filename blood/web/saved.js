// Whether everything is kept, beside the name of the project: "Saved", "Saving" once that takes a moment, and "Not saved"
// while the server can't be reached or can't write. It is told by what the page waits for, with no clock of its own but
// the one that lets a short wait pass without a word.
import { onFrame } from "./bridge.js";
import { keptHere, sharedSeat, troubleNow } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

/** A step that is kept sooner than this never shows "Saving", in milliseconds. */
const SHORT = 400;

export const saved = Object.assign(document.createElement("span"), { className: "saved", role: "status" });
const word = document.createElement("span");
let shown = "";
let since = 0;
let timer = 0;

function look() {
	const seat = sharedSeat();
	const keeper = keptHere();
	const waits = seat ? seat.host.pending.size > 0 : !!keeper?.isSaving;
	if (!waits) since = 0;
	else since ||= performance.now();
	const passed = since ? performance.now() - since : 0;
	clearTimeout(timer);
	if (waits && passed < SHORT) timer = setTimeout(look, SHORT - passed + 10);
	const now = troubleNow() || (!seat && keeper?.isLost) ? "lost" : waits && passed >= SHORT ? "saving" : "saved";
	const text = now === "lost" ? say("Not saved", "Belum tersimpan") : now === "saving" ? say("Saving", "Menyimpan") : say("Saved", "Tersimpan");
	if (shown === now + text) return;
	shown = now + text;
	saved.dataset.now = now;
	word.textContent = text;
	saved.replaceChildren(...(now === "saved" ? [sign("check")] : now === "saving" ? [Object.assign(document.createElement("i"), { ariaHidden: "true" })] : []), word);
}

onFrame(look);
