// What the window of the editor (app/window) does for its page better than a browser would. An older one may not know it yet:
// it says what it can before the page is read (`bopcutWindow`).
const host = window.chrome?.webview;
let asked = 0;
/** What the window calls the files it gave. */
const keys = new WeakMap();

/** Tells the window something and waits for what it answers, in which `mine` is `id`. */
const ask = (said, mine, id) =>
	new Promise((done) => {
		const hear = ({ data, additionalObjects }) => {
			if (data?.[mine] !== id) return;
			host.removeEventListener("message", hear);
			done({ ...data, file: additionalObjects?.[0] ?? null });
		};
		host.addEventListener("message", hear);
		host.postMessage(said);
	});

/** Whether it shows Windows' own window to save in. The browser's has a title that warns of this site. */
export const asksWhere = () => !!host && !!window.bopcutWindow?.saves;

/**
 * Has the person choose where a file goes: `name` is suggested, `ending` the kind it is. Answers the file, undefined when they
 * chose none, and null when the window can't give it.
 */
export async function chooseInWindow({ name, ending }) {
	const id = (asked += 1);
	const { chosen, key, file } = await ask({ ask: "save", id, name, ending, lang: document.documentElement.lang }, "saves", id);
	if (file && key) keys.set(file, key);
	return chosen ? file : chosen === false ? undefined : null;
}

/**
 * Says that nothing is written to a file any more that the window gave. A whole film takes the place of the one from before, which was
 * there until now. Answers the `file` where it lies then, and as `stays` the name of the one before when another program has it open.
 */
export async function overInWindow(file, isWhole) {
	const key = file && keys.get(file);
	if (!key) return { file, stays: "" };
	keys.delete(file);
	const over = { ask: "over", key, whole: isWhole };
	if (!isWhole) return host.postMessage(over);
	const answer = await ask(over, "over", key);
	return { file: answer.file ?? file, stays: answer.stays };
}
