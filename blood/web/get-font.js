// A font that a text names and that is not here: "Get it from Google Fonts" has the editor's server fetch it
// (server/fonts.js), "Choose another" opens the list. Only for a project of the editor before this one the server
// fetches by itself, and the page says what came.
import { send } from "./bridge.js";
import { FETCHED, fonts, USUAL } from "./fonts/fonts.js";
import { askMedia, isShared } from "./projects.js";
import { say } from "./words.js";

const keyOf = (family) => family.trim().toLowerCase();
/** What the service does not have: fonts of computers, and those it said so of. */
const never = new Set(USUAL.filter((family) => !FETCHED.includes(family)).map(keyOf));
const coming = new Set();

/** For the package `text`: which fonts can't be fetched, and which are on their way. Null without a server, where none can. */
export const fontsToGet = () => (isShared() ? { never: [...never], coming: [...coming] } : null);

/** One line about a font that is not here, as the preview and an export say it. */
export const goneFont = (family, other) => say(`The font ${family} is not here: shown in ${other}`, `Font ${family} tidak ada: tampil dengan ${other}`);

/** Fetches it. `told` is called whenever `fontsToGet` is another one. */
export async function getFont(family, told) {
	const key = keyOf(family);
	if (coming.has(key)) return;
	coming.add(key);
	told();
	let line;
	try {
		await askMedia({ do: "font", family });
		line = fonts.isKept(family) ? say(`${family} comes when the export is done`, `${family} dipakai setelah ekspor selesai`) : say(`${family} is here now`, `${family} sudah ada`);
	} catch (error) {
		line = error.message;
		if (/^Google Fonts has no /.test(error.english ?? line)) never.add(key);
	}
	coming.delete(key);
	told();
	send({ kind: "note", text: line });
}

/** So many names fit in a line. */
const NAMED = 4;
/** Waits for the fonts of a project that was just opened from a file, and answers a line with those that came, or "". */
export async function fetchedFonts() {
	const { fonts: came = [] } = (await askMedia({ do: "fonts" })) ?? {};
	if (!came.length) return "";
	const names = [...came.slice(0, NAMED), ...(came.length > NAMED ? [say(`${came.length - NAMED} more`, `${came.length - NAMED} lagi`)] : [])].join(", ");
	return say(`Fonts fetched from Google: ${names}`, `Font diambil dari Google: ${names}`);
}

/** Opens the list of fonts in the settings of the text. */
export function chooseFont() {
	const list = document.querySelector('#settings [data-key="font"] select');
	if (!list) return;
	list.focus();
	try {
		list.showPicker();
	} catch {
		// An older browser: the list has the keys, and opens with them.
	}
}
