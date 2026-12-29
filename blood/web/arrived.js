// What a page of projects brought along in the address (arrive.js): files of the project that go on the timeline, and
// a link that is looked at.
import { MISSED } from "./arrive.js";
import { newDrop, placeFile } from "./bin.js";
import { isPicture, linkIn } from "./drop-parse.js";
import { send } from "./bridge.js";
import { bringPicture, openLinks } from "./links.js";

/** Takes it out of the address first, so that the same page loaded again does not do it again. */
export async function takeArrived(asked) {
	const missed = sessionStorage.getItem(MISSED);
	sessionStorage.removeItem(MISSED);
	for (const text of missed?.split("\n") ?? []) send({ kind: "note", text });
	const files = asked.getAll("place");
	const link = linkIn(asked.get("link"));
	if (!files.length && !link) return;
	history.replaceState(null, "", `?shared=${encodeURIComponent(asked.get("shared"))}`);
	const drop = newDrop();
	for (const id of files) await placeFile(id, 0, 0, drop);
	if (link) (isPicture(link) ? bringPicture : openLinks)(link);
}
