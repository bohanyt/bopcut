// Videos from links and by words (media/link.blood; the server fetches, server/links.js). The window asks what a link is
// and lets the person choose all of it, a part, or the last minutes of a stream that still runs. What is on its way
// stands at the edge, and goes on when the window is closed.
import { corner } from "./aside.js";
import { report, send, wake } from "./bridge.js";
import { takeTicket } from "./bin.js";
import { draggedIn, linkIn } from "./drop-parse.js";
import { chatList, clock, saidList } from "./link-parts.js";
import { typesIn } from "./keys.js";
import { media } from "./media.js";
import { askMedia, isShared, keptHere, takeIn } from "./projects.js";
import { sign } from "./signs.js";
import { onlyInstalled, say, sizeOf } from "./words.js";

/** The longest part that is fetched at once, in seconds (LONGEST in media/link.blood). */
const LONGEST = 1800;
/** A part begins this long, and the end of a stream. */
const PART = 30;
const LAST = 5;

const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Only a server fetches what is behind a link. */
const noLinks = () => (keptHere() ? onlyInstalled("Links work", "Link") : say("Links need a project on the server.", "Link cuma bisa untuk proyek di server."));

/** Seconds as a person writes them: "95", "1:35", "1:02:03", "1h2m3s". Null for anything else. */
function secondsIn(text) {
	const plain = text.trim().toLowerCase().replace(",", ".");
	if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(plain)) return plain.split(":").reduce((sum, one) => sum * 60 + Number(one), 0);
	const [, h = 0, m = 0, s = 0] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/.exec(plain) ?? [];
	return plain && /^[\dhms.]+$/.test(plain) && (h || m || s) ? h * 3600 + m * 60 + Number(s) : null;
}

