// The part of a video from a link, picked by what is in it: the window for links (links.js) shows these lists, and a
// press on a line fills in its times. Nothing of the video is fetched for them.
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Seconds as a clock shows them: 0:07, 3:02:11. */
export const clock = (seconds) => {
	const whole = Math.floor(seconds);
	const two = (n) => String(n).padStart(2, "0");
	const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
	return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};

/** A line of a list: when it is, and what. */
function rowOf(seconds, text, more = []) {
	const button = make("button", { type: "button", ariaPressed: "false", tabIndex: -1 }, make("span", { className: "side", textContent: clock(seconds) }), make("span", { className: "label", textContent: text }), ...more);
	return { button, item: make("li", {}, button) };
}

/**
 * The arrow keys go through the lines that are shown, and Tab goes past them: a long video has thousands. `reached`
 * hears where one came to and whether Shift was held. Answers what makes a line the one that Tab comes to.
 */
function walk(list, reached = () => {}) {
	let stop = null;
	const rest = (button) => {
		if (stop) stop.tabIndex = -1;
		stop = button;
		if (stop) stop.tabIndex = 0;
	};
	rest(list.querySelector("button"));
	list.addEventListener("focusin", ({ target }) => rest(target));
	list.addEventListener("keydown", (event) => {
		const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (!by) return;
		event.preventDefault();
		const shown = [...list.querySelectorAll("li:not([hidden]) button")];
		const next = shown[shown.indexOf(document.activeElement) + by];
		if (!next) return;
		next.focus();
		reached(next, event.shiftKey);
	});
	return rest;
}

/**
 * What is said in a video, as `[[from, to, "text"]]`, with a search. A press picks a line, and one with Shift all from
 * the line picked before; `take(from, to)` gets their seconds.
 */
export function saidList(lines, take) {
	if (!lines.length) return [make("p", { textContent: say("Nobody says anything in it", "Tidak ada yang bicara di sini") })];
	const seek = make("input", { type: "search", autocomplete: "off", spellcheck: false, placeholder: say("Words that are said", "Kata yang diucapkan") });
	seek.ariaLabel = seek.placeholder;
	const none = make("p", { hidden: true, textContent: say("Nobody says that", "Tidak ada yang bilang itu") });
	const rows = lines.map(([from, to, text]) => ({ from, to, text: text.toLowerCase(), ...rowOf(from, text) }));
	const list = make("ul", { ariaLabel: say("What is said", "Yang diucapkan") }, ...rows.map(({ item }) => item));
	const placeOf = new Map(rows.map(({ button }, i) => [button, i]));
	/** The line that was picked without Shift. */
	let first = null;
	const pick = (at, more) => {
		if (!more || first === null) first = at;
		const [from, to] = [Math.min(first, at), Math.max(first, at)];
		for (const [i, { button }] of rows.entries()) {
			const isIn = String(i >= from && i <= to);
			if (button.ariaPressed !== isIn) button.ariaPressed = isIn;
		}
		take(rows[from].from, rows[to].to);
	};
	list.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (button) pick(placeOf.get(button), event.shiftKey);
	});
	const rest = walk(list, (button, more) => more && pick(placeOf.get(button), true));
	seek.addEventListener("input", () => {
		const words = seek.value.toLowerCase().split(/\s+/).filter(Boolean);
		for (const { item, text } of rows) item.hidden = !words.every((word) => text.includes(word));
		none.hidden = rows.some(({ item }) => !item.hidden);
		list.hidden = !none.hidden;
		rest(list.querySelector("li:not([hidden]) button"));
		// Without a search the lines around the one that was picked are shown.
		if (!words.length && first !== null) rows[first].button.scrollIntoView({ block: "center" });
		else list.scrollTop = 0;
	});
	seek.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" && event.key !== "ArrowDown") return;
		// Enter would fetch what is filled in.
		event.preventDefault();
		list.querySelector("li:not([hidden]) button")?.focus();
	});
	return [seek, none, list];
}

/** So many seconds before a flood of messages the part begins: people write after they saw it. */
const BEFORE = 25;

/** Where the most people wrote at once, as `[{ from, to, people, said }]`. A press gives `take` its seconds, with what came before. */
export function chatList(moments, take) {
	if (!moments.length) return [make("p", { textContent: say("The chat was calm all the time", "Chat-nya tenang terus") })];
	const hint = make("p", { textContent: say(`A part begins ${BEFORE} s before, when it happened`, `Potongannya mulai ${BEFORE} detik sebelumnya, waktu kejadiannya`) });
	const rows = moments.map(({ from, to, people, said }) => {
		const many = make("span", { className: "side", textContent: say(`${people} people`, `${people} orang`) });
		return { from, to, ...rowOf(from, said.join(" · "), [many]) };
	});
	const list = make("ul", { ariaLabel: say("Busiest chat moments", "Momen chat teramai") }, ...rows.map(({ item }) => item));
	for (const { from, to, button } of rows)
		button.addEventListener("click", () => {
			for (const one of rows) one.button.ariaPressed = String(one.button === button);
			take(from - BEFORE, to);
		});
	walk(list);
	return [hint, list];
}
