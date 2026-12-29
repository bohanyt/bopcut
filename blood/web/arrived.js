// What a page of projects brought along in the address (arrive.js): files of the project that go on the timeline, and
// a link that is looked at.
import { MISSED } from "./arrive.js";
import { newDrop, placeFile } from "./bin.js";
import { isPicture, linkIn } from "./drop-parse.js";
import { send } from "./bridge.js";
import { bringPicture, openLinks, placeOfPasted } from "./links.js";

/** Says what did not come in. */
export function tellMissed() {
	const text = sessionStorage.getItem(MISSED);
	sessionStorage.removeItem(MISSED);
	if (text) send({ kind: "note", text });
}

/** Takes it out of the address first, so that the same page loaded again does not do it again. */
export async function takeArrived(asked) {
	const files = asked.getAll("place");
	const link = linkIn(asked.get("link"));
	if (!files.length && !link) return tellMissed();
	history.replaceState(null, "", `?shared=${encodeURIComponent(asked.get("shared"))}`);
	const drop = newDrop();
	for (const id of files) await placeFile(id, 0, 0, drop);
	// Last: what is placed says something too, and only one line is seen.
	tellMissed();
	if (link) (isPicture(link) ? bringPicture : openLinks)(link, placeOfPasted());
}
