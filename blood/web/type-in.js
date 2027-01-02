// Typing in a text where it stands in the picture. All that is seen of the letters is the film itself, drawn anew with
// each of them (`typeIn` in sources/README.md). Here are the caret, what is marked, and the field that takes the keys, the
// input method and the clipboard. Nobody sees that field; it lies at the caret, so that the window of an input method
// opens there, and it knows the steps back while one types. The project hears of the text as from the field beside the
// preview: one step that stays open until the end.
import { turned } from "./box.js";
import { onFrame, report, send, where } from "./bridge.js";
import { goes, marksOf, nearest, rowAt, spotOf, wordAt } from "./caret.js";
import { hasKeyboard } from "./hands.js";
import { cover } from "./over.js";
import { forgetPlaces, placeOf } from "./placed.js";
import { goBack } from "./sheet.js";
import { cutLikePreview } from "./stand.js";
import { panelDid } from "./wants.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** Two presses within so many milliseconds and points take a word, three the whole text: as in handles.js. */
const TWICE = 500;
const BESIDE = 6;
/** The same for a finger. */
const NEAR = 24;
/** So many pictures of the screen it waits for the text and its panel, and for a text that is out of the picture to come back. */
const WAITS = 40;
/** So many times what is drawn may say something else than the panel: it is keyframes that change the words then. */
const OFF = 4;
const GONE = 6;
/** The caret goes on and off in this time, in milliseconds. */
const BLINK = 1060;

const draw = (tag, name) => {
	const made = document.createElementNS(SVG, tag);
	made.setAttribute("class", name);
	return made;
};
const layer = draw("svg", "");
layer.id = "type-in";
layer.setAttribute("aria-hidden", "true");
const ground = draw("rect", "ground");
ground.setAttribute("width", "100%");
ground.setAttribute("height", "100%");
/** What a press on the text hits: a little more than its box. */
const reach = draw("polygon", "reach");
const box = draw("polygon", "box");
const marks = draw("path", "marks");
/** Under letters that a keyboard is still putting together. */
const unfinished = draw("path", "unfinished");
const edge = draw("path", "caret edge");
const caret = draw("path", "caret");
layer.append(ground, reach, box, marks, unfinished, edge, caret);

/** The phone's way back ends it, once the keyboard is down. */
const wayBack = goBack(() => endTyping());
/** The text that is typed in: see `typeIn`. */
let now = null;
let next = 0;
/** Half as wide and high as the field is under the right button. */
const UNDER = 20;
/** The press on the text that is held, and the last one: `{ x, y, at, count }`. */
let press = null;
let last = null;

const placeIn = ({ opened, path, cut, playhead, playing }) => [opened, path, cut, playhead, playing].join();

/**
 * Types in the text `clip` of the open scene, which is the one that is selected, with all of it marked.
 * `words()` is the part with its words in the panel beside the preview, or null while that has not come.
 * `second` is the press that opened it, so that a third one counts on; `elsewhere(event)` gets a press beside it.
 * `then(field)` is called once one can type, or when it ends before: what it writes into the field counts. `otherwise(typed)`
 * when this text can't be typed in here, with what was typed meanwhile.
 */
export function typeIn(clip, { player, surface, words, second = null, elsewhere, then, otherwise }) {
	endTyping();
	if (report()?.playing) send({ kind: "pause" });
	const field = Object.assign(document.createElement("textarea"), { id: "typed-in", dir: "auto", wrap: "off", spellcheck: false, autocomplete: "off", ariaLabel: say("Text in the picture", "Teks di gambar") });
	// Now, as a part of the press: a phone opens its keyboard for nothing else.
	document.body.append(field);
	field.focus({ preventScroll: true });
	const mine = { clip, player, surface, words, elsewhere, then, field, isOpen: false, isStale: false, underButton: false, kept: "", told: "", isHeld: false, isLow: false, composing: null, goal: null, moved: 0, gone: 0, seen: "" };
	now = mine;
	wayBack(true);
	press = null;
	last = second && { ...second, count: 2 };
	hearField(mine);
	let left = WAITS;
	let off = OFF;
	const look = () => {
		if (now !== mine) return;
		const part = where().picked?.join() === clip ? words() : null;
		if (part?.on === false) {
			endTyping();
			return send({ kind: "note", text: say("This text is locked. Unlock it first.", "Teks ini dikunci. Buka kuncinya dulu.") });
		}
		if (part && !mine.isAsked) {
			mine.isAsked = true;
			player.typeIn(clip);
		}
		const written = part && player.written;
		if (written?.rows && written.says === part.side) return open(mine, part.side);
		// Not where keyframes change what it says: what one types would not show. Nor where it stands in space.
		const can = !written || (written.rows && off-- > 0);
		if (can && left-- > 0) return void requestAnimationFrame(look);
		const typed = field.value;
		mine.then = null;
		endTyping();
		otherwise(typed);
	};
	requestAnimationFrame(look);
}

