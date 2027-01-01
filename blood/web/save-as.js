// How a file gets to the person: as a download of the browser. In the window of the editor (app/window) none is lost when it is
// closed: it waits from the press until the file is on the disk.
import { holdClose } from "./before-close.js";

/** What is being made for the person, and the downloads the window did not begin with yet. */
const coming = new Set();
holdClose("download", () => coming.size > 0);
/** One that never begins does not hold the window for ever, in milliseconds. */
const PATIENCE = 60_000;
/** The window of the editor says when it has one, and looks after it from then on. */
const host = window.chrome?.webview;
const asked = [];
host?.addEventListener("message", ({ data }) => data === "download begins" && coming.delete(asked.shift()));

/** Downloads what is at an address. Without a `name` it has the one the server gives it. */
export function download(href, name = "") {
	if (host) {
		const one = {};
		coming.add(one);
		asked.push(one);
		setTimeout(() => {
			if (!coming.delete(one)) return;
			asked.splice(asked.indexOf(one), 1);
		}, PATIENCE);
	}
	Object.assign(document.createElement("a"), { href, download: name }).click();
}

/** Gives the person a file. */
export function saveAs(blob, name) {
	const url = URL.createObjectURL(blob);
	download(url, name);
	setTimeout(() => URL.revokeObjectURL(url), PATIENCE);
}

/** Holds the window while `work` makes what is given then. Answers what it does. */
export function giving(work) {
	coming.add(work);
	return work.finally(() => coming.delete(work));
}
