// Files are taken out of the project here, several at once too. They can come back (removed.js), so nobody is asked before.
import { projectText, report, send } from "./bridge.js";
import { choose, keepKeys } from "./chosen.js";
import { media } from "./media.js";
import { askMedia } from "./projects.js";
import { keptLine, offerBack } from "./removed.js";
import { say } from "./words.js";

const note = (text) => send({ kind: "note", text });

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
		const name = gone.length === 1 ? gone[0].name : say(`${gone.length} files`, `${gone.length} file`);
		// The files of the person are where they were: "removed", and not "deleted".
		offerBack(`${say(`${name} removed.`, `${name} dikeluarkan.`)} ${keptLine()}`, answer.keys, { after: keepKeys });
	}
	if (stay.length) note(whyTheyStay(stay));
}
