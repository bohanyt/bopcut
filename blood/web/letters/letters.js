// The letters of the interface itself, on the canvas and in the page: Inter, as in the editor before, and those of the
// computer in the plain style, whose looks the checks measure. The fonts of the texts in a film are in fonts/fonts.js.
const COMPUTER = "system-ui, sans-serif";
/** Under a name of its own: a text of the film in Inter is another matter, and may not be here. */
const FAMILY = "Letters of the editor";
const OWN = `"${FAMILY}", ${COMPUTER}`;

let now = COMPUTER;
let coming = null;
const listeners = new Set();

/** The families as CSS writes them. */
export const lettersNow = () => now;

/** Calls `told()` when the letters are others: what was measured or drawn with them is to be done again. */
export const onLetters = (told) => listeners.add(told);

/** Fetches the file once. Without it the letters stay those of the computer. */
async function fetched() {
	const face = new FontFace(FAMILY, `url("${new URL("inter-latin.woff2", import.meta.url)}")`, { weight: "100 900" });
	document.fonts.add(await face.load());
	return true;
}

/** Takes the letters of the style with this key, and ends when they are here. */
export async function useLetters(style) {
	const isOwn = style !== "plain" && (await (coming ??= fetched().catch(() => false)));
	const next = isOwn ? OWN : COMPUTER;
	if (next === now) return;
	now = next;
	document.documentElement.style.setProperty("--letters", now);
	for (const told of listeners) told();
}
