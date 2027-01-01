// The parts of a video from a link: the rows with their times, and the lists by which one is picked. The window for links
// (links.js) shows them, and a press on a line of a list fills in the times of a row. Nothing of the video is fetched for them.
import { sign } from "./signs.js";
import { say } from "./words.js";

/** The longest part that is fetched at once, in seconds (LONGEST in media/link.blood), and the most parts. */
export const LONGEST = 1800;
const MOST = 10;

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

/** Seconds as a person writes them: "95", "1:35", "1:02:03", "1h2m3s". Null for anything else. */
export function secondsIn(text) {
	const plain = text.trim().toLowerCase().replace(",", ".");
	if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(plain)) return plain.split(":").reduce((sum, one) => sum * 60 + Number(one), 0);
	const [, h = 0, m = 0, s = 0] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/.exec(plain) ?? [];
	return plain && /^[\dhms.]+$/.test(plain) && (h || m || s) ? h * 3600 + m * 60 + Number(s) : null;
}

/** What is wrong with a part, for the person, or null. */
function wrongWith(from, to) {
	if (from === null || to === null) return say("A time is written 1:35", "Waktu ditulis 1:35");
	if (to <= from) return say("The end comes after the start", "Akhirnya harus setelah awalnya");
	return to - from > LONGEST ? say("30 minutes at most", "Paling lama 30 menit") : null;
}

/**
 * The parts that are to be fetched, a row each with its two times. `lead` stands before the first one, and `used()` hears
 * that a time was written or picked. `add(from, to)` adds a row, an empty one without times. `take(from, to)` puts a
 * picked part into the first empty row, or else into the one picked last. `all()` answers `[[from, to]]`, without the
 * empty rows, or fails with what is wrong.
 */
export function partRows(lead, used) {
	const rows = [];
	const list = make("div", { className: "rows" });
	const more = make("button", { type: "button", className: "more", textContent: say("Another part", "Tambah bagian") });
	const box = make("div", { className: "part" }, lead, make("div", { className: "column" }, list, more));
	/** The row a press on a line of a list filled last. */
	let picked = null;
	const isEmpty = ({ from, to }) => !from.value.trim() && !to.value.trim();
	const numbered = () => {
		for (const [i, { from, to, away }] of rows.entries()) {
			const which = rows.length > 1 ? say(`, part ${i + 1}`, `, bagian ${i + 1}`) : "";
			from.ariaLabel = `${say("From", "Dari")}${which}`;
			to.ariaLabel = `${say("To", "Sampai")}${which}`;
			away.ariaLabel = `${say("Remove", "Hapus")}${which}`;
			away.hidden = rows.length === 1;
		}
		more.hidden = rows.length >= MOST;
	};
	const add = (from = null, to = null) => {
		const time = (name, seconds) => make("input", { type: "text", name, value: seconds === null ? "" : clock(seconds), placeholder: "1:35", autocomplete: "off" });
		const row = { from: time("from", from), to: time("to", to), away: make("button", { type: "button", className: "signed" }, sign("close")) };
		row.line = make("div", {}, row.from, "–", row.to, row.away);
		row.line.addEventListener("input", used);
		row.away.addEventListener("click", () => {
			const at = rows.indexOf(row);
			rows.splice(at, 1);
			row.line.remove();
			if (picked === row) picked = null;
			numbered();
			rows[Math.min(at, rows.length - 1)].from.focus();
		});
		rows.push(row);
		list.append(row.line);
		numbered();
		return row;
	};
	more.addEventListener("click", () => {
		add().from.focus();
		used();
	});
	return {
		box,
		add,
		take(from, to) {
			picked = rows.find(isEmpty) ?? picked ?? rows.at(-1);
			picked.from.value = clock(from);
			picked.to.value = clock(Math.ceil(to));
			used();
			return wrongWith(from, to);
		},
		all() {
			const out = [];
			for (const row of rows) {
				if (isEmpty(row)) continue;
				const [from, to] = [secondsIn(row.from.value), secondsIn(row.to.value)];
				const wrong = wrongWith(from, to);
				if (wrong) throw Error(rows.length > 1 ? say(`Part ${rows.indexOf(row) + 1}: ${wrong}`, `Bagian ${rows.indexOf(row) + 1}: ${wrong}`) : wrong);
				out.push([from, to]);
			}
			if (!out.length) throw Error(say("When does the part begin and end?", "Bagiannya dari kapan sampai kapan?"));
			return out;
		},
	};
}

/** A line of a list: when it is, and what. */
function rowOf(seconds, text, more = []) {
	const button = make("button", { type: "button", ariaPressed: "false", tabIndex: -1 }, make("span", { className: "side", textContent: clock(seconds) }), make("span", { className: "label", textContent: text }), ...more);
	return { button, item: make("li", {}, button) };
}

/** So many lines further with the keys for a page. */
const PAGE = 6;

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
		const by = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE, PageUp: -PAGE }[event.key];
		if (!by) return;
		event.preventDefault();
		const shown = [...list.querySelectorAll("li:not([hidden]) button")];
		const now = shown.indexOf(document.activeElement);
		const next = shown[Math.max(0, Math.min(shown.length - 1, now + by))];
		if (!next || next === shown[now]) return;
		next.focus();
		reached(next, event.shiftKey);
	});
	return rest;
}

/** Kept around the lines that are picked, in seconds, so that no word is cut: captions are not exact. */
const ROOM = 0.5;

/**
 * What is said in a video, as `[[from, to, "text"]]`, with a search. A press picks a line, and one with Shift, or after
 * the button "Up to a line", all from the line picked before; `take(from, to)` gets their seconds. `shows`: the list opens at the line of that second.
 */
export function saidList(lines, take, shows = null) {
	if (!lines.length) return [make("p", { textContent: say("Nobody says anything in it", "Tidak ada yang bicara di sini") })];
	const seek = make("input", { type: "search", autocomplete: "off", spellcheck: false, placeholder: say("Words that are said", "Kata yang diucapkan") });
	seek.ariaLabel = seek.placeholder;
	/** What Shift is under fingers: the next press goes on to that line. */
	const upTo = make("button", { type: "button", hidden: true, ariaPressed: "false", textContent: say("Up to a line", "Sampai baris") });
	upTo.addEventListener("click", () => (upTo.ariaPressed = String(upTo.ariaPressed !== "true")));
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
		upTo.hidden = rows.length < 2;
		upTo.ariaPressed = "false";
		take(rows[from].from - ROOM, rows[to].to + ROOM);
	};
	list.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (button) pick(placeOf.get(button), event.shiftKey || upTo.ariaPressed === "true");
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
	if (shows !== null) {
		const row = rows.findLast(({ from }) => from <= shows) ?? rows[0];
		rest(row.button);
		// When it is in the page.
		requestAnimationFrame(() => row.button.scrollIntoView({ block: "nearest" }));
	}
	return [make("div", { className: "seek" }, seek, upTo), none, list];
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
