// Words that are typed right after a text was added, without a press on its field first: they are its words. Without this
// each letter would be the key of a tool, and the film was cut where the words have an S.
import { openWords } from "./handles.js";
import { keysFirst, typesIn } from "./keys.js";

/** Nothing was pressed since a text was asked for. */
let isNew = false;
/** Answers whether that text is there and selected. It can take a moment, and a quick hand types meanwhile. */
let came = null;
/** What was typed until its field is there, or null. */
let typed = null;

/** The next letters are for the text that comes, once `isHere` answers true. Anything else that is pressed first ends that. */
export function typeNext(isHere) {
	isNew = true;
	came = isHere;
	isHere.then((is) => {
		if (!is && came === isHere) isNew = false;
	});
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
	// Another press on the tile of a text is the one before once more, or adds the next one.
	window.addEventListener("pointerdown", ({ target }) => (isNew &&= !!target.closest?.("#bin .sample")), true);
	keysFirst((event) => {
		const { key, target, ctrlKey, metaKey, altKey } = event;
		const isLetter = [...key].length === 1 && !ctrlKey && !metaKey && !altKey;
		if (typed !== null && isLetter) {
			typed += key;
			return true;
		}
		// Shift alone is on the way to a large letter.
		if (!isNew || key === "Shift") return false;
		isNew = false;
		// Space plays, as ever.
		if (!isLetter || key === " " || event.isComposing || typesIn(target)) return false;
		typed = key;
		came.then((is) => (is ? openWords(put) : put(null)));
		return true;
	});
}
