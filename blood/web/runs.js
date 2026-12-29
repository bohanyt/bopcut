// Work the server does for some clips while the person goes on: a small button at the edge says how far it is. Pressed,
// it is a card with a line for each, on which it can be stopped.
import { makeRoom, styleFrom } from "./aside.js";
import { givenBy, sharedSeat } from "./projects.js";
import { say } from "./words.js";

const element = (tag, given = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), given);
	made.append(...inside);
	return made;
};

/**
 * A place for such work, called `title()`. Answers `{ room, card, rows, has(key), work({ key, named, name, fields, asked }) }`.
 * `work` asks the server for what the message `name` lacks, `asked`, and answers `{ fields, notes }`; or `{ stopped }`
 * without `fields`: true when the person stopped it, false when another project is open meanwhile. `stays`: the card is
 * for more than the work, and is not put away after it.
 */
export function makeRuns(id, title, { stays = false } = {}) {
	styleFrom(new URL("./speech/card.css", import.meta.url).href);
	const runs = new Map();
	const room = makeRoom(id, title);
	const small = element("button", { type: "button", className: "signed small", textContent: "–", ariaLabel: say("Make it small", "Kecilkan") });
	small.addEventListener("click", () => (runs.size || !stays ? room.small() : room.close()));
	const rows = element("div", { className: "inside" });
	const card = element("section", { className: `speech ${id}`, ariaLabel: title() }, element("header", {}, element("h2", { textContent: title() }), small), rows);
	// A key that is pressed here is not one for the timeline.
	card.addEventListener("keydown", (event) => event.stopPropagation());
	room.element.append(card);

	const show = () => {
		const all = [...runs.values()];
		if (all.length) return room.progress(all.reduce((sum, { share }) => sum + share, 0) / all.length);
		room.progress(null);
		if (!stays || room.element.hidden) room.close();
	};

	async function work({ key, named, name, fields, asked }) {
		const seat = sharedSeat();
		if (!seat) throw Error(say("Only a project on the server can do this.", "Ini cuma bisa untuk proyek di server."));
		const line = element("p", { textContent: `${named}: 0%` });
		line.setAttribute("role", "status");
		const stop = element("button", { type: "button", className: "stop", textContent: say("Stop", "Hentikan") });
		const run = { share: 0, stopped: false };
		stop.addEventListener("click", () => {
			run.stopped = true;
			stop.disabled = true;
			// The answer to this is that it was stopped: the one that waits says so.
			givenBy(name, { ...fields, asked: { ...asked, stop: true } }).catch(() => {});
		});
		runs.set(key, run);
		rows.append(line, stop);
		if (runs.size === 1 && room.element.hidden) room.small();
		show();
		try {
			await seat.settled();
			const given = await givenBy(name, { ...fields, asked }, () => !run.stopped, (share) => {
				run.share = share;
				line.textContent = `${named}: ${Math.floor(share * 100)}%`;
				show();
			});
			// Another project is open by now: the files are in the media of the one that asked.
			return run.stopped || sharedSeat() !== seat ? { stopped: run.stopped } : given;
		} catch (error) {
			if (run.stopped) return { stopped: true };
			throw error;
		} finally {
			runs.delete(key);
			line.remove();
			stop.remove();
			show();
		}
	}
	return { room, card, rows, has: (key) => runs.has(key), work };
}