function open(mine, text) {
	const { field, then } = mine;
	const early = field.value;
	field.value = mine.kept = mine.told = text;
	field.select();
	if (early) field.setRangeText(early, 0, text.length, "end");
	mine.isOpen = true;
	mine.at = placeIn(report());
	if (!layer.isConnected) document.body.append(layer);
	layer.style.display = "";
	cover(layer, true);
	then(field);
	tick();
}

/** Done: what was typed stays, as one step. A text without a letter goes away. */
export function endTyping() {
	const mine = now;
	if (!mine) return;
	now = press = null;
	wayBack(false);
	cancelAnimationFrame(next);
	const { clip, player, surface, words, field, isOpen, kept, isHeld } = mine;
	// Ended before one could type: letters may wait for the field all the same.
	if (!isOpen) mine.then?.(field);
	const { value } = field;
	const isPicked = () => where().picked?.join() === clip;
	const hadKeys = document.activeElement === field;
	field.remove();
	layer.style.display = "none";
	if (hadKeys) surface.focus({ preventScroll: true });
	player.typeIn(null);
	forgetPlaces();
	if (!isOpen) {
		if (value.trim() && isPicked() && (words()?.on ?? null) !== false) tell("typed", value);
		return;
	}
	cover(layer, false);
	if (mine.isLow) send({ kind: "writes", on: false });
	// Another project is open by now: what was typed stayed in the one before, or is gone with it.
	const [opened, path, cut] = mine.at.split(",");
	const state = report();
	if (!state || String([state.opened, state.path, state.cut]) !== String([opened, path, cut])) return;
	const isBlank = !value.trim();
	if (isHeld && (isBlank || value === kept)) tell("leave", "");
	if (isBlank) send({ kind: "takeAway", clip });
	else if (value !== kept) {
		if (!isPicked()) send({ kind: "pickIn", clips: [clip], more: false });
		// Somebody else may have taken the clip away meanwhile.
		if (isPicked()) tell("typed", value);
		else if (isHeld) tell("leave", "");
	}
	mirror(isBlank ? kept : value);
}

const tell = (does, text, held = false) => panelDid({ place: "settings", feature: "text", does, key: "words", text, held });

/** The field beside the preview says the same all the time: its panel is not asked anew while a step is open. */
function mirror(text) {
	const beside = document.querySelector('#settings [data-key="words"] textarea');
	if (beside && beside !== document.activeElement && beside.value !== text) beside.value = text;
}

/** What somebody else writes in it meanwhile is taken over, as long as nothing was typed here. */
function takeOver(mine) {
	if (!mine.isStale || mine.isHeld || mine.composing) return;
	mine.isStale = false;
	const { field, clip, told } = mine;
	const side = where().picked?.join() === clip ? mine.words()?.side : undefined;
	if (side === undefined || side === mine.kept || field.value !== told) return;
	mine.kept = side;
	// All of it was deleted here: that stays.
	if (!told.trim()) return;
	const { selectionStart: from, selectionEnd: to } = field;
	field.value = mine.told = side;
	if (to - from === told.length) field.select();
	else field.setSelectionRange(Math.min(to, side.length), Math.min(to, side.length));
}

/** Tells the project and the picture what the field has. */
function follow(mine) {
	const { clip, player, field, kept } = mine;
	const { value } = field;
	if (value === mine.told) return;
	const wasBlank = !mine.told.trim();
	const isBlank = !value.trim();
	mine.told = value;
	// A project holds no text without letters: the picture shows one, and the project waits with the words of before.
	if (isBlank) player.typeIn(clip, value);
	if (isBlank || value === kept) {
		if (mine.isHeld) tell("leave", "");
		mine.isHeld = false;
	} else {
		tell("typed", value, true);
		mine.isHeld = true;
	}
	if (wasBlank && !isBlank) player.typeIn(clip);
	// The frame with it is drawn by now, or when what goes on here is over.
	queueMicrotask(() => now === mine && lay(mine));
}

function tick() {
	const mine = now;
	if (!mine?.isOpen) return;
	next = requestAnimationFrame(tick);
	// Between the head and a keyboard there is room for the picture or for the tracks.
	const isLow = hasKeyboard();
	if (isLow !== mine.isLow) send({ kind: "writes", on: (mine.isLow = isLow) });
	takeOver(mine);
	follow(mine);
	mirror(mine.field.value);
	lay(mine);
}

