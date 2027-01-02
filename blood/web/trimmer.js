// A video or sound of the bin, opened to pick the part of it that goes on the timeline: over the preview, with In and
// Out, and beside it the words that are said in it, to read, to search and to find moments in. It stays open for the
// next part.
import { onFrame, projectHost, projectText, report, send, wake } from "./bridge.js";
import { newDrop, placeFile } from "./bin.js";
import { pictures } from "./draw/pictures.js";
import { copy } from "./finding.js";
import { bringFromFolder, isInFolder } from "./folders.js";
import { toolOf } from "./keys.js";
import { lightOf, media, SECOND } from "./media.js";
import { canHear, hearFile } from "./needs.js";
import { givenBy, openId, post, sharedSeat } from "./projects.js";
import { sign } from "./signs.js";
import { boxAround, openOver, putAt, standOver, takeOver, underPreview } from "./stand.js";
import { drawWave, waveOf } from "./waves.js";
import { say, titleOf } from "./words.js";

/** A line of the words ends after so many, or before a pause of so many seconds. */
const [LONGEST, PAUSE] = [14, 0.7];
/** A quiet between lines of words, if it lasts this long, is a line of its own. */
const SILENCE = 3;
/** A recording this long, in seconds, is opened before it is placed: a part of it is what is wanted most often. */
const LONG = 300;
/** The strip shows this many seconds at least. */
const CLOSEST = 4;
/** This near to an end of the part, in points, the pointer takes hold of it. */
const NEAR = 7;
/** And a finger. */
const NEAR_FINGER = 24;
/** How long the page waits after typing before it asks the server for other spellings. */
const SEARCH_WAIT = 300;
/** And before it asks for the words once more, when they did not come. */
const ASK_AGAIN = 3000;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const note = (text) => send({ kind: "note", text });
const clamp = (value, least, most) => Math.min(Math.max(value, least), most);
const clock = (seconds) => {
	const tenths = Math.floor(seconds * 10 + 1e-6);
	const [h, m, s] = [Math.floor(tenths / 36000), Math.floor(tenths / 600) % 60, (tenths % 600) / 10];
	return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${s.toFixed(1).padStart(4, "0")}`;
};
const textOf = (value) => (typeof value === "string" ? value : value ? new TextDecoder().decode(value) : "");

const quietLine = (seconds) => {
	const n = Math.round(seconds);
	return say(`${n} s quiet`, `${n} dtk hening`);
};

/** The part of every file that was open, while the page lives. */
const kept = new Map();
/** What is open, all in seconds; `view` is what the strip shows. */
let now = null;
let screen = null;
let made = null;
let searchWait = null;
let searchAsk = 0;

function build() {
	const video = make("video", { playsInline: true, preload: "auto" });
	const title = make("h2");
	const button = (name, does, className = "") => {
		const one = make("button", { type: "button", className });
		one.dataset.does = name;
		one.addEventListener("click", (event) => {
			does();
			// A press with the pointer leaves the keys with the window.
			if (event.detail > 0 && now) box.focus({ preventScroll: true });
		});
		return one;
	};
	const close = button("close", shut, "signed");
	close.append(sign("close"));
	const play = button("play", playOrPause, "signed");
	const time = make("span", { className: "time" });
	const length = make("span", { className: "time" });
	const [markIn, markOut] = [button("in", () => mark("from")), button("out", () => mark("to"))];
	const keep = button("keep", keepPart);
	const get = button("words", () => hearFile(now.id));
	const addAll = button("all", () => place(true));
	const add = button("add", place, "go");
	for (const one of [addAll, add]) one.dataset.once = "";
	// Over the picture: in the row below it would push the strip away from under the pointer that marks a part.
	const picture = make("div", { className: "picture" }, video, addAll);
	const strip = make("canvas");
	const [before, after] = [make("i", { className: "off" }), make("i", { className: "off" })];
	const part = make("i", { className: "part" });
	const head = make("i", { className: "head" });
	const bar = make("div", { className: "strip", role: "slider", tabIndex: 0 }, strip, before, after, part, head);
	const box = make(
		"section",
		{ id: "trimmer", tabIndex: -1, hidden: true },
		make("header", {}, title, get, keep, close),
		picture,
		bar,
		make("footer", {}, play, time, make("span", { className: "space" }), markIn, markOut, length, add),
	);
	const search = make("input", { type: "search", dir: "auto", autocomplete: "off", spellcheck: false });
	const lines = make("div", { className: "lines" });
	/** In place of the words while there are none. */
	const why = make("div", { className: "why" });
	const getHere = button("words", () => hearFile(now.id), "go");
	const none = make("div", { className: "none" }, why, getHere);
	const ask = button("ask", () => copy(requestFor(now)));
	const words = make("section", { id: "trimmer-words", hidden: true }, search, none, lines, ask);
	document.body.append(box, words);
	const seek = (event) => goTo(secondAt(event));

	let held = null;
	bar.addEventListener("pointerdown", (event) => {
		if (event.button) return;
		const x = event.clientX - bar.getBoundingClientRect().left;
		const near = ["from", "to"].map((end) => [end, Math.abs(x - xOf(now[end]))]).sort(([, a], [, b]) => a - b)[0];
		held = near[1] <= (event.pointerType === "touch" ? NEAR_FINGER : NEAR) ? near[0] : "head";
		bar.setPointerCapture(event.pointerId);
		// The picture shows the end that is held, and I and O mark what is seen.
		if (held === "head") seek(event);
		else goTo(now[held]);
	});
	bar.addEventListener("pointermove", (event) => {
		const x = event.clientX - bar.getBoundingClientRect().left;
		if (!held) {
			bar.style.cursor = ["from", "to"].some((end) => Math.abs(x - xOf(now[end])) <= NEAR) ? "ew-resize" : "";
			return;
		}
		if (held === "head") return seek(event);
		dragEnd(held, secondAt(event));
		goTo(now[held]);
	});
	bar.addEventListener("lostpointercapture", () => (held = null));
	// The wheel looks closer at the place under it, and to the side it goes along.
	bar.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			const [from, to] = now.view;
			const wide = to - from;
			if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
				const by = ((event.deltaX || event.deltaY) / bar.clientWidth) * wide;
				const start = clamp(from + by, 0, now.length - wide);
				now.view = [start, start + wide];
			} else {
				const at = secondAt(event);
				const next = clamp(wide * 1.0015 ** event.deltaY, Math.min(CLOSEST, now.length), now.length);
				const start = clamp(at - ((at - from) / wide) * next, 0, now.length - next);
				now.view = [start, start + next];
			}
			draw();
		},
		{ passive: false },
	);

	let first = null;
	let shiftDown = false;
	const wordAt = (event) => document.elementFromPoint(event.clientX, event.clientY)?.closest("#trimmer-words span[data-at]");
	const lineAt = (event) => document.elementFromPoint(event.clientX, event.clientY)?.closest("#trimmer-words p[data-second]");
	lines.addEventListener("pointerdown", (event) => {
		if (event.button) return;
		const word = wordAt(event);
		const line = !word && lineAt(event);
		if (!word && !line) return;
		shiftDown = event.shiftKey;
		if (word) first = Number(word.dataset.at);
		else {
			first = null;
			lines.dataset.second = line.dataset.second;
		}
		lines.setPointerCapture(event.pointerId);
	});
	lines.addEventListener("pointermove", (event) => {
		if (first === null || shiftDown) return;
		const word = wordAt(event);
		if (!word || (Number(word.dataset.at) === first && !lines.dataset.picks)) return;
		// From one word to another: that is the part.
		lines.dataset.picks = "yes";
		const [a, b] = [first, Number(word.dataset.at)].sort((x, y) => x - y);
		now.from = clamp(now.words[a][1], 0, now.length);
		now.to = clamp(now.words[b][2], now.from + frame(), now.length);
		draw();
	});
	lines.addEventListener("lostpointercapture", () => {
		if (!now) return;
		if (lines.dataset.second) {
			goTo(Number(lines.dataset.second));
			delete lines.dataset.second;
		} else if (first !== null) {
			if (shiftDown) growToWord(first);
			else if (lines.dataset.picks) goTo(now.from);
			else {
				now.lastWord = first;
				goTo(now.words[first][1]);
			}
			delete lines.dataset.picks;
		}
		first = null;
		shiftDown = false;
		box.focus({ preventScroll: true });
	});
	search.addEventListener("input", () => {
		if (now) applySearch();
	});

	video.addEventListener("timeupdate", follow);
	video.addEventListener("play", tick);
	for (const kind of ["pause", "seeked", "loadeddata"]) video.addEventListener(kind, draw);
	video.addEventListener("error", () => {
		if (now) picture.dataset.why = say("The browser can't play this file.", "Browser tidak bisa memutar file ini.");
	});
	screen = video;
	return { box, title, close, play, time, length, markIn, markOut, keep, addAll, add, picture, strip, before, after, part, head, bar, words, search, lines, get, none, why, getHere, ask };
}

const frame = () => {
	const { fps } = report() ?? {};
	return 1 / (fps > 0 ? fps : 30);
};
const xOf = (second) => ((second - now.view[0]) / (now.view[1] - now.view[0])) * made.bar.clientWidth;
function secondAt({ clientX }) {
	const { left, width } = made.bar.getBoundingClientRect();
	return clamp(now.view[0] + ((clientX - left) / width) * (now.view[1] - now.view[0]), 0, now.length);
}

/** A message of the package `moments` that reads but does not change the project. */
async function sayMoments(name, fields) {
	const { fields: given, after } = await givenBy(name, fields);
	const answer = (sharedSeat() ?? projectHost()).message(name, given, after);
	if (!answer.ok) throw Error(answer.why);
	return { ...(answer.got ?? {}), text: textOf(answer.text) };
}

/** What a person gives their AI, to have it look for moments in this file. */
function requestFor({ id, file, length }) {
	const project = `"${titleOf(projectName())}" (${openId()})`;
	const [name, long, at] = [file.info.name, clock(Math.round(length)).replace(/\.0$/, ""), `${location.origin}/agent`];
	return say(
		`Find moments in "${name}" (file ${id}, ${long}) of my project ${project} in bopcut. ${at} tells you how. Search what is said and what is loud with moments.search and moments.sounds, and do not read all of it. moments.list shows what I kept and turned down. Send up to 8 more with moments.propose, each 20 to 50 seconds: from where the situation is set up to right after the payoff, with a title and why in English.`,
		`Cari momen di "${name}" (file ${id}, ${long}) di proyekku ${project} di bopcut. Caranya ada di ${at}. Cari yang diucapkan dan yang keras dengan moments.search dan moments.sounds, jangan baca semuanya. moments.list menunjukkan yang sudah kusimpan dan kutolak. Kirim paling banyak 8 lagi dengan moments.propose, masing-masing 20 sampai 50 detik: dari awal situasinya sampai tepat sesudah puncaknya, dengan judul dan alasan dalam bahasa Indonesia.`,
	);
}
const projectName = () => JSON.parse(projectText()).metadata?.name;

/** Shows the words, or why there are none and how to get them, when the person asked to read. */
function drawReading() {
	const { words, search, none, why, getHere, lines, get, ask } = made;
	const there = media.get(now.id);
	// They come stretch by stretch while somebody listens.
	if (there.words && now.asked !== there.words) {
		const mine = now;
		mine.asked = there.words;
		askWords(mine).catch((error) => {
			console.info(`No words: ${error.message}`);
			setTimeout(() => {
				mine.asked = 0;
				wake();
			}, ASK_AGAIN);
		});
	}
	const has = now.words.length > 0;
	const can = there.unheard !== false && !there.silent && canHear();
	get.hidden = !can || (now.reads && !has);
	words.hidden = !has && !now.reads;
	if (words.hidden) return;
	search.hidden = lines.hidden = !has;
	none.hidden = has;
	getHere.hidden = !can || there.words > 0;
	why.textContent = there.words
		? say("Loading the words", "Memuat kata-katanya")
		: can
			? say("Get the words first, to read and search what is said.", "Ambil dulu kata-katanya, supaya bisa dibaca dan dicari.")
			: say("Nothing is said in this file.", "Tidak ada yang bicara di file ini.");
	ask.hidden = !canHear();
}

/** Whether the "+" of this file opens it here. */
export const isLong = (id) => {
	const file = media.get(id);
	return !!file?.url && ["video", "sound"].includes(file.what) && file.info.len / SECOND >= LONG;
};

/** Opens a file of the bin, or one of an opened folder, which comes into the project first. `reads`: to find moments in it. */
export async function openTrimmer(key, { reads = false } = {}) {
	const id = isInFolder(key) ? await bringFromFolder(key) : key;
	const file = media.get(id);
	// One that is made up in the page has nothing to play.
	if (!file?.url || !["video", "sound"].includes(file.what)) return placeFile(id, 0, 0, newDrop());
	made ??= build();
	if (now?.id === id) {
		now.reads ||= reads;
		wake();
		return made.box.focus({ preventScroll: true });
	}
	takeOver(shut);
	leave();
	if (report()?.playing) send({ kind: "pause" });
	const length = file.info.len / SECOND;
	const [from, to] = kept.get(id) ?? [0, length];
	now = { id, file, length, from, to, view: [0, length], words: [], project: report()?.opened, lastWord: null, reads };
	const { box, title, close, markIn, markOut, keep, bar, picture, search, lines, words, get, getHere, ask } = made;
	title.textContent = file.info.name;
	close.ariaLabel = say("Back", "Kembali");
	markIn.textContent = say("In", "Awal");
	markOut.textContent = say("Out", "Akhir");
	keep.textContent = say("Keep for later", "Simpan dulu");
	keep.title = "Shift+Enter";
	get.textContent = getHere.textContent = say("Get words", "Ambil kata");
	ask.textContent = say("Copy request for AI", "Salin permintaan buat AI");
	bar.ariaLabel = say("Time", "Waktu");
	box.ariaLabel = `${say("Pick a part", "Ambil sebagian")}: ${file.info.name}`;
	search.placeholder = search.ariaLabel = say("Find words", "Cari kata");
	search.value = "";
	lines.replaceChildren();
	words.hidden = true;
	delete picture.dataset.why;
	picture.querySelector("svg")?.remove();
	if (file.what === "sound") picture.append(sign("sound"));
	screen.hidden = file.what === "sound";
	screen.src = file.light ? lightOf(file.url) : file.url;
	screen.currentTime = from;
	openOver(box, true);
	stand();
	draw();
	box.focus({ preventScroll: true });
	wake();
}

async function askWords(mine) {
	const { fields } = await givenBy("text.press");
	const said = fields.words?.[mine.id];
	if (now !== mine) return;
	if (!said?.length) throw Error("the server has none of them yet");
	const { lines, search } = made;
	// What was found stays found, and there until it is looked for again.
	const second = (line) => mine.words[Number(line.dataset.first)][1];
	const [picked, shown] = [mine.searchPick && second(mine.searchPick), new Set([...lines.children].filter((line) => line.dataset.first && !line.hidden).map(second))];
	keepPlace(mine, () => {
		fillLines(mine, said);
		if (search.value) applySearch(shown);
		mine.searchPick = picked === null || picked === undefined ? null : lineAt(mine, picked);
	});
	drawReading();
	stand();
	draw();
	await askKept(mine).catch((error) => console.info(`No marks: ${error.message}`));
}

function silenceBetween(words, i) {
	if (i <= 0) return 0;
	const gap = words[i][1] - words[i - 1][2];
	return gap >= SILENCE ? gap : 0;
}

/** The words in lines, with long quiet between them, and the moments that were kept marked. */
function fillLines(mine, said) {
	const spans = [];
	const rows = [];
	let line = null;
	let prevEnd = 0;
	said.forEach(([text, start], i) => {
		const gap = silenceBetween(said, i);
		if (gap && line) {
			line = null;
			const at = prevEnd;
			const quiet = make("p", { className: "silence" }, make("time", { textContent: clock(at).replace(/\.\d$/, "") }), quietLine(gap));
			quiet.dataset.second = String(at);
			rows.push(quiet);
		}
		if (!line || line.count === LONGEST || start - said[i - 1][2] > PAUSE) {
			const row = make("p", {}, make("time", { textContent: clock(start).replace(/\.\d$/, "") }));
			row.dataset.first = String(i);
			line = { count: 0, element: row };
			rows.push(line.element);
		}
		const word = make("span", { textContent: text });
		word.dataset.at = i;
		spans.push(word);
		line.element.append(line.count++ ? " " : "", word);
		prevEnd = said[i][2];
	});
	made.lines.replaceChildren(...rows);
	Object.assign(mine, { words: said, spans, marked: "", said: -1, painted: [], lastWord: null });
}

/** Marks what is kept of this file for later in its words, with the name it has. */
async function askKept(mine) {
	if (!mine.spans) return;
	const { text } = await sayMoments("moments.list", { media: mine.id });
	if (now !== mine) return;
	for (const span of mine.painted) {
		span.classList.remove("kept");
		span.removeAttribute("title");
	}
	mine.painted = [];
	for (const line of text.split("\n")) {
		// "m1 kept rec 62.4-70 (7.6 s) score 3 "Title", scene s: why"
		const [, state, from, to, title] = /^\S+ (\w+) \S+ ([\d.]+)-([\d.]+) \([^)]*\)[^"]*"(.*?)"(?=$|, scene |: )/.exec(line) ?? [];
		if (!title || state === "rejected") continue;
		for (let i = firstAfter(mine.words, Number(from)); i < mine.words.length && mine.words[i][1] < Number(to); i++) {
			mine.spans[i].classList.add("kept");
			mine.spans[i].title = title;
			mine.painted.push(mine.spans[i]);
		}
	}
}

/** The line with the word that is said at this second. */
const lineAt = (mine, second) => mine.spans[firstAfter(mine.words, second)]?.parentElement ?? null;

/** Words can come in before those that are read: the line at the top stays there, whatever `change` does to the others. */
function keepPlace(mine, change) {
	const { lines } = made;
	const top = [...lines.children].find((line) => !line.hidden && line.dataset.first && line.offsetTop + line.offsetHeight > lines.scrollTop);
	const [second, from] = top ? [mine.words[Number(top.dataset.first)][1], lines.scrollTop - top.offsetTop] : [];
	change();
	const again = top && lineAt(mine, second);
	if (again && !again.hidden) lines.scrollTop = again.offsetTop + from;
}

/** The first word that is still said after this second. */
function firstAfter(words, second) {
	let [least, most] = [0, words.length];
	while (least < most) {
		const middle = (least + most) >> 1;
		if (words[middle][2] > second) most = middle;
		else least = middle + 1;
	}
	return least;
}

/** Shift and a press on a word: the nearer end of the part goes there. */
function growToWord(i) {
	const [, start, end] = now.words[i];
	const whole = now.from <= 0 && now.to >= now.length;
	const least = frame();
	if (whole && now.lastWord != null) {
		const [, a, b] = now.words[now.lastWord];
		now.from = clamp(Math.min(a, start), 0, now.length - least);
		now.to = clamp(Math.max(b, end), now.from + least, now.length);
	} else {
		const nearFrom = Math.abs(now.from - start);
		const nearTo = Math.abs(now.to - end);
		if (nearFrom <= nearTo) now.from = clamp(start, 0, Math.max(0, now.to - least));
		else now.to = clamp(end, Math.min(now.from + least, now.length), now.length);
	}
	draw();
}

function partTitle() {
	const { words, from, to } = now;
	if (!words.length) return say(`Part at ${clock(from)}`, `Bagian di ${clock(from)}`);
	const said = words.filter(([, start, end]) => start < to && end > from).map(([text]) => text);
	const line = said.slice(0, 8).join(" ");
	return line || say(`Part at ${clock(from)}`, `Bagian di ${clock(from)}`);
}

async function keepPart() {
	const mine = now;
	try {
		await post("moments.keep", { media: mine.id, from: mine.from, to: mine.to, title: partTitle(), person: true });
		note(say("Kept for later.", "Disimpan dulu."));
		await askKept(mine);
	} catch (error) {
		note(error.message);
	}
}

/** `shown`: the seconds of the lines that were found before, which stay until there is an answer. */
function applySearch(shown = null) {
	const mine = now;
	const wanted = made.search.value.trim().toLowerCase();
	const ask = ++searchAsk;
	clearTimeout(searchWait);
	made.lines.querySelector(".hint")?.remove();
	mine.searchPick = null;
	let any = false;
	for (const line of made.lines.children) {
		line.hidden = !!wanted && (!line.dataset.first || !line.textContent.toLowerCase().includes(wanted));
		any ||= !line.hidden;
	}
	if (!wanted || any || !mine.words.length) return;
	const rows = () => [...made.lines.children].filter((line) => line.dataset.first);
	if (shown) for (const line of rows()) line.hidden = !shown.has(mine.words[Number(line.dataset.first)][1]);
	searchWait = setTimeout(async () => {
		const found = await sayMoments("moments.search", { media: mine.id, query: wanted }).catch(() => null);
		// Another text was typed since, or another file is open.
		if (ask !== searchAsk || now !== mine) return;
		keepPlace(mine, () => showClose(found));
	}, SEARCH_WAIT);

	function showClose(found) {
		for (const line of rows()) line.hidden = true;
		const long = wanted.split(/\s+/).length;
		let isWritten = false;
		for (const row of found?.text.split("\n") ?? []) {
			const from = /^([\d.]+)-[\d.]+ /.exec(row)?.[1];
			const at = from ? firstAfter(mine.words, Number(from)) : mine.words.length;
			if (at === mine.words.length) continue;
			mine.spans[at].parentElement.hidden = false;
			any = true;
			isWritten ||= mine.words.slice(at, at + long).map(([text]) => text).join(" ").toLowerCase().includes(wanted);
		}
		// Words that go on in the next line are written like this all the same.
		if (isWritten) return;
		made.lines.prepend(make("p", { className: "hint" }, any ? say("Nothing is written like this. Close to it:", "Tidak ada yang ditulis begini. Yang mirip:") : say("Nobody says this.", "Tidak ada yang bilang ini.")));
	}
}

/** From one line that is found to the next, and it is heard. */
function jumpSearch(step) {
	const rows = [...made.lines.children].filter((line) => !line.hidden && line.dataset.first);
	if (!rows.length) return;
	const at = rows.indexOf(now.searchPick);
	const line = rows[at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length];
	now.searchPick = line;
	line.scrollIntoView({ block: "nearest" });
	goTo(now.words[Number(line.dataset.first)][1]);
	screen.play().catch(() => {});
}

function leave() {
	if (!now) return;
	kept.set(now.id, [now.from, now.to]);
	now = null;
	screen.pause();
	screen.removeAttribute("src");
	screen.load();
}

function shut() {
	if (!now) return;
	const had = made.box.contains(document.activeElement) || made.words.contains(document.activeElement);
	leave();
	openOver(made.box, false);
	made.words.hidden = true;
	if (had) document.getElementById("surface").focus({ preventScroll: true });
	wake();
}

/** Whether all of the file is between the marks. */
const isWhole = () => now.from <= 0 && now.to >= now.length;

/** Puts the part on the timeline, or `all` of the file. */
function place(all = false) {
	const { id, from, to } = now;
	screen.pause();
	placeFile(id, 0, 0, newDrop(), all || isWhole() ? null : [from, to]);
}

function playOrPause() {
	if (!screen.paused) return screen.pause();
	screen.playbackRate = 1;
	if (screen.currentTime < now.from || screen.currentTime >= now.to - frame() / 2) screen.currentTime = now.from;
	screen.play().catch((error) => error.name === "AbortError" || note(error.message));
}

/** A dragged end stops one picture before the other. */
function dragEnd(end, second) {
	const least = frame();
	if (end === "from") now.from = clamp(second, 0, Math.max(0, now.to - least));
	else now.to = clamp(second, Math.min(now.from + least, now.length), now.length);
	draw();
}
/** A mark set at this second. The other gives way when they would cross. */
function setEnd(end, second) {
	const least = frame();
	if (end === "from") {
		now.from = clamp(second, 0, now.length - least);
		if (now.to < now.from + least) now.to = now.length;
	} else {
		now.to = clamp(second, least, now.length);
		if (now.from > now.to - least) now.from = 0;
	}
	draw();
}
const mark = (end) => setEnd(end, screen.currentTime);

function goTo(second) {
	screen.currentTime = clamp(second, 0, now.length);
	const wide = now.view[1] - now.view[0];
	if (second < now.view[0] || second > now.view[1]) {
		const start = clamp(second - wide / 4, 0, now.length - wide);
		now.view = [start, start + wide];
	}
	draw();
}

function follow() {
	if (!now) return;
	if (!screen.paused && screen.currentTime >= now.to) {
		screen.pause();
		screen.currentTime = now.to;
	}
	draw();
}
function tick() {
	if (!now || screen.paused) return;
	follow();
	requestAnimationFrame(tick);
}

/** Over the preview with its name and its buttons, and the words over what is beside it. */
function stand() {
	if (!now) return;
	const [, top, , height] = standOver(made.box);
	putAt(made.words, underPreview() ?? boxAround(["title", "settings"]) ?? [innerWidth - 260, top, 260, height]);
}

function draw() {
	if (!now || !made) return;
	const { play, time, length, strip, before, after, part, head, bar } = made;
	const at = clamp(screen.currentTime, 0, now.length);
	const drawn = screen.paused ? "play" : "pause";
	if (play.dataset.drawn !== drawn) {
		play.dataset.drawn = drawn;
		play.replaceChildren(sign(drawn));
	}
	play.ariaLabel = screen.paused ? say("Play", "Putar") : say("Pause", "Jeda");
	time.textContent = `${clock(at)} / ${clock(now.length)}`;
	length.textContent = clock(now.to - now.from);
	length.ariaLabel = say("Length", "Panjang");
	const all = say("Add all", "Tambah semua");
	made.addAll.textContent = all;
	made.addAll.hidden = isWhole();
	made.add.textContent = isWhole() ? all : say("Add part", "Tambah bagian");
	bar.ariaValueMin = "0";
	bar.ariaValueMax = String(now.length);
	bar.ariaValueNow = at.toFixed(2);
	bar.ariaValueText = clock(at);
	const wide = bar.clientWidth;
	const [a, b] = [clamp(xOf(now.from), 0, wide), clamp(xOf(now.to), 0, wide)];
	before.style.width = `${a}px`;
	after.style.width = `${wide - b}px`;
	part.style.left = `${a}px`;
	part.style.width = `${Math.max(0, b - a)}px`;
	const x = xOf(at);
	head.hidden = x < -1 || x > wide + 1;
	head.style.left = `${x}px`;
	drawStrip(strip, wide, bar.clientHeight);
	if (now.words.length) drawWords(at);
}

/** Marks the words of the part and the one that is said. A long recording has tens of thousands. */
function drawWords(at) {
	const { words, spans } = now;
	const part = `${now.from} ${now.to}`;
	if (now.marked !== part) {
		now.marked = part;
		words.forEach(([, start, end], i) => spans[i].classList.toggle("in", start < now.to && end > now.from));
	}
	let [least, most] = [0, words.length];
	while (least < most) {
		const middle = (least + most) >> 1;
		if (words[middle][1] <= at) least = middle + 1;
		else most = middle;
	}
	const said = words[least - 1]?.[2] > at ? least - 1 : -1;
	if (said === now.said) return;
	spans[now.said]?.classList.remove("now");
	spans[said]?.classList.add("now");
	now.said = said;
	// While it plays, the words go along.
	if (!screen.paused) spans[said]?.scrollIntoView({ block: "nearest" });
}

let stripped = "";
function drawStrip(canvas, wide, high) {
	const { film } = now.file;
	const scale = devicePixelRatio;
	const tile = (high * 16) / 9;
	const many = film?.count && wide ? Math.ceil(wide / tile) : 0;
	const shown = [];
	for (let i = 0; i < many; i++) {
		const share = (now.view[0] + (((i + 0.5) * tile) / wide) * (now.view[1] - now.view[0])) / now.length;
		shown.push(film.first + clamp(Math.floor(share * film.count), 0, film.count - 1));
	}
	const wave = waveOf("media", now.id);
	const next = [now.id, wide, high, scale, pictures.changes, shown, wave?.count, wave?.whole, now.view].join();
	if (next === stripped) return;
	stripped = next;
	canvas.width = Math.round(wide * scale);
	canvas.height = Math.round(high * scale);
	const ink = canvas.getContext("2d");
	shown.forEach((id, i) => {
		const found = pictures.get(id);
		if (found) ink.drawImage(found, Math.round(i * tile * scale), 0, Math.ceil(tile * scale), canvas.height);
	});
	if (!wave?.count) return;
	const isSound = now.file.what === "sound";
	if (!isSound) {
		// Under the pictures, where it hides the least of them.
		ink.fillStyle = "rgb(0 0 0 / 0.5)";
		ink.fillRect(0, canvas.height * 0.62, canvas.width, canvas.height);
	}
	ink.fillStyle = isSound ? "#7fd1ae" : "#fff";
	drawWave(ink, wave, now.view, isSound ? { middle: canvas.height / 2, high: canvas.height * 0.44 } : { middle: canvas.height, high: canvas.height * 0.36, upward: true });
}

/** What the keys of the editor do here, as the person set them. */
const KEYS = {
	play: playOrPause,
	"play-on": () => {
		// Twice as fast with each press more, up to four times.
		if (screen.paused) return playOrPause();
		screen.playbackRate = Math.min(4, screen.playbackRate * 2);
	},
	"play-stop": () => screen.pause(),
	"play-back": () => goTo(screen.currentTime - 1),
	"mark-in": () => mark("from"),
	"mark-out": () => mark("to"),
	"frame-back": () => goTo(screen.currentTime - frame()),
	"frame-on": () => goTo(screen.currentTime + frame()),
	"frame-far-back": () => goTo(screen.currentTime - 5 * frame()),
	"frame-far-on": () => goTo(screen.currentTime + 5 * frame()),
	"second-back": () => goTo(screen.currentTime - 1),
	"second-on": () => goTo(screen.currentTime + 1),
	"seconds-back": () => goTo(screen.currentTime - 5),
	"seconds-on": () => goTo(screen.currentTime + 5),
	"to-start": () => goTo(now.from),
	"to-end": () => goTo(now.to),
};
// Before the keys of the editor (keys.js), which are for the timeline.
window.addEventListener(
	"keydown",
	(event) => {
		if (!now || event.isComposing || document.querySelector("dialog:modal, #menu:not([hidden])")) return;
		const { target, key } = event;
		const isMine = made.box.contains(target) || made.words.contains(target);
		// The keys of a press on the timeline are the timeline's.
		if (!isMine) return;
		const types = target === made.search;
		if (key === "Escape") {
			if (types && made.search.value) {
				made.search.value = "";
				made.search.dispatchEvent(new Event("input"));
			} else shut();
		} else if (types && key === "Enter") {
			jumpSearch(event.shiftKey ? -1 : 1);
		} else if (types) return;
		else if ((key === "Enter" || key === " ") && target.localName === "button") return event.stopImmediatePropagation();
		else if (key === "Enter") {
			if (event.shiftKey) keepPart();
			else place();
		} else {
			const does = KEYS[toolOf(event)];
			if (!does) return;
			does();
		}
		event.preventDefault();
		event.stopImmediatePropagation();
	},
	true,
);

// Who goes on with something else wants to see the film again. A sound goes to the playhead, which can be set meanwhile.
window.addEventListener("pointerdown", ({ target }) => now && target.closest?.(now.file.what === "sound" ? "#tabs, #settings" : "#tabs, #settings, #surface") && setTimeout(shut), true);

onFrame(({ state }) => {
	if (!now) return;
	// The listener is called in the middle of a frame.
	if (state.opened !== now.project || state.playing || !media.get(now.id)) return void setTimeout(shut);
	drawReading();
	stand();
	draw();
});
