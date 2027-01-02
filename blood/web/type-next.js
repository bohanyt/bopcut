// Words that are typed right after a text was added, without a press on its field first: they are its words. Without this
// each letter would be the key of a tool, and the film was cut where the words have an S.
import { openWords } from "./handles.js";
import { keysFirst, typesIn } from "./keys.js";

/** Keys that are pressed before a letter, or with it. */
const ON_THE_WAY = new Set(["Shift", "CapsLock", "AltGraph", "NumLock", "Fn"]);
/** Nothing was pressed since a text was added. */
let isNew = false;
/** What was typed until its field is there, or null. */
let typed = null;

/** The letters that were typed while a text is on its way, as `{ text }`, or null while none is. */
let early = null;

/**
 * The next letters are for a text that is being added: `comes` tells whether it is there and selected. Until then they
 * wait, as each would be the key of a tool. Anything else that is pressed first ends that.
 */
export async function typeNext(comes) {
	const mine = { text: "" };
	early = mine;
	const isThere = await comes.catch(() => false);
	if (early !== mine) return;
	early = null;
	if (!isThere) return;
	if (mine.text) write(mine.text);
	else isNew = true;
}

function write(text) {
	typed = text;
	openWords(put);
}

function put(field) {
	const text = typed ?? "";
	typed = null;
	if (!field || !text) return;
	field.value = text;
	field.setSelectionRange(text.length, text.length);
	field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function hearTyping() {
	const ends = () => {
		isNew = false;
		early = null;
	};
	// Another press on the tile of a text is the one before once more, or adds the next one.
	window.addEventListener("pointerdown", ({ target }) => target.closest?.("#bin .sample") || ends(), true);
	keysFirst((event) => {
		const { key, target, ctrlKey, metaKey, altKey } = event;
		const isLetter = [...key].length === 1 && !ctrlKey && !metaKey && !altKey;
		if (typed !== null && isLetter) {
			typed += key;
			return true;
		}
		// These write nothing by themselves: they are on the way to a letter.
		if (!(isNew || early) || ON_THE_WAY.has(key)) return false;
		// Space plays, as ever, until there is a word.
		const isOfText = isLetter && (key !== " " || early?.text) && !event.isComposing && !typesIn(target);
		if (isOfText && early) {
			early.text += key;
			return true;
		}
		ends();
		if (!isOfText) return false;
		write(key);
		return true;
	});
}
