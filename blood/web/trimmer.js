// A video or sound of the bin, opened to pick the part of it that goes on the timeline: over the preview, with In and
// Out, and beside it the words that are said in it. It stays open for the next part.
import { onFrame, report, send, wake } from "./bridge.js";
import { newDrop, placeFile } from "./bin.js";
import { pictures } from "./draw/pictures.js";
import { bringFromFolder, isInFolder } from "./folders.js";
import { toolOf } from "./keys.js";
import { media, SECOND } from "./media.js";
import { givenBy } from "./projects.js";
import { sign } from "./signs.js";
import { drawWave, waveOf } from "./waves.js";
import { say } from "./words.js";

/** A line of the words ends after so many, or before a pause of so many seconds. */
const [LONGEST, PAUSE] = [14, 0.7];
/** The strip shows this many seconds at least. */
const CLOSEST = 4;
/** This near to an end of the part, in points, the pointer takes hold of it. */
const NEAR = 7;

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

/** The part of every file that was open, while the page lives. */
const kept = new Map();
/** What is open: `{ id, file, length, from, to, view }`, all in seconds; `view` is what the strip shows. */
let now = null;
let screen = null;
let made = null;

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
	const add = button("add", place, "go");
	const picture = make("div", { className: "picture" }, video);
	const strip = make("canvas");
	const [before, after] = [make("i", { className: "off" }), make("i", { className: "off" })];
	const part = make("i", { className: "part" });
	const head = make("i", { className: "head" });
	const bar = make("div", { className: "strip", role: "slider", tabIndex: 0 }, strip, before, after, part, head);
	const box = make(
		"section",
		{ id: "trimmer", tabIndex: -1, hidden: true },
		make("header", {}, title, close),
		picture,
		bar,
		make("footer", {}, play, time, make("span", { className: "space" }), markIn, markOut, length, add),
	);
	const search = make("input", { type: "search", dir: "auto", autocomplete: "off", spellcheck: false });
	const lines = make("div", { className: "lines" });
	const words = make("section", { id: "trimmer-words", hidden: true }, search, lines);
	document.body.append(box, words);
	const seek = (event) => goTo(secondAt(event));

	let held = null;
	bar.addEventListener("pointerdown", (event) => {
		if (event.button) return;
		const x = event.clientX - bar.getBoundingClientRect().left;
		const near = ["from", "to"].map((end) => [end, Math.abs(x - xOf(now[end]))]).sort(([, a], [, b]) => a - b)[0];
		held = near[1] <= NEAR ? near[0] : "head";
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
	const wordAt = (event) => document.elementFromPoint(event.clientX, event.clientY)?.closest("#trimmer-words [data-at]");
	lines.addEventListener("pointerdown", (event) => {
		const word = wordAt(event);
		if (event.button || !word) return;
		first = Number(word.dataset.at);
		lines.setPointerCapture(event.pointerId);
	});
	lines.addEventListener("pointermove", (event) => {
		const word = first !== null && wordAt(event);
		if (!word || (Number(word.dataset.at) === first && !lines.dataset.picks)) return;
		// From one word to another: that is the part.
		lines.dataset.picks = "yes";
		const [a, b] = [first, Number(word.dataset.at)].sort((x, y) => x - y);
		now.from = clamp(now.words[a][1], 0, now.length);
		now.to = clamp(now.words[b][2], now.from + frame(), now.length);
		draw();
	});
	lines.addEventListener("lostpointercapture", () => {
		if (first === null || !now) return;
		goTo(lines.dataset.picks ? now.from : now.words[first][1]);
		delete lines.dataset.picks;
		first = null;
		box.focus({ preventScroll: true });
	});
	search.addEventListener("input", () => {
		const wanted = search.value.trim().toLowerCase();
		for (const line of lines.children) line.hidden = !line.textContent.toLowerCase().includes(wanted);
	});

	video.addEventListener("timeupdate", follow);
	video.addEventListener("play", tick);
	for (const kind of ["pause", "seeked", "loadeddata"]) video.addEventListener(kind, draw);
	video.addEventListener("error", () => {
		if (now) picture.dataset.why = say("The browser can't play this file.", "Browser tidak bisa memutar file ini.");
	});
	screen = video;
	return { box, title, close, play, time, length, markIn, markOut, add, picture, strip, before, after, part, head, bar, words, search, lines };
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

/** Opens a file of the bin, or one of an opened folder, which comes into the project first. */
export async function openTrimmer(key) {
	const id = isInFolder(key) ? await bringFromFolder(key) : key;
	const file = media.get(id);
	// One that is made up in the page has nothing to play.
	if (!file?.url || !["video", "sound"].includes(file.what)) return placeFile(id, 0, 0, newDrop());
	made ??= build();
	if (now?.id === id) return made.box.focus({ preventScroll: true });
	leave();
	if (report()?.playing) send({ kind: "pause" });
	const length = file.info.len / SECOND;
	const [from, to] = kept.get(id) ?? [0, length];
	now = { id, file, length, from, to, view: [0, length], words: [], project: report()?.opened, listening: new AbortController() };
	const { box, title, close, markIn, markOut, add, bar, picture, search, lines, words } = made;
	title.textContent = file.info.name;
	close.ariaLabel = say("Back", "Kembali");
	markIn.textContent = "In";
	markOut.textContent = "Out";
	add.textContent = say("Add", "Tambah");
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
	screen.src = file.light ? `${file.url}?light=1` : file.url;
	screen.currentTime = from;
	box.hidden = false;
	stand();
	draw();
	box.focus({ preventScroll: true });
	if (file.words) askWords(now).catch((error) => console.info(`No words: ${error.message}`));
	wake();
}

async function askWords(mine) {
	const { fields } = await givenBy("text.press");
	const said = fields.words?.[mine.id];
	if (now !== mine || !said?.length) return;
	const spans = [];
	const lines = [];
	let line = null;
	said.forEach(([text, start], i) => {
		if (!line || line.count === LONGEST || start - said[i - 1][2] > PAUSE) {
			line = { count: 0, element: make("p", {}, make("time", { textContent: clock(start).replace(/\.\d$/, "") })) };
			lines.push(line.element);
		}
		const word = make("span", { textContent: text });
		word.dataset.at = i;
		spans.push(word);
		line.element.append(line.count++ ? " " : "", word);
	});
	made.lines.replaceChildren(...lines);
	made.words.hidden = false;
	Object.assign(mine, { words: said, spans, marked: "", said: -1 });
	stand();
	draw();
}

function leave() {
	if (!now) return;
	kept.set(now.id, [now.from, now.to]);
	now.listening.abort();
	now = null;
	screen.pause();
	screen.removeAttribute("src");
	screen.load();
}

function shut() {
	if (!now) return;
	const had = made.box.contains(document.activeElement) || made.words.contains(document.activeElement);
	leave();
	made.box.hidden = made.words.hidden = true;
	if (had) document.getElementById("surface").focus({ preventScroll: true });
	wake();
}

function place() {
	const { id, from, to, length } = now;
	const isWhole = from <= 0 && to >= length;
	screen.pause();
	placeFile(id, 0, 0, newDrop(), isWhole ? null : [from, to]);
}

function playOrPause() {
	if (!screen.paused) return screen.pause();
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
	const boxOf = (ids) => {
		const boxes = ids.map((id) => document.getElementById(id)?.getBoundingClientRect()).filter((box) => box?.width && box.height);
		if (!boxes.length) return null;
		const [left, top] = [Math.min(...boxes.map((box) => box.left)), Math.min(...boxes.map((box) => box.top))];
		return [left, top, Math.max(...boxes.map((box) => box.right)) - left, Math.max(...boxes.map((box) => box.bottom)) - top];
	};
	const put = (element, box) => {
		if (!box) return;
		["left", "top", "width", "height"].forEach((side, i) => {
			const next = `${box[i]}px`;
			if (element.style[side] !== next) element.style[side] = next;
		});
	};
	const [left, top, width, height] = boxOf(["stage", "preview", "player"]) ?? [0, 0, innerWidth, innerHeight / 2];
	// The picture alone can be narrower than what has to stand under it.
	const wide = Math.min(Math.max(width, 380), innerWidth);
	put(made.box, [clamp(left - (wide - width) / 2, 0, innerWidth - wide), top, wide, height]);
	const beside = boxOf(["title", "settings"]);
	put(made.words, beside ?? [innerWidth - 260, top, 260, height]);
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
	const wave = waveOf(now.id, { told: wake, signal: now.listening.signal });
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
	"mark-in": () => mark("from"),
	"mark-out": () => mark("to"),
	"frame-back": () => goTo(screen.currentTime - frame()),
	"frame-on": () => goTo(screen.currentTime + frame()),
	"frame-far-back": () => goTo(screen.currentTime - 5 * frame()),
	"frame-far-on": () => goTo(screen.currentTime + 5 * frame()),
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
		} else if (types) return;
		else if ((key === "Enter" || key === " ") && target.localName === "button") return event.stopImmediatePropagation();
		else if (key === "Enter") place();
		else {
			const does = KEYS[toolOf(event)];
			if (!does) return;
			does();
		}
		event.preventDefault();
		event.stopImmediatePropagation();
	},
	true,
);

onFrame(({ state }) => {
	if (!now) return;
	// The listener is called in the middle of a frame.
	if (state.opened !== now.project || state.playing || !media.get(now.id)) return void setTimeout(shut);
	stand();
	draw();
});
