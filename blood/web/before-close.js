// What is going on in the page that the end of it would cut off. The window of the editor asks for it before it closes
// (app/window/Closing.cs); a browser asks by itself, for what has a "beforeunload".

/** What the server knows this page by. */
export const PAGE = crypto.randomUUID();

/** By its name what says whether it goes on, and what ends it so that nothing is lost. */
const all = { recording: [], export: [], download: [], file: [], typed: [], steps: [] };

/**
 * `what`: "recording", "export", "download" (a file for the person), "file" (one on its way into the project), "typed" (words nobody saved yet) or "steps" that are
 * not stored yet. `end()` brings it to an end, for what does not end by itself.
 */
export const holdClose = (what, isOn, end = () => {}) => void all[what].push({ isOn, end });

/** What goes on behind the page, for an AI or for another page: the window ends all of it. */
function behind() {
	try {
		// The window wants the answer at once, and it comes from this computer.
		const ask = new XMLHttpRequest();
		ask.open("GET", new URL(`../going?page=${PAGE}`, import.meta.url), false);
		ask.send();
		const { going } = JSON.parse(ask.responseText);
		return ["export", "file"].find((what) => going.includes(what)) ?? going[0] ?? "";
	} catch {
		// An editor that is gone does nothing.
		return "";
	}
}

/** Answers what goes on, the most important first, or "". What the window has no words for it calls "busy". With `isEnding` the page closes as soon as it can: a take is ended and kept. */
window.beforeClose = (isEnding = false) => {
	for (const [what, those] of Object.entries(all)) {
		const on = those.filter(({ isOn }) => isOn());
		if (!on.length) continue;
		if (isEnding) for (const { end } of on) end();
		return what;
	}
	return behind();
};
