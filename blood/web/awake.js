// A phone or a tablet turns its screen off when nobody touches it, and the browser then stops what the page does. The
// screen stays on while a film is written.
import { held } from "./hands.js";

let wanted = false;
let lock = null;

async function ask() {
	if (!wanted || lock || document.hidden) return;
	// A browser may refuse, as with a battery that is nearly empty.
	const mine = await navigator.wakeLock?.request("screen").catch(() => null);
	if (!mine) return;
	if (!wanted || lock) return void mine.release();
	lock = mine;
	mine.addEventListener("release", () => lock === mine && (lock = null));
}
/** Keeps the screen on, or no longer. */
export function stayAwake(on) {
	wanted = on && held().fingers;
	if (wanted) return void ask();
	lock?.release();
	lock = null;
}
// The browser lets go of it whenever another app was in front.
document.addEventListener("visibilitychange", ask);
