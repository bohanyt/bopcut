// A video or a sound that this browser can't play goes to the server, which makes one of it that plays (server/playable.js).
// A file that was dropped before is known again by its mark, and none of it is sent a second time.
import { holdClose } from "./before-close.js";
import { fileAt } from "./in-window.js";
import { refusedFor } from "./refusals.js";
import { sendFile } from "./send-file.js";
import { say } from "./words.js";

/** How many are made now: who closes the window is asked. */
let going = 0;
holdClose("file", () => going > 0);

/** So much of each end of a file makes its mark, in bytes, with its length. */
const END = 1 << 20;

async function markOf(file) {
	const ends = new Blob([file.slice(0, END), file.slice(Math.max(0, file.size - END)), `${file.size}`]);
	const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", await ends.arrayBuffer()));
	return [...sum.slice(0, 20)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What is said of how far it is, and the share that is done. */
export function farOf({ part = 0, left = 0, waits = false }) {
	if (waits) return [say("waiting", "menunggu"), 0];
	const long = left >= 90 ? say(`, ${Math.round(left / 60)} min left`, `, sisa ${Math.round(left / 60)} menit`) : left >= 1 ? say(`, ${Math.ceil(left)} s left`, `, sisa ${Math.ceil(left)} detik`) : "";
	return [`${say("converting", "dikonversi")} ${Math.floor(part * 100)}%${long}`, part];
}

/** Says no more than that it was stopped. */
export const isStop = (error) => !!error?.isStop;

/**
 * Answers `{ media, same }`: what the project at `address` has of this file. `far(text, share)` hears how far it is, and
 * `isStopped` is asked whether anybody still wants it.
 */
export async function remake(address, file, how) {
	going++;
	try {
		return await remade(address, file, how);
	} finally {
		going--;
	}
}

async function remade(address, file, { far = () => {}, isStopped = () => false } = {}) {
	const [of, original] = [await markOf(file), await fileAt(file)];
	const ask = async (more = {}) => {
		const response = await fetch(address, { method: "POST", body: JSON.stringify({ do: "remade", of, name: file.name, ...(original && { original }), ...more }) });
		const answer = await response.json();
		if (!answer.ok) throw refusedFor(answer.why);
		return answer;
	};
	let answer = await ask();
	if (answer.wanted) {
		const facts = new URLSearchParams({ name: file.name, remake: of, ...(original && { from: original }) });
		answer = await sendFile(`${address}?${facts}`, file, { far: (part) => far(`${Math.floor(part * 100)}%`, 0), away: say("the server can't be reached", "server tidak bisa dihubungi") });
	}
	while (answer.fetching) {
		if (isStopped()) {
			await ask({ stop: true }).catch(() => {});
			break;
		}
		far(...farOf(answer.fetching));
		answer = await ask();
	}
	if (isStopped()) throw Object.assign(Error(say("it was stopped", "dihentikan")), { isStop: true, refused: true });
	return answer;
}

/** The same for a file of the project, out of the one it was made of. `address` is that of the project's files. */
export async function remakeAgain(address, media, { far, isStopped }) {
	for (;;) {
		const response = await fetch(address, { method: "POST", body: JSON.stringify({ do: "remade", media, again: true, ...(isStopped() && { stop: true }) }) });
		const answer = await response.json();
		if (isStopped()) return null;
		if (!answer.ok) throw refusedFor(answer.why);
		if (!answer.fetching) return answer;
		far(...farOf(answer.fetching));
	}
}
