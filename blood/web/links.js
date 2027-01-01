// Videos from links and by words (media/link.blood; the server fetches, server/links.js). The window asks what a link is
// and lets the person choose all of it, some parts, or the last minutes of a stream that still runs. What is on its way
// stands at the edge (coming.js), and goes on when the window is closed.
import { report, send, wake } from "./bridge.js";
import { newDrop, takeTicket } from "./bin.js";
import { holdClose } from "./before-close.js";
import { coming } from "./coming.js";
import { draggedIn, linkIn } from "./drop-parse.js";
import { chatList, clock, LONGEST, partRows, saidList, secondsIn } from "./link-parts.js";
import { typesIn } from "./keys.js";
import { media } from "./media.js";
import { askMedia, isShared, keptHere, takeIn } from "./projects.js";
import { sign } from "./signs.js";
import { onlyInstalled, say, sizeOf } from "./words.js";

/** A part begins this long. */
const PART = 30;
/** The ends of a stream that one press fetches, in seconds. */
const LASTS = [30, 60, 120, 300, 600];
/** So much is listened to at a time, in seconds, and so much at most (LONGEST in server/link-words.js). */
const HEARS = 600;
const MOST_HEARD = 3600;
/** What a stream that is over is instead. */
const isOverNow = () => say("The stream is over, and this is its video", "Live-nya sudah selesai, dan ini videonya");
/** What a stream can give changes: it is asked again after so many milliseconds. */
const AGAIN = 60000;

const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Only a server fetches what is behind a link. */
const noLinks = () => (keptHere() ? onlyInstalled("Links work", "Link") : say("Links need a project on the server.", "Link cuma bisa untuk proyek di server."));

