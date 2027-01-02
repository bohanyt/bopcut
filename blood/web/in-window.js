// What the window of the editor (app/window) does for its page better than a browser would. An older one may not know it yet:
// it says what it can before the page is read (`bopcutWindow`).
const host = () => globalThis.window?.chrome?.webview;
/** So many milliseconds the window has to say how it is with a file: a film is there all the same when it says nothing. */
const LONGEST = 15000;
let asked = 0;
/** What the window calls the files it gave. */
const keys = new WeakMap();

/** Tells the window something and waits for what it answers, in which `mine` is `id`; not longer than `most` milliseconds, when there is such a limit. */
const ask = (said, mine, id, most = 0, things = null) =>
	new Promise((done) => {
		const to = host();
		let limit = 0;
		const end = (answer) => {
			clearTimeout(limit);
			to.removeEventListener("message", hear);
			done(answer);
		};
		const hear = ({ data, additionalObjects }) => {
			if (data?.[mine] === id) end({ ...data, file: additionalObjects?.[0] ?? null });
		};
		to.addEventListener("message", hear);
		if (most) limit = setTimeout(end, most, {});
		if (things) to.postMessageWithAdditionalObjects(said, things);
		else to.postMessage(said);
	});

/** Where a file of the person lies on this computer, or "": no browser tells that. */
export async function fileAt(file) {
	if (!host()?.postMessageWithAdditionalObjects || !window.bopcutWindow?.finds) return "";
	const id = (asked += 1);
	// It may be one that was made here and lies nowhere.
	return (await ask({ ask: "where", id }, "where", id, 2000, [file]).catch(() => null))?.path ?? "";
}

/** Whether it shows Windows' own window to save in. The browser's has a title that warns of this site. */
export const asksWhere = () => !!host() && !!window.bopcutWindow?.saves;

/**
 * Has the person choose where a file goes: `name` is suggested, `ending` the kind it is. Answers the file, undefined when they
 * chose none, and null when the window can't give it.
 */
export async function chooseInWindow({ name, ending }) {
	const id = (asked += 1);
	const { chosen, key, file } = await ask({ ask: "save", tells: true, id, name, ending, lang: document.documentElement.lang }, "saves", id);
	if (file && key) keys.set(file, key);
	return chosen ? file : chosen === false ? undefined : null;
}

/** Says that a file which the window gave is written to now, before that begins: an older window does not want to know. */
export async function writesInWindow(file) {
	const key = file && keys.get(file);
	if (key && window.bopcutWindow?.writes) await ask({ ask: "writes", key }, "writes", key, LONGEST);
}

/**
 * Says that nothing is written to a file any more that the window gave. A whole film takes the place of the one from before, which was
 * there until now. Answers the `file` where it lies then and its `name`, and as `stays` that of the one before when another program has it open.
 */
export async function overInWindow(file, isWhole) {
	const key = file && keys.get(file);
	if (!key) return { file, name: file?.name, stays: "" };
	keys.delete(file);
	const over = { ask: "over", key, whole: isWhole };
	if (!isWhole) return host().postMessage(over);
	const answer = await ask(over, "over", key, LONGEST);
	return { file: answer.file ?? file, name: answer.at || file.name, stays: answer.stays ?? "" };
}
