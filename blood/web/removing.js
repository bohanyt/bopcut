// Files are taken out of the project here, and brought back. The server keeps what it needs for that (`take` and `back`
// in server/media-http.js) until the person clears the space, so nobody is asked before: a card says what went, with
// "Undo" on it. A removed file also comes back by itself when a step back brings a clip that plays it (projects.js).
import { hideCard, showCard } from "./alone/cards.js";
import { onFrame, projectText, report, send } from "./bridge.js";
import { choose, keepKeys } from "./chosen.js";
import { media } from "./media.js";
import { askMedia } from "./projects.js";
import { say } from "./words.js";

const CARD = "removed";
/** So long it stays, in milliseconds. */
const STAYS = 30000;
/** So many names stand on it. */
const MOST = 3;

const note = (text) => send({ kind: "note", text });

/** What was taken out last, in the project that is open: `{ opened, ids, text }`, with the project's text right after it. */
let last = null;
let timer = 0;

function forget() {
	last = null;
	clearTimeout(timer);
	hideCard(CARD);
}
onFrame(({ state }) => last && state.opened !== last.opened && setTimeout(forget));

/** How many clips of all scenes use one of these files: as their own, in a mask, or as the font of their text. */
function usersOf(files) {
	const names = files.flatMap(({ id }) => [id, ...(media.get(id)?.font ? [media.get(id).font.family] : [])]);
	const tracks = JSON.parse(projectText()).scenes.flatMap(({ tracks: { overlay = [], main, audio = [] } }) => [...overlay, ...(main ? [main] : []), ...audio]);
	return tracks.flatMap(({ elements = [] }) => elements).filter((clip) => {
		// A file can be called as a clip or a kind of clip is: "video".
		const text = JSON.stringify({ ...clip, id: "", name: "", type: "" });
		// "mask-1 0 4.5;mask-2 4.5 9": the masks of a clip and the seconds they are for.
		return names.some((name) => text.includes(JSON.stringify(name)) || text.includes(`"${name} `) || text.includes(`;${name} `));
	}).length;
}

/** Why these files are still there. */
function whyTheyStay(files) {
	const clips = usersOf(files);
	const [them, itu] = files.length === 1 ? [files[0].name, files[0].name] : [`${files.length} files`, `${files.length} file`];
	if (clips < 2) return say(`1 clip still uses ${them}. Delete that clip first.`, `1 klip masih memakai ${itu}. Hapus klipnya dulu.`);
	return say(`${clips} clips still use ${them}. Delete those clips first.`, `${clips} klip masih memakai ${itu}. Hapus klipnya dulu.`);
}

/** Takes files out of the project, all with one message. Those that clips use stay, and that is said once. */
export async function removeFiles(files) {
	if (!files.length) return;
	const { opened } = report();
	// Their tiles go: without this the keys would be nobody's.
	keepKeys();
	let answer;
	try {
		answer = await askMedia({ do: "take", media: files.map(({ id }) => id) });
	} catch (error) {
		return note(error.message);
	}
	// Another project was opened meanwhile: nothing here is about it.
	if (report()?.opened !== opened) return;
	const gone = files.filter(({ id }) => answer.gone.includes(id));
	const stay = files.filter(({ id }) => answer.stay.includes(id));
	if (gone.length) {
		choose([]);
		forget();
		last = { opened, ids: gone.map(({ id }) => id), text: projectText() };
		timer = setTimeout(() => hideCard(CARD), STAYS);
		const names = gone.slice(0, MOST).map(({ name }) => name).join(", ");
		const more = gone.length - MOST;
		showCard(CARD, {
			title: say(`${gone.length} ${gone.length === 1 ? "file" : "files"} removed`, `${gone.length} file dikeluarkan`),
			text: more > 0 ? say(`${names} and ${more} more`, `${names} dan ${more} lagi`) : names,
			actions: [[say("Undo", "Urungkan"), bringBack]],
			isAlert: false,
		});
	}
	if (stay.length) note(whyTheyStay(stay));
}

async function bringBack() {
	const { opened, ids } = last ?? {};
	forget();
	if (!ids || report()?.opened !== opened) return;
	try {
		const { back } = await askMedia({ do: "back", media: ids });
		if (report()?.opened !== opened || back.length || ids.some((id) => media.get(id))) return;
		note(say("These files were cleared from the disk.", "File ini sudah dihapus dari disk."));
	} catch (error) {
		note(error.message);
	}
}

/** Undo by a key on the files: it takes a removal back when nothing was done in the project since. Answers whether it did. */
export function undoesRemoval() {
	if (!last || report()?.opened !== last.opened || projectText() !== last.text) return false;
	bringBack();
	return true;
}