/** From the place of the text to the preview and back, in points from its left top. */
function wayOf({ written, clip }, { width, height }) {
	const { look, frame } = written;
	const closer = placeOf(clip)?.closer ?? [];
	return {
		on([x, y]) {
			const [dx, dy] = turned([x * look.scaleX, y * look.scaleY], look.turn);
			let [left, top] = [0.5 + (look.x + dx) / frame[0], 0.5 + (look.y + dy) / frame[1]];
			for (const { x, y, times } of closer) [left, top] = [x + (left - x) * times, y + (top - y) * times];
			return [left * width, top * height];
		},
		back([left, top]) {
			[left, top] = [left / width, top / height];
			for (const { x, y, times } of closer.toReversed()) [left, top] = [x + (left - x) / times, y + (top - y) / times];
			const [dx, dy] = turned([(left - 0.5) * frame[0] - look.x, (top - 0.5) * frame[1] - look.y], -look.turn);
			return [dx / (look.scaleX || 1), dy / (look.scaleY || 1)];
		},
	};
}

const pathOf = (points) => `M${points.map((point) => point.map((v) => v.toFixed(2)).join(" ")).join("L")}`;

/** Lays the caret and the marks over the letters that are drawn now. */
function lay(mine) {
	const { field, player, clip } = mine;
	const { written } = player;
	if (!written?.rows) return void (++mine.gone > GONE && endTyping());
	mine.gone = 0;
	const preview = document.getElementById("preview").getBoundingClientRect();
	if (!preview.width) return;
	const { selectionStart: from, selectionEnd: to, selectionDirection: way } = field;
	const at = way === "backward" ? from : to;
	const spot = [from, to, way, written.version, JSON.stringify(mine.composing)].join();
	if (spot !== mine.spot) {
		mine.spot = spot;
		mine.moved = performance.now();
	}
	const isLit = from === to && (performance.now() - mine.moved) % BLINK < BLINK / 2;
	const seen = [spot, isLit, preview.left, preview.top, preview.width, preview.height, cutLikePreview(), Object.values(written.look)].join();
	if (seen === mine.seen) return;
	mine.seen = seen;
	const { left, top, width, height } = preview;
	Object.assign(layer.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, clipPath: cutLikePreview() });
	const { on } = wayOf({ written, clip }, preview);
	const { rows, block } = written;
	const [halfWide, halfHigh, x0, y0] = [block[0] / 2, block[1] / 2, block[2], block[3]];
	const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => on([x0 + x * halfWide, y0 + y * halfHigh]).map((v) => v.toFixed(1)).join()).join(" ");
	for (const one of [reach, box]) one.setAttribute("points", corners);
	const areas = (start, end, side) =>
		marksOf(written, start, end)
			.map(({ row, left, right }) => pathOf(side(rows[row]).flatMap((y, i) => [[i ? right : left, y], [i ? left : right, y]]).map(on)) + "Z")
			.join("");
	marks.setAttribute("d", from === to ? "" : areas(from, to, ({ top, bottom }) => [top, bottom]));
	// What an input method still works on is underlined, as in any field.
	const { composing } = mine;
	unfinished.setAttribute("d", composing ? areas(composing[0], composing[1], ({ top, bottom }) => [bottom, bottom + (bottom - top) * 0.05]) : "");
	const { row, x } = spotOf(written, at);
	const stand = [rows[row].top, rows[row].bottom].map((y) => on([x, y]));
	for (const one of [edge, caret]) one.setAttribute("d", isLit ? pathOf(stand) : "");
	if (mine.underButton) return;
	// The field goes with the caret, but not out of the preview: a page would be scrolled for that.
	const inside = (value, low, high) => Math.max(low, Math.min(high, value));
	const [upper, lower] = [Math.min(stand[0][1], stand[1][1]), Math.max(stand[0][1], stand[1][1])].map((y) => inside(top + y, Math.max(0, top), Math.min(innerHeight, top + height) - 4));
	const tall = Math.max(4, lower - upper);
	Object.assign(field.style, { left: `${inside(left + (stand[0][0] + stand[1][0]) / 2, Math.max(0, left), Math.min(innerWidth, left + width) - 2)}px`, top: `${upper}px`, width: "", height: `${tall}px`, lineHeight: `${tall}px`, zIndex: "", pointerEvents: "" });
}

