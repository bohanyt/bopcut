// When work that nobody waits for may be done: small pictures for strips and tiles. To make one can take a slow computer
// as long as many pictures of the film, and the answer to a press would come after it.
import { report, wakeSoon } from "./bridge.js";

/** Milliseconds between two looks. */
const LOOK = 150;
/** After so long, in milliseconds, a preview without its first picture is not waited for any more. */
const OPENS = 15_000;

/** When the person did something last, by the clock of the page. */
let touched = -Infinity;
let hasPicture = false;

const touch = () => (touched = performance.now());
for (const kind of ["pointerdown", "pointerup", "keydown", "wheel"]) addEventListener(kind, touch, { capture: true, passive: true });
addEventListener("pointermove", ({ buttons }) => buttons && touch(), { capture: true, passive: true });

/** The preview shows its first whole picture, or never will. Who waited for that looks again with the next frame. */
export function pictureCame() {
	hasPicture = true;
	wakeSoon();
}
setTimeout(wakeSoon, OPENS + 100);

/** Whether the preview has what it opened for, or never will. With nothing on the timeline there is nothing to wait for. */
export const isOpen = () => hasPicture || !report()?.clips || performance.now() > OPENS;

/** Waits while `isIn()` says that it would be in the way, and looks again now and then. */
export async function waitWhile(isIn) {
	while (isIn()) await new Promise((done) => setTimeout(done, LOOK));
}

/** Milliseconds since the person did something. */
export const restsFor = () => performance.now() - touched;
export const plays = () => !!report()?.playing;
/** Waits until the preview has opened, nothing plays and no hand was on the page for `rest` milliseconds. */
export const quiet = (rest) => waitWhile(() => plays() || restsFor() < rest || !isOpen());
