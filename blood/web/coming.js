// A line at the edge for something that is on its way: what it is, how far it is, and a button that stops it. It stays
// when the window that asked for it is closed. One that failed stays until the person has read why.
import { corner } from "./aside.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/**
 * Shows a line for `title`. `stopped()` hears once that the person wants no more of it. `far(text, share)` says how far it
 * is, `named(title)` gives it another name, `failed(why, again, more)` leaves it with the reason and, where that makes
 * sense, a button that does it again and `more` beside it, and `gone()` takes it away.
 */
export function coming(title, stopped) {
	const label = make("span", { className: "label" });
	const far = make("span", { className: "side" });
	const stop = make("button", { type: "button", className: "signed" }, sign("close"));
	const bar = make("i");
	const row = make("section", { className: "coming" }, label, far, stop, bar);
	let isOver = false;
	const named = (text) => {
		title = text;
		label.textContent = text;
		row.ariaLabel = text;
		stop.ariaLabel = `${isOver ? say("Close", "Tutup") : say("Stop", "Berhenti")}: ${text}`;
	};
	named(title);
	stop.addEventListener("click", () => {
		row.remove();
		if (isOver) return;
		isOver = true;
		stopped();
	});
	corner().append(row);
	return {
		named,
		far(text, share = 0) {
			far.textContent = text;
			bar.style.width = `${Math.round(share * 100)}%`;
		},
		failed(why, again = null, more = []) {
			isOver = true;
			named(title);
			row.classList.add("failed");
			row.setAttribute("role", "alert");
			bar.remove();
			far.textContent = why;
			if (!again) return;
			const button = make("button", { type: "button", className: "again", textContent: say("Try again", "Coba lagi") });
			button.addEventListener("click", () => {
				row.remove();
				again();
			});
			row.append(button, ...more);
		},
		gone() {
			isOver = true;
			row.remove();
		},
	};
}