function hearField(mine) {
	const { field } = mine;
	// Another window has the keys for a while, as to copy something there: the field has them again afterwards.
	field.addEventListener("blur", () => now === mine && document.activeElement !== field && endTyping());
	// What one writes is underlined until the input method is done with it.
	field.addEventListener("compositionstart", () => (mine.composing = [field.selectionStart, field.selectionStart]));
	field.addEventListener("compositionupdate", ({ data }) => mine.composing && (mine.composing = [mine.composing[0], mine.composing[0] + data.length]));
	field.addEventListener("compositionend", () => (mine.composing = null));
	field.addEventListener("keydown", (event) => {
		// None of them is a key of the editor.
		event.stopPropagation();
		if (event.isComposing) return;
		const { key, shiftKey } = event;
		const isWith = event.ctrlKey || event.metaKey;
		if (key === "Escape" || key === "Tab" || (key === "Enter" && isWith)) {
			event.preventDefault();
			return endTyping();
		}
		const { written } = mine.player;
		const { selectionStart: from, selectionEnd: to, selectionDirection: way } = field;
		const isBack = way === "backward";
		const gone = mine.isOpen && written?.rows && !isWith && !event.altKey ? goes(written, key, isBack ? from : to, mine.goal) : null;
		mine.goal = gone?.goal ?? null;
		// The lines are those of the picture, which breaks a long text by itself. The field knows nothing of that.
		if (!gone) return;
		event.preventDefault();
		const index = Math.min(gone.index, field.value.length);
		choose(shiftKey ? [isBack ? to : from, isBack ? to : from] : [index, index], [index, index]);
	});
}

/** Marks from where it began to where it is now: both are `[from, to]`, a place or a word. */
function choose(began, here) {
	const isBack = here[0] < began[0];
	now.field.setSelectionRange(Math.min(began[0], here[0]), Math.max(began[1], here[1]), isBack ? "backward" : "forward");
}

/** What a press takes there: a place, a word, or all. */
function under(event, count) {
	const { player, clip, field } = now;
	const { written } = player;
	if (!written?.rows) return [0, 0];
	const preview = layer.getBoundingClientRect();
	const [x, y] = wayOf({ written, clip }, preview).back([event.clientX - preview.left, event.clientY - preview.top]);
	const { index, letter } = nearest(written, x, rowAt(written, y));
	return count === 3 ? [0, field.value.length] : count === 2 ? wordAt(field.value, letter) : [index, index];
}

/** The browser's own menu, with Paste, is that of a field: for the right button it lies under the pointer. */
function offerMenu(event) {
	const mine = now;
	const { field } = mine;
	// Else the keys would go to the page, and that ends it.
	event.preventDefault();
	const here = under(event, 1);
	if (here[0] < field.selectionStart || here[0] > field.selectionEnd) choose(here, here);
	mine.underButton = true;
	Object.assign(field.style, { left: `${event.clientX - UNDER}px`, top: `${event.clientY - UNDER}px`, width: `${2 * UNDER}px`, height: `${2 * UNDER}px`, zIndex: 2, pointerEvents: "auto" });
	const over = new AbortController();
	const back = ({ buttons }) => {
		if (buttons) return;
		over.abort();
		mine.underButton = false;
		mine.seen = "";
	};
	for (const kind of ["pointermove", "keydown"]) window.addEventListener(kind, back, { capture: true, signal: over.signal });
}

layer.addEventListener("pointerdown", (event) => {
	if (now?.isOpen && event.button === 2 && event.target === reach) return offerMenu(event);
	if (!now || event.button !== 0 || press) return;
	event.preventDefault();
	if (event.target !== reach) {
		const { elsewhere } = now;
		endTyping();
		return elsewhere(event);
	}
	const isNext = last && event.timeStamp - last.at < TWICE && Math.hypot(event.clientX - last.x, event.clientY - last.y) < (event.pointerType === "touch" ? NEAR : BESIDE);
	const count = isNext ? Math.min(3, last.count + 1) : 1;
	last = { x: event.clientX, y: event.clientY, at: event.timeStamp, count };
	const here = under(event, count);
	const { field } = now;
	const { selectionStart: from, selectionEnd: to, selectionDirection: way } = field;
	const fixed = way === "backward" ? to : from;
	press = { count, began: event.shiftKey && count === 1 ? [fixed, fixed] : here };
	now.goal = null;
	field.focus({ preventScroll: true });
	choose(press.began, here);
	layer.setPointerCapture(event.pointerId);
});
layer.addEventListener("pointermove", (event) => press && now && choose(press.began, under(event, press.count)));
for (const kind of ["pointerup", "pointercancel"]) layer.addEventListener(kind, () => (press = null));
layer.addEventListener("contextmenu", (event) => event.preventDefault());

// A press elsewhere ends it before it can select another clip. In a panel the field there takes the keys a moment later,
// and that ends it: what the end changes in the panel must not come between its press and its focus.
window.addEventListener(
	"pointerdown",
	({ target }) => {
		if (!now || layer.contains(target) || target === now.field) return;
		const mine = now;
		if (target.closest?.(".panel")) setTimeout(() => now === mine && endTyping());
		else if (mine.isOpen) endTyping();
	},
	true,
);

// Before the page is kept (projects.js). A field of a window without the keys hears nothing of it.
window.addEventListener("pagehide", endTyping, true);

// The film goes on, or another moment, scene or project is there.
onFrame(({ state }) => {
	const mine = now;
	if (mine) mine.isStale = true;
	if (mine?.isOpen && placeIn(state) !== mine.at) setTimeout(() => now === mine && endTyping());
});
