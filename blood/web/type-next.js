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

/** The next letters are for the text that is selected now. Anything else that is pressed first ends that. */
export const typeNext = () => void (isNew = true);

function put(field) {
	const text = typed ?? "";
	typed = null;
	if (!field || !text) return;
	field.value = text;
	field.setSelectionRange(text.length, text.length);
	field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function hearTyping() {
	window.addEventListener("pointerdown", () => (isNew = false), true);
	keysFirst((event) => {
		const { key, target, ctrlKey, metaKey, altKey } = event;
		const isLetter = [...key].length === 1 && !ctrlKey && !metaKey && !altKey;
		if (typed !== null && isLetter) {
			typed += key;
			return true;
		}
		// These write nothing by themselves: they are on the way to a letter.
		if (!isNew || ON_THE_WAY.has(key)) return false;
		isNew = false;
		// Space plays, as ever.
		if (!isLetter || key === " " || event.isComposing || typesIn(target)) return false;
		typed = key;
		openWords(put);
		return true;
	});
}
