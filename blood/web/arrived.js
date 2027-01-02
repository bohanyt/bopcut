// What a page of projects brought along in the address (arrive.js): files of the project that go on the timeline,
// a link that is fetched, and that fonts are on their way for it.
import { MISSED } from "./arrive.js";
import { newDrop, placeFile } from "./bin.js";
import { isPicture, linkIn } from "./drop-parse.js";
import { send } from "./bridge.js";
import { fetchedFonts } from "./get-font.js";
import { AT_PLAYHEAD, bringPicture, takeLink } from "./links.js";

/** Says what did not come in, and answers it. */
export function tellMissed() {
	const text = sessionStorage.getItem(MISSED);
	sessionStorage.removeItem(MISSED);
	if (text) send({ kind: "note", text });
	return text;
}

/** Takes it out of the address first, so that the same page loaded again does not do it again. */
export async function takeArrived(asked) {
	const files = asked.getAll("place");
	const link = linkIn(asked.get("link"));
	const hasFonts = asked.has("fonts");
	if (!files.length && !link && !hasFonts) return tellMissed();
	history.replaceState(null, "", `?shared=${encodeURIComponent(asked.get("shared"))}`);
	const drop = newDrop();
	// All are told of before the first is open: then they are one step, and seen from the start of the film.
	await Promise.all(files.map((id) => placeFile(id, 0, 0, drop)));
	// Last: what is placed says something too, and only one line is seen.
	const missed = tellMissed();
	if (link) (isPicture(link) ? bringPicture : takeLink)(link, AT_PLAYHEAD);
	const came = hasFonts && (await fetchedFonts());
	if (came) send({ kind: "note", text: [missed, came].filter(Boolean).join(". ") });
}
