// Clips that are copied in one window can be pasted in every other one of this browser, also in another project: the
// server brings the files they play along (server/carry.js). Whoever copied last is pasted.
import { copied, report, send } from "./bridge.js";
import { askMedia, isShared, openId } from "./projects.js";
import { say } from "./words.js";

const PLACE = "editor.copied";
/** The name of what was copied last in this window. */
let mine = "";
let opened = -1;
let isComing = false;

function kept() {
	try {
		return JSON.parse(localStorage.getItem(PLACE)) ?? {};
	} catch {
		return {};
	}
}

/** Tells the editor whether what is pasted next was copied in another window. */
const tell = () => {
	const { name, text } = kept();
	send({ kind: "elsewhere", on: !!text && name !== mine });
};

/** Something was copied here: the other windows can paste it. Keyframes stay in their own. */
export function keepCopied() {
	mine = crypto.randomUUID();
	try {
		localStorage.setItem(PLACE, JSON.stringify({ name: mine, from: openId(), text: copied() }));
	} catch {
		// It is too large for the browser. What another window copied before is not what is pasted next either.
		localStorage.removeItem(PLACE);
	}
}

/** After each look of the interface: another project, and an editor that started again, know nothing of it. */
export function tellCopied(isNew) {
	const now = report()?.opened ?? 0;
	if (!isNew && now === opened) return;
	// What was copied in a project that was open before is only kept here.
	if (now !== opened) mine = "";
	opened = now;
	tell();
}

/** Pastes what another window copied. */
export async function bringCopied() {
	const { from, text } = kept();
	if (!text || isComing) return;
	isComing = true;
	const into = openId();
	const slow = setTimeout(() => send({ kind: "note", text: say("Copying the files…", "Menyalin file…") }), 800);
	try {
		const ready = isShared() && from !== into ? (await askMedia({ do: "carry", from, text })).text : text;
		if (openId() === into) send({ kind: "bring", text: ready });
	} catch (error) {
		send({ kind: "note", text: error.message });
	} finally {
		clearTimeout(slow);
		isComing = false;
	}
}

addEventListener("storage", ({ key }) => key === PLACE && tell());