/** The moment a link was copied at, as `t=1m35s`. */
const momentIn = (link) => secondsIn(/[?&#](?:t|start)=([^&#]+)/.exec(link)?.[1] ?? "");

/** What failed, for the person: the server's reason, or that nobody answered. */
const reasonOf = (error) => (error.refused || error.name !== "TypeError" ? error.message : say("The server can't be reached.", "Server tidak bisa dihubungi."));

const toSetup = () => make("a", { href: "../?tab=setup", target: "_blank", rel: "noopener", textContent: say("Open Setup", "Buka Persiapan") });
/** Some sites want to know who asks: Setup lets the server use the sign-in of a browser. */
const helpFor = (error) => (/cookie|sign in|log ?in|not a bot/i.test(error.english ?? error.message) ? [" ", toSetup()] : []);

/** For `at`: where the playhead is when it is asked. */
export const AT_PLAYHEAD = [-1, -1];

/** Brings in the picture at this address. `at` as below; `instead`: a file that is taken when it can't be fetched. */
export function bringPicture(url, at = null, instead = null) {
	if (!isShared()) return note(noLinks());
	fetchLink({ do: "add", url }, new URL(url).hostname, at, instead);
}

/** Opens the window with the finished video, when `fields` asked for the last seconds of a stream that is over by now. Answers whether it did. */
async function offersVideo({ url, last }, at) {
	if (last === undefined) return false;
	const about = await askMedia({ do: "link", url, person: true }, { tell() {} }).catch(() => null);
	// Somebody may have opened the window for another link meanwhile.
	if (!about || about.live || document.getElementById("links")?.open) return false;
	openLinks(url, at);
	note(isOverNow());
	return true;
}

/** How many are fetched now: the server that does it ends with the window. */
let fetching = 0;
holdClose("file", () => fetching > 0);
const whileFetching = (work) => {
	fetching += 1;
	return work.finally(() => (fetching -= 1));
};

/** What came while something was fetched, for the line at the edge. */
const farOf = ({ part, bytes }) => (part > 0 ? `${Math.floor(part * 100)}%` : bytes > 0 ? sizeOf(bytes) : "");

/**
 * Fetches what was chosen, with a line at the edge that says how far it is and stops it. `at` is the point of the
 * timeline where it goes when it is there. `isWhole`: all of a video nobody has looked at yet. When that can't be, the
 * window asks for a part.
 */
async function fetchLink(fields, title, at, instead = null, isWhole = false) {
	const project = report()?.opened;
	const isSame = () => report()?.opened === project;
	let stopped = false;
	const row = coming(title, () => (stopped = true));
	const ticket = at && takeTicket();
	if (at) send({ kind: "dropped", ticket, name: title, x: at[0], y: at[1], drop: 0 });
	const missed = (why) => at && isSame() && send({ kind: "failed", ticket, why });
	try {
		if (isWhole) {
			row.far(say("Looking", "Sedang dicari"));
			const about = await askMedia({ do: "link", url: fields.url, person: true }, { goesOn: () => !stopped, tell() {} });
			if (about && !stopped && isSame() && (about.live || about.duration > LONGEST)) {
				row.gone();
				missed("");
				return openLinks(fields.url, at);
			}
			if (stopped || !isSame()) {
				missed(say("it was stopped", "dihentikan"));
				return row.gone();
			}
			if (about?.title) {
				title = about.title;
				row.named(title);
			}
			row.far("");
		}
		const got = await whileFetching(askMedia({ do: "fetch", ...fields }, { goesOn: () => !stopped, tell: (far) => row.far(farOf(far), far.part) })).catch(async (error) => {
			const taken = instead && !stopped && isSame() ? await takeIn(instead) : null;
			if (!taken) throw error;
			return { media: taken.info.id };
		});
		row.gone();
		const file = got && isSame() ? media.get(got.media) : null;
		if (at && file && !stopped) send({ kind: "opened", ticket, what: file.what, media: file.info });
		else if (at) missed(say("it was stopped", "dihentikan"));
		else if (file) note(say(`In the media bin: ${file.info.name}`, `Sudah di media: ${file.info.name}`));
	} catch (error) {
		if (stopped) {
			missed(say("it was stopped", "dihentikan"));
			if (isSame() && !fields.do) await stopFetching(fields);
			return;
		}
		if (!isSame()) return row.gone();
		if (await offersVideo(fields, at)) {
			missed("");
			return row.gone();
		}
		const why = reasonOf(error);
		missed(why);
		row.failed(why, () => isSame() && fetchLink(fields, title, at, instead, isWhole), helpFor(error));
	}
}

/** Asked only when the last answer is there: an ask that was still on its way would have begun it again. The answer is that it is over. */
const stopFetching = (fields) => askMedia({ do: "fetch", ...fields, stop: true }).catch(() => {});

/**
 * Fetches several parts of one video, one after the other. With `isPlaced` they go on the timeline together when the last
 * one is there, after its end and in their order. What came before one that failed stays, and the rest can be tried again.
 */
async function fetchParts(parts, title, isPlaced) {
	const project = report()?.opened;
	const isSame = () => report()?.opened === project;
	let stopped = false;
	const row = coming(title, () => (stopped = true));
	const drop = isPlaced && newDrop();
	const tickets = parts.map(() => {
		const ticket = isPlaced && takeTicket();
		if (isPlaced) send({ kind: "dropped", ticket, name: title, x: 0, y: 0, drop });
		return ticket;
	});
	const count = (i) => (parts.length > 1 ? `${i + 1}/${parts.length}` : "");
	let i = 0;
	let failed = null;
	let help = [];
	for (; i < parts.length && !stopped && !failed; i += 1) {
		try {
			row.far(count(i), i / parts.length);
			const got = await whileFetching(askMedia({ do: "fetch", ...parts[i] }, { goesOn: () => !stopped, tell: (far) => row.far([count(i), farOf(far)].filter(Boolean).join(" · "), (i + (far.part ?? 0)) / parts.length) }));
			const file = got && isSame() ? media.get(got.media) : null;
			if (!file) break;
			if (isPlaced) send({ kind: "opened", ticket: tickets[i], what: file.what, media: file.info });
		} catch (error) {
			if (stopped && isSame()) await stopFetching(parts[i]);
			if (!stopped && isSame() && !(await offersVideo(parts[i], null))) [failed, help] = [reasonOf(error), helpFor(error)];
			break;
		}
	}
	if (!isSame()) return row.gone();
	if (isPlaced) for (const ticket of tickets.slice(i)) send({ kind: "failed", ticket, why: "" });
	if (failed) return row.failed(i ? say(`${i} of ${parts.length} came. ${failed}`, `${i} dari ${parts.length} sudah masuk. ${failed}`) : failed, () => isSame() && fetchParts(parts.slice(i), title, isPlaced), help);
	row.gone();
	if (!isPlaced && i) note(i > 1 ? say(`${i} parts are in the media bin`, `${i} bagian sudah di media`) : say("In the media bin", "Sudah di media"));
}

/** Brings in the whole video behind this link, at once: a small copy first. A long one, and a stream, open the window. */
export function takeLink(url, at = null) {
	if (!isShared()) return note(noLinks());
	fetchLink({ url, light: true }, new URL(url).hostname, at, null, true);
}

let shown = null;
/** The stream that was fetched from last: its next moment is often wanted too. */
let running = "";

/** Opens the window, with this link or these words. `at`: the point of the timeline where what is fetched goes. */
export function openLinks(text = "", at = null) {
	if (!isShared()) return note(noLinks());
	shown ??= linksWindow();
	shown(text, at);
}

function linksWindow() {
	const title = make("h2", { id: "links-title" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const field = make("input", { type: "text", id: "links-field", autocomplete: "off", spellcheck: false });
	const seek = make("button", { type: "submit", className: "signed" }, sign("search"));
	const found = make("ul");
	const about = make("div", { className: "about" });
	/** The ways to look for a part, and the list of the one that is open. */
	const ways = make("div", { className: "ways" });
	const parts = make("div", { className: "parts" });
	const choices = make("div", { className: "choices" });
	const line = make("p", { className: "line" });
	line.setAttribute("role", "status");
	const go = make("button", { type: "submit", className: "go" });
	const top = make("form", { className: "top" }, field, seek);
	const rest = make("form", { className: "rest" }, about, ways, parts, choices, make("footer", {}, line, go));
	const dialog = make("dialog", { id: "links" }, make("header", {}, title, close), top, found, rest);
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);

	/** Goes up with every look: what an older one finds is not shown. */
	let turn = 0;
	/** The link that was looked at, and where what is fetched goes. */
	let link = null;
	let at = null;
	/** The rows of the parts, and what asks again what a stream can give. */
	let rows = null;
	let again = null;
	/** The text that is looked at now, until the answer is there. */
	let looked = null;

	const shut = () => {
		turn++;
		clearInterval(again);
		dialog.close();
		document.getElementById("surface").focus({ preventScroll: true });
		setTimeout(wake);
	};
	const clear = () => {
		link = null;
		rows = null;
		clearInterval(again);
		found.replaceChildren();
		about.replaceChildren();
		ways.replaceChildren();
		parts.replaceChildren();
		choices.replaceChildren();
		go.hidden = true;
		line.textContent = "";
	};

	/** `moves`: whether the focus goes to what it finds. */
	async function look(moves = true) {
		const text = field.value.trim();
		const url = linkIn(text);
		clear();
		if (!text) return;
		const mine = ++turn;
		const goesOn = () => mine === turn;
		looked = text;
		line.textContent = say("Looking", "Sedang dicari");
		try {
			const got = await askMedia(url ? { do: "link", url, person: true } : { do: "search", query: text, person: true }, { goesOn, tell() {} });
			if (!goesOn() || !got) return;
			looked = null;
			line.textContent = "";
			if (url) offer(url, got, moves);
			else list(got.finding?.results ?? []);
		} catch (error) {
			if (!goesOn()) return;
			looked = null;
			line.replaceChildren(reasonOf(error), ...helpFor(error));
		}
	}

	// Who writes on means something else, and the focus must not go from under their keys to a button.
	field.addEventListener("input", () => {
		if (looked === null || field.value.trim() === looked) return;
		turn++;
		looked = null;
		line.textContent = "";
	});

	function list(videos) {
		if (!videos.length) line.textContent = say("Nothing found", "Tidak ketemu");
		found.replaceChildren(
			...videos.map(({ url, name, by, seconds }) => {
				const side = [by, seconds > 0 && clock(seconds)].filter(Boolean).join(" · ");
				const button = make("button", { type: "button" }, make("span", { className: "label", textContent: name }), make("span", { className: "side", textContent: side }));
				button.addEventListener("click", () => {
					field.value = url;
					look();
				});
				return make("li", {}, button);
			}),
		);
		found.querySelector("button")?.focus();
	}

	const radio = (value, name, checked) => {
		const button = make("input", { type: "radio", name: "what", value, checked });
		return make("label", {}, button, make("span", { className: "label", textContent: name }));
	};
	const box = (name, text, checked) => make("label", {}, make("input", { type: "checkbox", name, checked }), make("span", { className: "label", textContent: text }));
	const quiet = (text) => make("span", { className: "quiet", textContent: text });
	const isTicked = (name) => rest.querySelector(`[name="${name}"]`)?.checked;
	/** The second of the running stream that is now, as far as it is known. */
	const now = () => link.to + (Date.now() - link.seen) / 1000;
	const canGive = () => say(`${clock(link.from)} to ${clock(now())} can be fetched now`, `Yang bisa diambil sekarang ${clock(link.from)} sampai ${clock(now())}`);

	/** What can be fetched of it. */
	function offer(url, got, moves) {
		const { title, by, picture, duration = 0, live, from, to, long = 0, captions, chat, hears } = got;
		link = { url, title: title || url, live, duration, from, to, seen: Date.now() };
		if (!live && url === running) running = "";
		const text = make("p", {}, make("strong", { textContent: link.title }), ` ${[by, live ? say("live now", "sedang live") : duration > 0 && clock(duration)].filter(Boolean).join(" · ")}`);
		if (picture) {
			const shows = make("img", { src: picture, alt: "", referrerPolicy: "no-referrer" });
			shows.addEventListener("error", () => shows.remove());
			about.append(shows);
		}
		about.append(text);
		const isTimed = !live || to !== undefined;
		const whole = !live && duration <= LONGEST;
		const moment = momentIn(url);
		if (live) choices.append(lasts(long));
		if (whole) choices.append(make("div", {}, radio("all", say("All of it", "Semuanya"), moment === null)));
		if (isTimed) {
			const name = say("A part", "Sebagian");
			const part = live ? quiet(name) : radio("part", name, !whole || moment !== null);
			// Who sets a time means the part.
			rows = partRows(part, () => {
				const button = part.querySelector("input");
				if (button) button.checked = true;
			});
			choices.append(rows.box);
			const start = moment !== null && !(duration && moment >= duration) ? moment : 0;
			if (live) rows.add();
			else rows.add(start, Math.min(start + PART, duration || Infinity));
		}
		if (live && isTimed) {
			const gives = make("p", { className: "quiet", textContent: canGive() });
			choices.append(gives);
			again = setInterval(async () => {
				const mine = turn;
				const next = await askMedia({ do: "link", url, person: true }, { goesOn: () => mine === turn, tell() {} }).catch(() => null);
				if (mine !== turn || !next) return;
				if (!next.live) return isOver(url, next);
				if (!(next.to > 0)) return;
				Object.assign(link, { from: next.from, to: next.to, seen: Date.now() });
				gives.textContent = canGive();
			}, AGAIN);
		}
		choices.append(make("div", { className: "boxes" }, box("sound", say("Sound only", "Suaranya saja"), false), box("placed", say("Put on the timeline", "Taruh di timeline"), at !== null)));
		if (!live && !whole) line.textContent = say("30 minutes at most", "Paling lama 30 menit");
		if (captions) ways.append(way(say("Read what is said", "Baca yang diucapkan"), { do: "said", url, person: true }, ({ said }) => saidList(said, takePart)));
		else if (hears && isTimed) listens();
		else if (isTimed) ways.append(quiet(`${live ? "" : say("No captions. ", "Tidak ada caption. ")}${say("To read what is said, add a key for captions.", "Untuk membaca yang diucapkan, tambah kunci untuk caption.")}`), toSetup());
		if (chat) ways.append(way(say("Busiest chat moments", "Momen chat teramai"), { do: "chat", url, person: true }, ({ busy }) => chatList(busy, takePart)));
		go.hidden = !isTimed;
		if (moves) (live ? choices.querySelector("button") : go).focus();
	}

	/** The stream ended while the window is open: its video is offered, with the parts that were filled in. */
	function isOver(url, got) {
		const moves = rest.contains(document.activeElement);
		const ticked = ["sound", "placed"].filter(isTicked);
		let had = [];
		try {
			had = rows.all();
		} catch {
			// None is filled in, or not rightly.
		}
		turn++;
		clear();
		offer(url, got, moves);
		for (const name of ["sound", "placed"]) rest.querySelector(`[name="${name}"]`).checked = ticked.includes(name);
		for (const [i, [from, to]] of had.entries()) {
			if (i) rows.add(from, to);
			else takePart(from, to);
		}
		line.textContent = [isOverNow(), line.textContent].filter(Boolean).join(". ");
	}

	/** The end of a stream that runs, fetched with one press. */
	function lasts(long) {
		const named = (seconds) => (seconds < 60 ? say(`${seconds} s`, `${seconds} detik`) : say(`${seconds / 60} min`, `${seconds / 60} menit`));
		const all = LASTS.filter((seconds) => seconds <= long);
		const buttons = (all.length ? all : [Math.max(1, Math.floor(long))]).map((seconds) => {
			const button = make("button", { type: "button", textContent: named(seconds), ariaLabel: say(`The last ${named(seconds)}`, `${named(seconds)} terakhir`) });
			button.addEventListener("click", () => {
				const { url, from, to } = link;
				// The seconds before the press, also when it is tried again later, as far as the site still has them (`near`). A stream that does not say when it began has none
				// that can be named: there each press is told apart.
				const end = Math.floor(now());
				fetchAll([to === undefined ? { url, last: seconds, press: Date.now() } : { url, start: Math.max(from, end - seconds), end, near: true }]);
			});
			return button;
		});
		return make("div", { className: "lasts" }, quiet(say("The last", "Terakhir")), ...buttons);
	}

	/**
	 * Nobody wrote down what is said, and the person gave a key for a service that hears: some minutes at a time, and then
	 * those before and after them.
	 */
	function listens() {
		const { live, duration } = link;
		const end = () => (live ? now() : duration || Infinity);
		const begin = () => (live ? link.from : 0);
		/** From where to where it was listened to. */
		let heard = null;
		let stops = null;
		const button = (text, pressed) => {
			const made = make("button", { type: "button", textContent: text });
			made.addEventListener("click", pressed);
			return made;
		};
		const first = button(live ? say("Read the last 10 min", "Baca 10 menit terakhir") : say("Read what is said", "Baca yang diucapkan"), () => {
			if (live) return read(Math.max(begin(), end() - HEARS), end(), end());
			// The part that is filled in, when it is longer, and else what comes after its beginning.
			let part = [0, 0];
			try {
				if (isPart()) [part] = rows.all();
			} catch {
				// What is wrong with it is said when it is fetched.
			}
			read(part[0], Math.min(end(), Math.max(part[1], part[0] + HEARS)), part[0]);
		});
		const back = button(say("10 min earlier", "10 menit sebelumnya"), () => read(Math.max(begin(), heard[0] - HEARS), heard[1], heard[0]));
		const on = button(live ? say("Up to now", "Sampai sekarang") : say("10 min later", "10 menit sesudahnya"), () => read(heard[0], live ? end() : Math.min(end(), heard[1] + HEARS), heard[1]));
		const stop = button(say("Stop", "Berhenti"), () => stops());
		const draw = () => {
			first.hidden = !!heard || !!stops;
			const long = heard ? heard[1] - heard[0] : 0;
			back.hidden = !heard || !!stops || heard[0] <= begin() || long >= MOST_HEARD;
			on.hidden = !heard || !!stops || (!live && (heard[1] >= end() || long >= MOST_HEARD));
			stop.hidden = !stops;
		};
		async function read(from, to, shows) {
			[from, to] = [Math.floor(Math.max(from, to - MOST_HEARD)), live ? Math.floor(to) : Math.ceil(to)];
			const mine = turn;
			let isStopped = false;
			const goesOn = () => mine === turn && !isStopped;
			const fields = { do: "said", url: link.url, person: true, from, to };
			stops = () => {
				isStopped = true;
				stops = null;
				line.textContent = "";
				draw();
				(heard ? back : first).focus();
			};
			draw();
			stop.focus();
			const tell = ({ part } = {}) => goesOn() && (line.textContent = `${say("Listening", "Sedang didengarkan")}${part > 0 ? ` ${Math.floor(part * 100)}%` : ""}`);
			tell();
			try {
				const got = await askMedia(fields, { goesOn, tell });
				if (!goesOn() || !got) return;
				heard = [from, to];
				stops = null;
				line.textContent = say(`Read from ${clock(from)} to ${clock(to)}`, `Terbaca ${clock(from)} sampai ${clock(to)}`);
				parts.replaceChildren(...saidList(got.said, takePart, shows));
				draw();
				parts.querySelector("input")?.focus();
			} catch (error) {
				if (!goesOn()) return void askMedia({ ...fields, stop: true }).catch(() => {});
				stops = null;
				draw();
				line.textContent = reasonOf(error);
			}
		}
		draw();
		ways.append(first, back, on, stop);
	}

	/** A button that asks the server for something to pick the part by, and shows the list that `made` makes of the answer. A second press puts it away. */
	function way(name, fields, made) {
		const button = make("button", { type: "button", textContent: name, ariaExpanded: "false" });
		button.addEventListener("click", async () => {
			const opens = button.ariaExpanded !== "true";
			for (const one of ways.querySelectorAll("button")) one.ariaExpanded = String(one === button && opens);
			parts.replaceChildren();
			line.textContent = "";
			if (!opens) return;
			const mine = turn;
			const goesOn = () => mine === turn && button.ariaExpanded === "true";
			line.textContent = say("Reading", "Sedang dibaca");
			try {
				const got = await askMedia(fields, { goesOn, tell() {} });
				if (!goesOn() || !got) return;
				line.textContent = "";
				parts.replaceChildren(...made(got));
				parts.querySelector("input, button")?.focus();
			} catch (error) {
				if (!goesOn()) return;
				button.ariaExpanded = "false";
				line.textContent = reasonOf(error);
			}
		});
		return button;
	}

	/** Whether parts are meant, and not all of it. */
	const isPart = () => link.live || rest.querySelector('[name="what"]:checked')?.value === "part";

	/** Fills in a part from one second to another, as far as there is something. */
	function takePart(from, to) {
		const [begin, end] = link.live ? [link.from, now()] : [0, link.duration || Infinity];
		line.textContent = rows.take(Math.max(begin, from), Math.min(end, to)) ?? "";
	}

	/** What is asked of `media.fetch` for what was chosen, a message for each part, or an Error that says what is wrong. */
	function chosen() {
		const { url, live, duration } = link;
		// A small copy comes first, so that it can be used at once.
		if (!isPart()) return [isTicked("sound") ? { url } : { url, light: true }];
		return rows.all().map(([start, end]) => {
			if (duration && start >= duration) throw Error(say(`It is ${clock(duration)} long`, `Panjangnya ${clock(duration)}`));
			if (live && (start < link.from - 1 || end > now() + 1)) throw Error(canGive());
			return { url, start, end };
		});
	}

	/** Fetches these, and closes the window. */
	function fetchAll(all) {
		const { title, url, live } = link;
		const isPlaced = isTicked("placed");
		if (isTicked("sound")) for (const fields of all) fields.audio = true;
		if (live) running = url;
		shut();
		if (all.length === 1 && (at || !isPlaced)) fetchLink(all[0], title, isPlaced ? at : null);
		else fetchParts(all, title, isPlaced);
	}

	top.addEventListener("submit", (event) => {
		event.preventDefault();
		look();
	});
	// A link that is pasted is looked at by itself.
	field.addEventListener("paste", () => setTimeout(() => linkIn(field.value) && look()));
	rest.addEventListener("submit", (event) => {
		event.preventDefault();
		// Enter in a field presses the button, also one that is not there: a stream that names no seconds has no parts.
		if (!link || go.hidden) return;
		try {
			fetchAll(chosen());
		} catch (error) {
			line.textContent = error.message;
		}
	});
	close.addEventListener("click", shut);
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});

	return (text, point) => {
		at = point;
		title.textContent = say("From a link", "Dari link");
		close.ariaLabel = say("Close", "Tutup");
		field.placeholder = say("A link, or words to look for", "Link, atau kata yang dicari");
		field.ariaLabel = field.placeholder;
		seek.ariaLabel = say("Look", "Cari");
		go.textContent = say("Fetch", "Ambil");
		clear();
		const isMeant = !!text;
		if (!text) text = running;
		field.value = text;
		if (!dialog.open) dialog.showModal();
		field.focus();
		field.select();
		// The stream from last is only an offer: who opens the window to write goes on writing.
		if (text) look(isMeant);
	};
}

// Pasting ------------------------------------------------------------------------------------------

/** The key for pasting that was pressed: `clips()` pastes clips, unless the browser says that a link was copied. */
let waits = null;
/** How long the browser takes to say it, in milliseconds. */
const SAYS = 30;

const pasteClips = () => {
	const now = waits;
	waits = null;
	if (!now) return;
	clearTimeout(now.timer);
	now.clips();
};

/** Waits for the browser to say what is in the clipboard. */
export function pasteKey(clips) {
	pasteClips();
	waits = { clips, timer: setTimeout(pasteClips, SAYS) };
}

/** Hears what was pasted outside of the fields: a link, a picture out of a page, or files, which `putFiles` takes. */
export function hearPaste(putFiles) {
	window.addEventListener("paste", (event) => {
		// By the menu of the browser, or over another window of the page, where the key is not one of the editor.
		if (!waits && typesIn(event.target)) return;
		const { files = [], picture, instead, link } = event.clipboardData ? draggedIn(event.clipboardData) : {};
		const isLink = (picture || link) && (isShared() || keptHere());
		// Files only by the key of the editor: over another window of the page they are not meant for the timeline.
		if (!isLink && !(files.length && waits)) return pasteClips();
		clearTimeout(waits?.timer);
		waits = null;
		event.preventDefault();
		if (files.length) putFiles(files, ...AT_PLAYHEAD);
		else if (picture) bringPicture(picture, AT_PLAYHEAD, instead);
		else takeLink(link, AT_PLAYHEAD);
	});
}

/** Clips were copied after it, so a link in the clipboard is not what is pasted next. */
export const clipsCopied = () => navigator.clipboard?.writeText("").catch(() => {});
