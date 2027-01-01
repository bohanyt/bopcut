// The files of the project that are not where they were. A card at the edge names them when the project opens, also on a
// phone, where the files themselves are out of sight; the bin and the clips show them too (bin.js, editor/missing.blood).
// Giving one back is in again.js.
import { hideCard, isShown, showCard } from "./alone/cards.js";
import { report } from "./bridge.js";
import { media } from "./media.js";
import { say } from "./words.js";

const CARD = "gone";
/** So many names stand on the card. */
const MOST = 3;

/** How many clips need each of them, as the editor counted. */
let clips = new Map();
/** Those the person was told of, in the project that was open then. */
let told = { opened: null, ids: new Set() };

/** The server calls a file after its clip when nobody else knows its name. */
const MADE = [
	[/^mask of (.*)$/s, (name) => say(`Mask of ${name}`, `Mask ${name}`)],
	[/^background of (.*)$/s, (name) => say(`Background of ${name}`, `Latar ${name}`)],
	[/^colors of (.*)$/s, (name) => say(`Colors of ${name}`, `Warna ${name}`)],
];
function nameOf({ name, lost }) {
	const made = lost && MADE.find(([pattern]) => pattern.test(name));
	return made ? made[1](made[0].exec(name)[1]) : name;
}

/** The missing files, `{ id, name, kind, clips }`. One that only clips know is none any more when they are gone. */
export const missingFiles = () =>
	media.gone.filter(({ id }) => !media.get(id)).map((file) => ({ ...file, name: nameOf(file), clips: clips.get(file.id) ?? 0 })).filter(({ lost, clips }) => !lost || clips > 0);

export const howMany = (count) => (count === 1 ? say("1 file is missing", "1 file hilang") : say(`${count} files are missing`, `${count} file hilang`));
export const RELINK = ["Relink…", "Sambungkan lagi…"];

/** Keeps the card with what is missing now. It comes by itself once for each file, so one that was closed stays away. */
export function showMissing({ lacking }, relink) {
	const shown = new Set(clips.keys());
	clips = new Map(lacking.map(({ id, clips }) => [id, clips]));
	// The bin shows a file that only clips know as long as there is one.
	if (shown.size !== clips.size || [...shown].some((id) => !clips.has(id))) media.changes++;
	const opened = report()?.opened;
	if (told.opened !== opened) {
		told = { opened, ids: new Set() };
		hideCard(CARD);
	}
	const files = missingFiles();
	const isNew = files.some(({ id }) => !told.ids.has(id));
	told.ids = new Set(files.map(({ id }) => id));
	if (!files.length) return hideCard(CARD);
	if (!isNew && !isShown(CARD)) return;
	const names = files.slice(0, MOST).map(({ name }) => name).join(", ");
	const more = files.length - MOST;
	showCard(CARD, {
		title: howMany(files.length),
		text: more > 0 ? say(`${names} and ${more} more`, `${names} dan ${more} lagi`) : names,
		actions: [[say(...RELINK), relink]],
	});
}
