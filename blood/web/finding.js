// What a search for sounds found (sound/README.md, "Finding sounds"): the page holds it for the tab, and sends the
// search on. Also a text for the clipboard.
import { onMade, send } from "./bridge.js";
import { post } from "./projects.js";
import { tellLasting } from "./wants.js";
import { say } from "./words.js";

const note = (text) => send({ kind: "note", text });
/** Goes up with every search: what an older one finds is not shown. */
let turn = 0;

export function keepFound() {
	onMade(({ ok, got }) => {
		if (!ok || !got) return;
		// The answer comes in the middle of a frame.
		if (got.finding) setTimeout(search, 0, got);
		if (typeof got.copy === "string") setTimeout(copy, 0, got.copy);
	});
}

async function search({ finding, send: message }) {
	const mine = ++turn;
	tellLasting("finding", finding);
	if (message?.do !== "sound.find") return;
	const { do: name, ...fields } = message;
	try {
		const got = await post(name, fields, () => mine === turn);
		if (mine === turn && got?.finding) tellLasting("finding", got.finding);
	} catch (error) {
		if (mine !== turn) return;
		// It looks for nothing any more, and says why.
		tellLasting("finding", {});
		note(error.message);
	}
}

async function copy(text) {
	try {
		await navigator.clipboard.writeText(text);
		note(say("Copied", "Tersalin"));
	} catch {
		note(say("The browser did not let it be copied.", "Browser tidak mengizinkan penyalinan."));
	}
}
