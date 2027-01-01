// What the keeper of this browser's projects tells the person, in the corner where work that goes on stands: how far a
// large file is, and what could not be kept; and which files of any project are missing (../missing.js). Nothing that is lost goes by silently: such a card stays until it is right again or closed.
import { corner, styleFrom } from "../aside.js";
import { sign } from "../signs.js";
import { say } from "../words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

const cards = new Map();

/** Shows a card, in place of the one with the same `key`. `actions` are `[words, does]`. An alert is read out at once. */
export function showCard(key, { title, text, actions = [], isAlert = true }) {
	styleFrom(new URL("./cards.css", import.meta.url).href);
	const says = JSON.stringify([title, text, actions.map(([words]) => words)]);
	if (cards.get(key)?.says === says) return;
	hideCard(key);
	const close = make("button", { type: "button", className: "signed", ariaLabel: `${say("Close", "Tutup")}: ${title}` }, sign("close"));
	const buttons = actions.map(([words, does]) => {
		const button = make("button", { type: "button", textContent: words });
		button.addEventListener("click", does);
		return button;
	});
	const card = make("section", { className: "coming failed kept", ariaLabel: title }, make("span", { className: "label", textContent: title }), close, make("p", { className: "side", textContent: text }), ...(buttons.length ? [make("div", { className: "buttons" }, ...buttons)] : []));
	card.setAttribute("role", isAlert ? "alert" : "status");
	card.dataset.key = key;
	close.addEventListener("click", () => card.remove());
	corner().append(card);
	cards.set(key, { card, says });
}

/** Whether the card is there, and was not closed. */
export const isShown = (key) => !!cards.get(key)?.card.isConnected;

export function hideCard(key) {
	cards.get(key)?.card.remove();
	cards.delete(key);
}

/** After so many milliseconds a copy is told of: a small file is there before. */
const SLOW = 1000;

/** A line about work on so many bytes. Answers `{ tell(bytes), end() }`. */
export function workLine(words, size) {
	const far = make("span", { className: "side" });
	const line = make("i");
	const row = make("section", { className: "coming", ariaLabel: words }, make("span", { className: "label", textContent: words }), far, line);
	const timer = setTimeout(() => corner().append(row), SLOW);
	return {
		tell(bytes) {
			const part = size ? Math.min(1, bytes / size) : 1;
			far.textContent = `${Math.floor(part * 100)}%`;
			line.style.width = `${Math.round(part * 100)}%`;
		},
		end() {
			clearTimeout(timer);
			row.remove();
		},
	};
}