/** The moment a link was copied at, as `t=1m35s`. */
const momentIn = (link) => secondsIn(/[?&#](?:t|start)=([^&#]+)/.exec(link)?.[1] ?? "");

/** What failed, for the person: the server's reason, or that nobody answered. */
const reasonOf = (error) => (error.refused || error.name !== "TypeError" ? error.message : say("The server can't be reached.", "Server tidak bisa dihubungi."));

/** For `at`: where the playhead is when it is asked. */
export const AT_PLAYHEAD = [-1, -1];

/** Brings in the picture at this address. `at` as below; `instead`: a file that is taken when it can't be fetched. */
export function bringPicture(url, at = null, instead = null) {
	if (!isShared()) return note(noLinks());
	fetchLink({ do: "add", url }, new URL(url).hostname, at, instead);
}

/**
 * Fetches what was chosen, with a line at the edge that says how far it is and stops it. `at` is the point of the
 * timeline where it goes when it is there. `isWhole`: all of a video nobody has looked at yet. When that can't be, the
 * window asks for a part.
 */
async function fetchLink(fields, title, at, instead = null, isWhole = false) {
	const project = report()?.opened;
	const isSame = () => report()?.opened === project;
	const label = make("span", { className: "label", textContent: title });
	const far = make("span", { className: "side" });
	const stop = make("button", { type: "button", className: "signed", ariaLabel: `${say("Stop", "Berhenti")}: ${title}` }, sign("close"));
	const line = make("i");
	const row = make("section", { className: "coming", ariaLabel: title }, label, far, stop, line);
	corner().append(row);
	const ticket = at && takeTicket();
	if (at) send({ kind: "dropped", ticket, name: title, x: at[0], y: at[1], drop: 0 });
	const missed = (why) => at && isSame() && send({ kind: "failed", ticket, why });

	let stopped = false;
	stop.addEventListener("click", () => {
		if (stopped) return;
		stopped = true;
		row.remove();
	});
	try {
		if (isWhole) {
			far.textContent = say("Looking", "Sedang dicari");
			const about = await askMedia({ do: "link", url: fields.url, person: true }, { goesOn: () => !stopped, tell() {} });
			if (about && !stopped && isSame() && (about.live || about.duration > LONGEST)) {
				row.remove();
				missed("");
				return openLinks(fields.url, at);
			}
			if (stopped || !isSame()) {
				missed(say("it was stopped", "dihentikan"));
				return row.remove();
			}
			if (about?.title) {
				title = about.title;
				label.textContent = title;
				row.ariaLabel = title;
				stop.ariaLabel = `${say("Stop", "Berhenti")}: ${title}`;
			}
			far.textContent = "";
		}
		const got = await askMedia(
			{ do: "fetch", ...fields },
			{
				goesOn: () => !stopped,
				tell({ part, bytes }) {
					far.textContent = part > 0 ? `${Math.floor(part * 100)}%` : bytes > 0 ? sizeOf(bytes) : "";
					line.style.width = `${Math.round((part ?? 0) * 100)}%`;
				},
			},
		).catch(async (error) => {
			const taken = instead && !stopped && isSame() ? await takeIn(instead) : null;
			if (!taken) throw error;
			return { media: taken.info.id };
		});
		row.remove();
		const file = got && isSame() ? media.get(got.media) : null;
		if (at && file && !stopped) send({ kind: "opened", ticket, what: file.what, media: file.info });
		else if (at) missed(say("it was stopped", "dihentikan"));
		else if (file) note(say(`In the media bin: ${file.info.name}`, `Sudah di media: ${file.info.name}`));
	} catch (error) {
		if (stopped) {
			missed(say("it was stopped", "dihentikan"));
			// Asked only now: an ask that was still on its way would have begun it again. The answer is that it is over.
			if (isSame() && !fields.do) await askMedia({ do: "fetch", ...fields, stop: true }).catch(() => {});
			return;
		}
		if (!isSame()) return row.remove();
		const why = reasonOf(error);
		missed(why);
		// It stays until the person has read it.
		stopped = true;
		row.classList.add("failed");
		row.setAttribute("role", "alert");
		line.remove();
		far.textContent = why;
		stop.ariaLabel = `${say("Close", "Tutup")}: ${title}`;
		stop.addEventListener("click", () => row.remove());
	}
}

/** Brings in the whole video behind this link, at once: a small copy first. A long one, and a stream, open the window. */
export function takeLink(url, at = null) {
	if (!isShared()) return note(noLinks());
	fetchLink({ url, light: true }, new URL(url).hostname, at, null, true);
}

let shown = null;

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
	const about = make("p", { className: "about" });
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

	const shut = () => {
		turn++;
		dialog.close();
		document.getElementById("surface").focus({ preventScroll: true });
		setTimeout(wake);
	};
	const clear = () => {
		link = null;
		found.replaceChildren();
		about.replaceChildren();
		ways.replaceChildren();
		parts.replaceChildren();
		choices.replaceChildren();
		go.hidden = true;
		line.textContent = "";
	};

	async function look() {
		const text = field.value.trim();
		const url = linkIn(text);
		clear();
		if (!text) return;
		const mine = ++turn;
		const goesOn = () => mine === turn;
		line.textContent = say("Looking", "Sedang dicari");
		try {
			const got = await askMedia(url ? { do: "link", url, person: true } : { do: "search", query: text, person: true }, { goesOn, tell() {} });
			if (!goesOn() || !got) return;
			line.textContent = "";
			if (url) offer(url, got);
			else list(got.finding?.results ?? []);
		} catch (error) {
			if (goesOn()) line.textContent = reasonOf(error);
		}
	}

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

	const time = (key, name, seconds) => make("input", { type: "text", name: key, value: clock(seconds), ariaLabel: name, autocomplete: "off" });
	const radio = (value, name, checked) => {
		const button = make("input", { type: "radio", name: "what", value, checked });
		return make("label", {}, button, make("span", { className: "label", textContent: name }));
	};

	/** What can be fetched of it. */
	function offer(url, { title, by, duration = 0, live, long, captions, chat }) {
		link = { url, title: title || url, live, duration };
		about.replaceChildren(make("strong", { textContent: link.title }), ` ${[by, live ? say("live now", "sedang live") : duration > 0 && clock(duration)].filter(Boolean).join(" · ")}`);
		if (live) {
			const most = Math.max(1, Math.floor(Math.min(LONGEST, long || LONGEST) / 60));
			const minutes = make("input", { type: "number", name: "last", min: 1, max: most, step: "any", value: Math.min(LAST, most), ariaLabel: say("Minutes", "Menit") });
			choices.replaceChildren(make("div", {}, say("The last", "Terakhir"), minutes, say("minutes", "menit")));
		} else {
			const whole = duration <= LONGEST;
			const moment = momentIn(url);
			const from = moment !== null && !(duration && moment >= duration) ? moment : 0;
			const part = radio("part", say("A part", "Sebagian"), !whole || moment !== null);
			const times = make("div", {}, part, time("from", say("From", "Dari"), from), "–", time("to", say("To", "Sampai"), Math.min(from + PART, duration || Infinity)));
			// Who sets a time means the part.
			times.addEventListener("input", (event) => {
				if (event.target.type === "text") times.querySelector("[type=radio]").checked = true;
			});
			choices.replaceChildren(...(whole ? [make("div", {}, radio("all", say("All of it", "Semuanya"), moment === null))] : []), times);
			if (!whole) line.textContent = say("30 minutes at most", "Paling lama 30 menit");
			ways.append(
				captions
					? way(say("Read what is said", "Baca yang diucapkan"), { do: "said", url, person: true }, ({ said }) => saidList(said, takePart))
					: make("span", { className: "quiet", textContent: say("This video has no captions to read", "Video ini tidak punya caption untuk dibaca") }),
			);
			if (chat) ways.append(way(say("Busiest chat moments", "Momen chat teramai"), { do: "chat", url, person: true }, ({ busy }) => chatList(busy, takePart)));
		}
		go.hidden = false;
		go.focus();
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

	/** Fills in the part from one second to another. */
	function takePart(from, to) {
		const { duration } = link;
		const one = (name) => rest.elements[name];
		one("from").value = clock(Math.max(0, from));
		one("to").value = clock(Math.min(Math.ceil(to), duration || Infinity));
		one("what").value = "part";
		line.textContent = to - from > LONGEST ? say("30 minutes at most", "Paling lama 30 menit") : "";
	}

	/** The fields of `media.fetch` for what was chosen, or an Error that says what is wrong. */
	function chosen() {
		const one = (name) => rest.elements[name];
		const { url, live, duration } = link;
		if (live) {
			const { value, max } = one("last");
			if (!(Number(value) > 0 && Number(value) <= Number(max))) throw Error(say(`1 to ${max} minutes`, `1 sampai ${max} menit`));
			return { url, last: Math.max(1, Math.round(Number(value) * 60)) };
		}
		// A small copy comes first, so that it can be used at once.
		if (one("what").value !== "part") return { url, light: true };
		const [start, end] = [secondsIn(one("from").value), secondsIn(one("to").value)];
		if (start === null || end === null) throw Error(say("A time is written 1:35", "Waktu ditulis 1:35"));
		if (duration && start >= duration) throw Error(say(`It is ${clock(duration)} long`, `Panjangnya ${clock(duration)}`));
		if (end <= start) throw Error(say("The end comes after the start", "Akhirnya harus setelah awalnya"));
		if (end - start > LONGEST) throw Error(say("30 minutes at most", "Paling lama 30 menit"));
		return { url, start, end };
	}

	top.addEventListener("submit", (event) => {
		event.preventDefault();
		look();
	});
	// A link that is pasted is looked at by itself.
	field.addEventListener("paste", () => setTimeout(() => linkIn(field.value) && look()));
	rest.addEventListener("submit", (event) => {
		event.preventDefault();
		if (!link) return;
		try {
			const fields = chosen();
			const { title } = link;
			shut();
			fetchLink(fields, title, at);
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
		field.value = text;
		if (!dialog.open) dialog.showModal();
		field.focus();
		if (text) look();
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
