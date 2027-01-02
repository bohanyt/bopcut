// A feature's panel: the list of parts it answers (contracts/features.md, "A panel") as elements of the
// page. Every kind of part is made here once, for every feature and every editor style; how it looks is
// in panel.css. What a person does goes back as `act({ does, key, text, held })`.
import { bandsPart } from "./bands.js";
import { curvePart, rampsPart } from "./curve.js";
import { easingPart } from "./easing.js";
import { wake } from "./bridge.js";
import { held as inHand } from "./hands.js";
import { showCorners, startMask, stopMask } from "./corners.js";
import { startDrawing, stopDrawing } from "./drawing.js";
import { toEditor, typesIn } from "./keys.js";
import { openHalves } from "./halves.js";
import { heard, listen } from "./listen.js";
import { media } from "./media.js";
import { withMoves } from "./moves.js";
import { pictures } from "./draw/pictures.js";
import { modelPicture } from "./model-picture.js";
import { pick, setChanging, showArea, stopPicking } from "./over.js";
import { showPose } from "./posing.js";
import { placeOf } from "./placed.js";
import { slid, stepAt } from "./scale.js";
import { sign } from "./signs.js";
import { downPart } from "./sound/down.js";
import { paintShape } from "./tile-shapes.js";
import { playedOf, tried } from "./tried.js";
import { isWatched, watch } from "./watch.js";
import { say } from "./words.js";

/** What a dragged tile carries. */
export const TILE = "application/x-editor-tile";
/** The tile that is dragged now, as `{ feature, key }`: the browser tells what is in a drag only when it is let go. */
let dragged = null;
export const draggedTile = () => dragged;
/** Parts of these kinds that follow each other share a box. */
const TOGETHER = { button: "buttons", draw: "draws", sample: "samples", tile: "tiles" };
/** The box of a part: buttons that are only a drawing have one of their own, and numbers that stand beside each other. */
const boxFor = ({ kind, bare, half, small }) => (bare ? "signs" : small ? "small" : half ? "halves" : TOGETHER[kind]);
/** A number is taken along with the pointer after this many points; less is a press. */
const PULL = 3;
/** A finger is never quite still. */
const PULL_FINGER = 8;

/** What a person folded or unfolded, by feature and key, and looks for in the panel of a feature. */
const folded = new Map();
const looked = new Map();
/** Opens what is folded there, the next time it is made or shown. */
export const unfold = (feature, key) => folded.set(`${feature} ${key}`, true);

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const setText = (element, text) => {
	if (element.textContent !== text) element.textContent = text;
};
/** A part is on unless it says it is not. */
const setOff = (element, on) => {
	const off = on === false ? "true" : null;
	if (element.ariaDisabled !== off) element.ariaDisabled = off;
};

/**
 * Shows panels in `box`. `act` hears what a person does, `surface` gets the keys back. Answers
 * `{ show(feature, parts), refresh(), reveal(key) }`; a panel without parts leaves the box empty.
 */
export function panelIn(box, surface, act) {
	let of = "";
	let shape = "";
	let shown = [];
	/** The tiles of files that stand here or stood here, by their feature: a film can have hundreds, and a list that got another button keeps them. */
	const files = new Map();
	/** The part that is being dragged, and its value that was not told yet. */
	let held = null;
	let waiting = null;
	let frame = 0;
	/** Headings of one list can be dragged above and below each other. A line shows where the one in the hand would land. */
	const line = make("div", { className: "lands" });
	const order = {
		/** The key of the heading that `key` would stand before at this height, "" after the last, or null where it stands already. */
		at(key, y) {
			let list = [];
			for (const made of shown) {
				const { kind, reorder } = made.part ?? {};
				if (kind === "more" && reorder) list.push(made);
				else if (kind !== "more" && kind !== "end") continue;
				else if (list.some(({ part }) => part.key === key)) break;
				else list = [];
			}
			const from = list.findIndex(({ part }) => part.key === key);
			if (from < 0) return null;
			const next = list.findIndex(({ element }) => {
				const { top, height } = element.getBoundingClientRect();
				return y < top + height / 2;
			});
			const to = next < 0 ? list.length : next;
			if (to === from || to === from + 1) return null;
			const last = list.at(-1);
			return next < 0 ? { before: "", beside: last.inside, after: true } : { before: list[to].part.key, beside: list[to].element };
		},
		show(key, y) {
			const place = order.at(key, y);
			if (!place) line.remove();
			else if (place.after) place.beside.after(line);
			else place.beside.before(line);
		},
		done(key, y) {
			const place = order.at(key, y);
			line.remove();
			if (!place) return;
			act({ does: "moved", key, text: place.before, held: false });
			setTimeout(refresh);
		},
		cancel: () => line.remove(),
	};

	/** A value on the way: told at most once a frame. `typed`: it is in a field, and stays held until that is left. */
	function hold(key, text, typed = false) {
		held = { key, text, typed };
		setChanging(true);
		waiting = held;
		frame ||= requestAnimationFrame(() => {
			frame = 0;
			if (!waiting) return;
			act({ does: "typed", key: waiting.key, text: waiting.text, held: true });
			waiting = null;
		});
	}
	/** The value it ends with. */
	function settle(key, text) {
		held = null;
		setChanging(false);
		waiting = null;
		act({ does: "typed", key, text, held: false });
		// A refused value goes back to what the project has.
		setTimeout(refresh);
	}
	/** What was held is given up: the project is as it was before. */
	function drop() {
		if (!held) return;
		act({ does: "leave", key: held.key, text: "", held: false });
		held = null;
		setChanging(false);
		waiting = null;
	}
	const press = (key) => {
		act({ does: "press", key, text: "", held: false });
		setTimeout(refresh);
	};
	const hands = {
		hold,
		settle,
		drop,
		press,
		find,
		order,
		isHeld: (key) => held?.key === key,
		back() {
			surface.focus({ preventScroll: true });
			// Under an open window the surface takes no keys. The field is left all the same: that is when its text is told.
			if (box.contains(document.activeElement)) document.activeElement.blur();
		},
	};

	// Let go outside the window, or back where it began: a browser says nothing of a value that ends as it was.
	const settleDragged = () => {
		const now = held;
		if (now && !now.typed) setTimeout(() => held && held.key === now.key && settle(held.key, held.text));
	};
	window.addEventListener("pointerup", settleDragged);
	// Taken away by the system, or by the panel that is scrolled: as if it had not been touched.
	window.addEventListener("pointercancel", () => {
		if (!held || held.typed) return;
		drop();
		setTimeout(refresh);
	});
	// A text is done before a press elsewhere can select another clip.
	window.addEventListener(
		"pointerdown",
		({ target }) => {
			const active = document.activeElement;
			if (active && box.contains(active) && !box.contains(target)) active.blur();
		},
		true,
	);
	box.addEventListener("click", ({ target, detail }) => {
		// A press with the pointer leaves the keys with the timeline.
		const button = detail > 0 && target.closest("button");
		// A file that can be chosen with others keeps them, for Shift with the arrows (choosing.js). Its plus gives them back.
		if (button && (button.dataset.many === undefined || inHand().fingers || target.closest(".add"))) hands.back();
	});
	box.addEventListener("keydown", (event) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
		const { key, target } = event;
		if (typesIn(target)) return;
		if (key === "Escape") {
			event.preventDefault();
			hands.back();
		} else if (key.length === 1 && key !== " " && target.localName !== "select") toEditor(event);
	});

	/** Other parts that came while a field was typed in, as after a step of an agent: with new elements the words would be lost. */
	let late = null;
	const isTyped = () => shown.some(({ typing }) => typing?.());
	/** Whether something here is pressed right now: on a new element the press would come to nothing. */
	let isHeld = false;
	let letsGo = 0;
	const catchUp = () =>
		setTimeout(() => {
			if (late && !isHeld && !isTyped()) show(...late);
		});
	box.addEventListener("focusout", catchUp);
	box.addEventListener("pointerdown", () => {
		clearTimeout(letsGo);
		letsGo = 0;
		isHeld = true;
	});
	/** With `wait` something may still come of it: a finger is up before the click, and a value that was dragged settles after. */
	const letGo = (wait) => {
		if (!isHeld) return;
		clearTimeout(letsGo);
		letsGo = setTimeout(() => {
			letsGo = 0;
			isHeld = false;
			catchUp();
		}, wait);
	};
	window.addEventListener("pointerup", () => letGo(400), true);
	window.addEventListener("pointercancel", () => letGo(0), true);
	window.addEventListener("click", () => letGo(0), true);
	// The list of a choice swallows the end of its press. A field that is left changes while a button is still pressed.
	box.addEventListener("change", ({ target }) => target.localName === "select" && letGo(0));
	// The end of a press outside of the window, or in a dialog of the system, is told to nobody.
	window.addEventListener("pointermove", ({ buttons }) => {
		if (buttons || !isHeld || letsGo) return;
		settleDragged();
		letGo(0);
	}, true);

	function show(feature, parts) {
		const next = JSON.stringify([feature, parts.map(shapeOf)]);
		late = null;
		if (next !== shape) {
			if (feature === of && (isHeld || isTyped())) {
				late = [feature, parts];
				return;
			}
			drop();
			shape = next;
			of = feature;
			build(parts);
		}
		parts.forEach((part, i) => {
			shown[i].part = part;
			shown[i].set?.(part);
		});
		find();
		drawTiles();
	}

	/** Shows only what has the letters in the field of the search, from that field on. */
	function find() {
		const from = shown.findIndex(({ part }) => part?.kind === "search");
		if (from < 0) return;
		const wanted = (looked.get(of) ?? "").trim().toLowerCase();
		const hides = (element, away) => element.hidden === away || (element.hidden = away);
		let group = null;
		const close = () => {
			if (!group) return;
			hides(group.element, !!wanted && !group.hit);
			if (wanted) hides(group.inside, !group.hit);
			else group.fold();
			group = null;
		};
		for (const made of shown.slice(from + 1)) {
			const { part, element } = made;
			if (part.kind === "more" || part.kind === "end") {
				close();
				if (part.kind === "more") group = { ...made, hit: false };
			} else if (TOGETHER[part.kind]) {
				const has = `${part.label} ${part.hint ?? ""}`.toLowerCase().includes(wanted);
				hides(element, !has);
				if (has && group) group.hit = true;
			} else if (element) hides(element, !!wanted);
		}
		close();
	}

	function build(parts) {
		shown = [];
		const top = [];
		const onTop = { append: (element) => top.push(element) };
		let into = onTop;
		let together = null;
		/** What goes into each of the boxes, which is done once all of it is known. */
		const boxes = new Map();
		const had = files.get(of) ?? new Map();
		const have = new Map();
		const makeOf = (one) => KINDS[one.kind]?.(one, hands, of) ?? {};
		const makeTile = (part) => {
			const like = likeTile(part);
			const made = (!have.has(like) && had.get(like)) || makeOf(part);
			made.element.hidden = false;
			have.set(like, made);
			return made;
		};
		for (const part of parts) {
			const made = part.kind === "tile" && part.media ? makeTile(part) : withMoves(part, makeOf(part), makeOf, hands, of);
			shown.push(made);
			if (part.kind === "end" || part.kind === "more") into = onTop;
			if (!made.element) {
				together = null;
				continue;
			}
			made.element.dataset.key = part.key;
			const name = boxFor(part);
			if (name) {
				if (together?.className !== name) {
					// A tile that stays brings its box along, with those beside it.
					const old = made.element.parentNode;
					together = old?.className === name && !boxes.has(old) ? old : make("div", { className: name });
					into.append(together);
					boxes.set(together, []);
				}
				boxes.get(together).push(made.element);
			} else {
				together = null;
				into.append(made.element);
			}
			if (made.below) into.append(made.below);
			if (made.inside) into.append((into = made.inside));
		}
		files.set(of, have);
		for (const [one, inside] of boxes) stand(one, inside);
		stand(box, top);
	}

	function refresh() {
		for (const { part, set } of shown) if (part) set?.(part);
	}

	/** Brings a part to the top of what can be seen, unfolded and out of what is folded; a field gets the keys. Answers whether it is here. */
	function reveal(key) {
		const at = shown.findIndex(({ part }) => part?.key === key);
		if (at < 0) return false;
		const outer = shown.slice(0, at + 1).findLast(({ part }) => part?.kind === "more" || part?.kind === "end");
		if (outer?.part.kind === "more") {
			unfold(of, outer.part.key);
			outer.fold();
		}
		shown[at].element?.scrollIntoView({ block: "start" });
		if (shown[at].part.kind === "field") shown[at].element?.querySelector("input")?.focus({ preventScroll: true });
		return true;
	}

	/** The pictures of tiles come one after the other, as those of the film strips do (film.js). */
	function drawTiles() {
		for (const { draw } of shown) draw?.();
	}
	return { show, refresh, reveal, drawTiles };
}

/** Brings the elements of `box` to these, in this order, and leaves alone what stands right: taking a list out and putting it back lays all of it out again. */
function stand(box, wanted) {
	const stay = new Set(wanted);
	for (const one of [...box.childNodes]) if (!stay.has(one)) one.remove();
	let next = box.firstChild;
	for (const one of wanted) {
		if (one === next) next = next.nextSibling;
		else box.insertBefore(one, next);
	}
}

/** All that the tile of a file is made with. Its words are set each time. */
const likeTile = ({ key, twice, media: id, drag, draws, shape, letters, picture: address, opens, many }) => JSON.stringify([key, twice, id, drag, draws, shape, letters, address, opens, !!many, inHand().fingers]);

/** What makes a part another element, and not the same one with other words. */
const shapeOf = (part) => [
	part.kind,
	part.key,
	part.least !== undefined && part.most !== undefined,
	!!part.unit,
	!!part.keyed,
	part.moves ? [!!part.moves.color, (part.moves.inside ?? []).map(shapeOf)] : 0,
	!!part.none,
	part.kind === "tile" ? (part.media ?? part.draws) : 0,
	part.kind === "text" ? part.side : 0,
	!!part.play,
	!!part.reorder,
	!!part.opens,
	part.sign,
	!!part.bare,
	!!part.half,
];

/** Plays a part of a recording by itself (watch.js). */
function playButton() {
	const element = make("button", { type: "button", className: "signed" }, sign("play"));
	let what = null;
	let on = false;
	element.addEventListener("click", () => watch(what));
	return {
		element,
		set(next, label) {
			what = next;
			element.ariaLabel = `${say("Play", "Putar")}: ${label}`;
		},
		draw() {
			if (on === isWatched(what)) return;
			on = !on;
			element.replaceChildren(sign(on ? "pause" : "play"));
		},
	};
}

/** A label at the left and its controls at the right. */
function row(kind, ...controls) {
	const name = make("span", { className: "name" });
	const element = make("div", { className: `row ${kind}` }, name, ...controls);
	return { element, name };
}

/** The mark that sets a keyframe at the playhead, or takes it away. */
function markOf({ key, keyed }, { press }) {
	if (!keyed) return null;
	const mark = make("button", { type: "button", className: "mark" }, sign("key"));
	mark.addEventListener("click", () => mark.ariaDisabled === "true" || press(`keyed ${key}`));
	return mark;
}
function setMark(mark, { label, keyed }) {
	if (!mark) return;
	mark.ariaPressed = String(keyed === "on");
	mark.ariaLabel = `${label}: keyframe`;
	// The playhead is beside the clip: the mark stays where it is, and waits.
	setOff(mark, keyed !== "away");
}

/**
 * One of the page's own fields: told when it is left or Enter is pressed, and only when it changed. `isLive`: also while
 * it is typed in, as a value that is held, so the film shows it at once and all of it is one step in the end.
 */
function field(input, { hold, settle, drop, back }, key, enter, isLive = false) {
	let kept = "";
	const done = () => {
		if (!input.isConnected || input.value === kept) return;
		kept = input.value;
		settle(key(), input.value);
	};
	input.addEventListener("focusout", done);
	if (isLive)
		input.addEventListener("input", () => {
			// Nothing is no text yet: until more is typed the film has the words of before.
			if (input.value === kept || !input.value.trim()) drop();
			else hold(key(), input.value, true);
		});
	input.addEventListener("keydown", (event) => {
		if (event.isComposing) return;
		if (event.key === "Escape") {
			// Words that are seen already stay, as after a press beside the field. Undo takes them back.
			if (!isLive) input.value = kept;
		} else if (event.key !== "Enter" || !enter(event)) return;
		event.preventDefault();
		event.stopPropagation();
		back();
	});
	const typing = () => document.activeElement === input && input.value !== kept;
	const set = (text) => {
		if (typing()) return;
		kept = text;
		if (input.value !== text) input.value = text;
	};
	return { set, typing };
}

/** Lets a heading be dragged in its list, by a mouse or a pen: a finger scrolls, and has Earlier and Later. Answers whether the click that comes now ended a drag. */
function pullsUpAndDown(element, key, order) {
	let from = null;
	let moving = false;
	let ended = false;
	const stop = () => {
		from = null;
		moving = false;
		element.classList.remove("held");
		removeEventListener("keydown", leave, true);
		order.cancel();
	};
	const leave = (event) => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		ended = true;
		stop();
	};
	element.addEventListener("pointerdown", ({ button, pointerType, clientY }) => {
		ended = false;
		if (!button && pointerType !== "touch") from = clientY;
	});
	element.addEventListener("pointermove", ({ clientY, pointerId }) => {
		if (from === null) return;
		if (!moving) {
			if (Math.abs(clientY - from) < PULL) return;
			moving = true;
			element.setPointerCapture(pointerId);
			element.classList.add("held");
			addEventListener("keydown", leave, true);
		}
		order.show(key, clientY);
	});
	element.addEventListener("pointerup", ({ clientY }) => {
		if (moving) {
			ended = true;
			order.done(key, clientY);
		}
		stop();
	});
	element.addEventListener("pointercancel", stop);
	return () => ended;
}

const KINDS = {
	text({ side }) {
		const element = make(side === "title" ? "h3" : "p", { className: `text ${side ?? ""}` });
		return { element, set: ({ label }) => setText(element, label) };
	},
	/** Where files can be dropped, as large as a hand needs: a press on it chooses them. */
	landing({ key }, { press }) {
		const label = make("span");
		const element = make("button", { type: "button", className: "landing" }, sign("import"), label);
		element.addEventListener("click", () => press(key));
		return { element, set: ({ label: text }) => setText(label, text) };
	},
	button({ key, sign: drawn, bare }, { press }) {
		const label = make("span", { className: "label", hidden: !!bare });
		const now = make("span", { className: "side" });
		const element = make("button", { type: "button" }, ...(drawn ? [sign(drawn)] : []), label, now);
		element.addEventListener("click", () => element.ariaDisabled === "true" || press(key));
		return {
			element,
			set({ label: text, side = "", on }) {
				setText(label, text);
				if (bare && element.title !== text) element.ariaLabel = element.title = text;
				const inUse = side === "now";
				setText(now, inUse ? "" : side);
				now.hidden = inUse || !side;
				element.ariaCurrent = inUse ? "true" : null;
				setOff(element, on);
			},
		};
	},
	switch(first, hands) {
		const button = make("button", { type: "button", className: "row switch", role: "switch" });
		const name = make("span", { className: "name" });
		button.append(name, make("span", { className: "knob" }));
		button.addEventListener("click", () => button.ariaDisabled === "true" || hands.press(first.key));
		const mark = markOf(first, hands);
		return {
			element: mark ? make("div", { className: "marked" }, button, mark) : button,
			set(part) {
				setText(name, part.label);
				button.ariaChecked = String(part.side === "on");
				setOff(button, part.on);
				setMark(mark, part);
			},
		};
	},
	field({ key }, hands) {
		const input = make("input", { type: "text", dir: "auto", autocomplete: "off", spellcheck: false });
		const { element, name } = row("field", input);
		const { set, typing } = field(input, hands, () => key, () => true);
		return {
			element,
			typing,
			set({ label, side = "", hint = "", wide, on }) {
				setText(name, label);
				element.classList.toggle("wide", !!wide);
				input.ariaLabel = label;
				input.placeholder = hint;
				input.disabled = on === false;
				set(side);
			},
		};
	},
	lines({ key }, hands) {
		const input = make("textarea", { dir: "auto", rows: 3, spellcheck: false });
		const element = make("div", { className: "lines" }, input);
		const { set, typing } = field(input, hands, () => key, (event) => event.ctrlKey || event.metaKey, true);
		return {
			element,
			typing,
			set({ label, side = "", on }) {
				input.ariaLabel = label;
				input.placeholder = label;
				input.disabled = on === false;
				set(side);
			},
		};
	},
	number,
	choice(part, hands, feature) {
		if (feature === "place" && part.key === "ramp") return rampsPart(part, hands);
		const [{ key, font }, { settle }] = [part, hands];
		const list = make("select");
		const { element, name } = row("choice", list);
		let items = "";
		list.addEventListener("change", () => settle(key, list.value));
		return {
			element,
			set(part) {
				setText(name, part.label);
				list.ariaLabel = part.label;
				list.disabled = part.on === false;
				const now = JSON.stringify(part.items);
				if (now !== items) {
					items = now;
					list.replaceChildren(
						...part.items.map((item) => {
							const option = make("option", { value: item.key, textContent: item.label });
							if (font) option.style.fontFamily = `${JSON.stringify(item.key)}, system-ui`;
							return option;
						}),
						make("option", { value: "", textContent: "–", hidden: true }),
					);
				}
				// The last one, a dash, where nothing is in use or the selected clips differ.
				const at = part.items.findIndex((item) => item.key === part.side);
				const used = at < 0 ? part.items.length : at;
				if (list.selectedIndex !== used) list.selectedIndex = used;
				if (font) list.style.fontFamily = at < 0 ? "" : `${JSON.stringify(part.items[at].key)}, system-ui`;
			},
		};
	},
	color(first, hands) {
		const { key, none } = first;
		const { hold, settle, isHeld } = hands;
		const mark = markOf(first, hands);
		const swatch = make("input", { type: "color" });
		const off = make("button", { type: "button", className: "signed" }, sign("off"));
		const { element, name } = row("color", ...(none ? [off] : []), swatch, ...(mark ? [mark] : []));
		swatch.addEventListener("input", () => {
			swatch.classList.remove("none");
			hold(key, swatch.value);
		});
		swatch.addEventListener("change", () => settle(key, swatch.value));
		off.addEventListener("click", () => settle(key, ""));
		return {
			element,
			set(part) {
				const { label, side = "", on } = part;
				setMark(mark, part);
				setText(name, label);
				swatch.ariaLabel = label;
				swatch.disabled = on === false;
				off.ariaLabel = `${label}: 0`;
				off.hidden = !side;
				if (isHeld(key)) return;
				swatch.classList.toggle("none", !side);
				if (side && swatch.value !== side.toLowerCase()) swatch.value = side.toLowerCase();
			},
		};
	},
	sample({ key }, { press }) {
		const word = make("span", { className: "word" });
		const cross = make("span", { className: "away", hidden: true }, sign("close"));
		const element = make("button", { type: "button", className: "sample" }, word, cross);
		/** What its cross presses: the same as the Delete key. */
		let gone = "";
		element.addEventListener("click", ({ target }) => {
			if (gone && cross.contains(target)) press(gone);
			else if (element.ariaDisabled !== "true") press(key);
		});
		element.addEventListener("keydown", (event) => {
			if (!gone || (event.key !== "Delete" && event.key !== "Backspace")) return;
			event.preventDefault();
			event.stopPropagation();
			const next = element.nextElementSibling ?? element.previousElementSibling;
			keysTo(element, next?.dataset.key);
			press(gone);
		});
		return {
			element,
			set({ label, shows, look = {}, side, on, away = "", awayLabel = "" }) {
				gone = away;
				cross.hidden = !away;
				cross.title = awayLabel;
				if (away) element.setAttribute("aria-keyshortcuts", "Delete");
				else element.removeAttribute("aria-keyshortcuts");
				element.ariaLabel = label;
				element.ariaCurrent = side === "now" ? "true" : null;
				setOff(element, on);
				drawSample(word, shows ?? label, look);
			},
		};
	},
	tile,
	search(_, { find, back }, feature) {
		const input = make("input", { type: "search", dir: "auto", autocomplete: "off", spellcheck: false });
		input.value = looked.get(feature) ?? "";
		input.addEventListener("input", () => {
			looked.set(feature, input.value);
			find();
		});
		input.addEventListener("keydown", (event) => {
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			if (!input.value) return back();
			input.value = "";
			looked.delete(feature);
			find();
		});
		return {
			element: make("div", { className: "search" }, sign("search"), input),
			set({ label }) {
				input.ariaLabel = label;
				input.placeholder = label;
			},
		};
	},
	more({ key, side, play, reorder }, { order }, feature) {
		const name = make("span", { className: "label" });
		const end = make("span", { className: "side" });
		const element = make("button", { type: "button", className: "more" }, sign("next"), name, end);
		const player = play && playButton();
		const inside = make("div", { className: "inside" });
		const id = `${feature} ${key}`;
		const show = () => {
			const open = folded.get(id) ?? side === "open";
			element.ariaExpanded = String(open);
			inside.hidden = !open;
		};
		const dragged = reorder && pullsUpAndDown(element, key, order);
		element.addEventListener("click", () => {
			if (dragged?.()) return;
			folded.set(id, element.ariaExpanded !== "true");
			show();
		});
		show();
		return {
			element: player ? make("div", { className: "plays" }, element, player.element) : element,
			inside,
			fold: show,
			set({ label, side: now, play: what }) {
				setText(name, label);
				setText(end, now === "open" ? "" : (now ?? ""));
				player?.set(what, label);
			},
			draw: player?.draw,
		};
	},
	curve: curvePart,
	easing: easingPart,
	bands: bandsPart,
	/** The box itself is over the preview. Here stands how large it is. */
	area({ key }, { hold, settle, isHeld }) {
		const size = make("span", { className: "size" });
		const { element, name } = row("area", size);
		const text = (rect) => rect.map((share) => Number(share.toFixed(4))).join(" ");
		let now = [0, 0, 1, 1];
		let differs = false;
		const show = (rect) => {
			now = rect;
			setText(size, `${Math.round(rect[2] * 100)} × ${Math.round(rect[3] * 100)} %`);
		};
		const given = {
			element,
			key,
			now: () => now,
			hold(rect) {
				show(rect);
				hold(key, text(rect));
			},
			settle(rect) {
				show(rect);
				settle(key, text(rect));
			},
		};
		return {
			element,
			set({ label, clip, side = "", on, turn, loose, shape }) {
				setText(name, label);
				setOff(element, on);
				Object.assign(given, { clip, label, turn, loose, shape });
				const read = side.split(" ").map(Number);
				// The clips that are selected have different ones.
				differs = !side;
				if (differs) setText(size, "–");
				else if (!isHeld(key) && read.length === 4 && read.every(Number.isFinite)) show(read);
			},
			draw() {
				if (element.ariaDisabled !== "true" && !differs) showArea(given);
			},
		};
	},
	/** The parts of a model are lines over the preview. Here stands what one does with them. */
	pose({ key }, { hold, settle, drop }) {
		const element = make("p", { className: "text quiet" });
		const given = { element, hold: (text) => hold(key, text), settle: (text) => settle(key, text), choose: (name) => settle("part", name), drop };
		return {
			element,
			set({ label, clip, items, side = "" }) {
				setText(element, label);
				Object.assign(given, { clip, items, now: side });
			},
			draw: () => showPose(given),
		};
	},
	pick({ key, sign: drawn = "pick" }, { settle }) {
		const label = make("span", { className: "label" });
		const element = make("button", { type: "button", className: "pick", ariaPressed: "false" }, sign(drawn), label);
		let part = null;
		element.addEventListener("click", () => {
			if (element.ariaDisabled === "true") return;
			if (element.ariaPressed === "true") return stopPicking();
			element.ariaPressed = "true";
			pick({
				element,
				clip: part.clip,
				color: !!part.color,
				done: (text) => settle(key, text),
				ends: () => (element.ariaPressed = "false"),
			});
		});
		return {
			element,
			set(next) {
				part = next;
				setText(label, next.label);
			},
			/** Only a clip that is in the picture now can be clicked on. */
			draw: () => setOff(element, part.on !== false && !!placeOf(part.clip)),
		};
	},
	/** One drag over the preview draws it. */
	draw({ key, shape }, { settle }) {
		const label = make("span", { className: "label" });
		const element = make("button", { type: "button", className: "drawn", ariaPressed: "false" }, sign(`draw-${shape}`), label);
		element.addEventListener("click", () => {
			if (element.ariaDisabled === "true") return;
			if (element.ariaPressed === "true") return stopDrawing();
			element.ariaPressed = "true";
			startDrawing({ element, shape, done: (text) => settle(key, text), ends: () => (element.ariaPressed = "false") });
		});
		return {
			element,
			set({ label: text, on }) {
				setText(label, text);
				setOff(element, on);
			},
		};
	},
	/** A mask of a shape of one's own: a button to draw one, or what one does with its corners, which are over the preview. */
	corners({ key, side }, { hold, settle }) {
		if (side === undefined) {
			const label = make("span", { className: "label" });
			const element = make("button", { type: "button", className: "pick", ariaPressed: "false" }, sign("edit"), label);
			let part = null;
			element.addEventListener("click", () => {
				if (element.ariaDisabled === "true") return;
				if (element.ariaPressed === "true") return stopMask();
				element.ariaPressed = "true";
				startMask({ element, clip: part.clip, done: (text) => settle(key, text), ends: () => (element.ariaPressed = "false") });
			});
			return {
				element,
				set(next) {
					part = next;
					setText(label, next.label);
				},
				/** Only a clip that is in the picture now can be drawn on. */
				draw: () => setOff(element, part.on !== false && !!placeOf(part.clip)),
			};
		}
		const element = make("p", { className: "text quiet" });
		const given = { element, key, hold: (text) => hold(key, text), settle: (text) => settle(key, text) };
		return {
			element,
			set({ label, clip, side: now, x, y, scale, turn }) {
				setText(element, label);
				Object.assign(given, { clip, side: now, x, y, scale, turn });
			},
			draw: () => showCorners(given),
		};
	},
	/** The box and the side are chosen over the preview. */
	face({ key, sign: drawn }, { settle }) {
		const label = make("span", { className: "label" });
		const element = make("button", { type: "button", className: "pick", ariaPressed: "false" }, ...(drawn ? [sign(drawn)] : []), label);
		let part = null;
		element.addEventListener("click", () => {
			if (element.ariaDisabled !== "true") openHalves({ ...part, second: Number(part.second), element, done: (text) => settle(key, text) });
		});
		return {
			element,
			set(next) {
				part = next;
				setText(label, next.label);
				if (next.tip) element.dataset.tip = next.tip;
				setOff(element, next.on);
			},
		};
	},
	meter: downPart,
	end: () => ({}),
	space: () => ({ element: make("div", { className: "break" }) }),
};

/** How many places after the point a step has. */
const places = (step) => (String(step).split(".")[1] ?? "").length;
/** A number as it is read: one digit after the point, or as many as its step has, and none more from a thousand on. The value itself keeps all of its digits. */
const readable = (text, step) => (text === "" || !Number.isFinite(Number(text)) ? text : String(Number(Number(text).toFixed(Math.abs(text) >= 1000 ? places(step) : Math.max(1, places(step))))));
const unitOf = (unit) => (unit === "s" ? say("s", "dtk") : unit);

function number(first, hands) {
	const { key, least, most, unit, byFactor } = first;
	// What is typed or pulled may go further than the slider, where the setting can.
	const { lowest = least, highest = most } = first;
	const { place, value: valueAt } = slid(byFactor);
	const { hold, settle, isHeld, back } = hands;
	const input = make("input", { type: "text", inputMode: "decimal", autocomplete: "off", role: "spinbutton" });
	const slider = !first.half && least !== undefined && most !== undefined ? make("input", { type: "range", min: place(least), max: place(most), tabIndex: -1 }) : null;
	const mark = markOf(first, hands);
	const after = make("span", { className: "unit" });
	const controls = [slider, make("span", { className: "box" }, ...(first.half ? [sign("pull")] : []), input, ...(unit ? [after] : [])), mark];
	const { element, name } = row("number", ...controls.filter(Boolean));
	let step = 1;
	let kept = "";
	/** Where the clips differ: the value of the first, from which a step or a pull goes on. */
	let start = "";
	/** The value that is shown, with all of its digits. */
	let value = "";
	const fit = (value) => {
		const low = Math.max(value, lowest ?? -Infinity);
		return String(Number(Math.min(low, highest ?? Infinity).toFixed(places(step))));
	};
	/** One step further than a number, or `by` of them. */
	const further = (from, by, isFast) => fit(Number(from) + by * stepAt(from, step, byFactor) * (isFast ? 10 : 1));
	const isTyped = () => input.value !== readable(value, step);
	/** What is in the field, or null when that is no number. */
	const given = () => {
		if (!isTyped()) return value === "" ? null : value;
		const typed = Number.parseFloat(input.value.trim().replace(",", "."));
		return Number.isFinite(typed) ? fit(typed) : null;
	};
	const draw = (text) => {
		value = text;
		const written = readable(text, step);
		if (input.value !== written) input.value = written;
		input.ariaValueNow = text || null;
		if (!slider) return;
		// Without a value, where the clips differ, the slider waits in the middle.
		const [low, high] = [place(least), place(most)];
		const at = text === "" ? (low + high) / 2 : place(text);
		slider.value = at;
		slider.ariaValueText = written;
		slider.style.setProperty("--at", `${Math.min(100, Math.max(0, (100 * (at - low)) / (high - low || 1)))}%`);
		slider.classList.toggle("differ", text === "");
	};
	const pull = (text) => {
		draw(text);
		hold(key, text);
	};
	const done = () => {
		if (!input.isConnected || isHeld(key) || !isTyped()) return;
		const text = given();
		if (text === null || text === kept) return draw(kept);
		kept = text;
		draw(text);
		settle(key, text);
	};
	if (slider) {
		slider.step = "any";
		slider.addEventListener("input", () => {
			const there = valueAt(slider.value);
			const by = stepAt(there, step, byFactor);
			pull(fit(Math.round(there / by) * by));
		});
		slider.addEventListener("change", () => isHeld(key) && settle(key, value));
		slider.addEventListener("keydown", (event) => {
			const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
			if (!by) return;
			event.preventDefault();
			pull(further(value === "" && start ? start : valueAt(slider.value), by, event.shiftKey));
		});
		slider.addEventListener("keyup", () => isHeld(key) && settle(key, value));
	}
	input.addEventListener("focus", () => input.select());
	input.addEventListener("focusout", () => {
		if (isHeld(key)) settle(key, value);
		else done();
	});
	input.addEventListener("keydown", (event) => {
		if (event.isComposing) return;
		const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
		if (by) {
			event.preventDefault();
			const from = given() ?? (kept || start || fit(0));
			pull(further(from, by, event.shiftKey));
			return;
		}
		if (event.key !== "Enter" && event.key !== "Escape") return;
		if (event.key === "Escape") draw(kept);
		event.preventDefault();
		event.stopPropagation();
		back();
	});
	input.addEventListener("keyup", (event) => {
		if (event.key.startsWith("Arrow") && isHeld(key)) settle(key, value);
	});
	// The number itself is pulled to the side, as in every editor; a press without a move types in it.
	input.addEventListener("pointerdown", (event) => {
		if (event.button || document.activeElement === input || input.disabled) return;
		event.preventDefault();
		const from = Number(given() ?? (start || fit(0)));
		let moved = false;
		const move = ({ clientX, shiftKey }) => {
			const by = clientX - event.clientX;
			if (!moved && Math.abs(by) < (event.pointerType === "touch" ? PULL_FINGER : PULL)) return;
			moved = true;
			pull(further(from, Math.round(by), shiftKey));
		};
		let isCut = false;
		const cut = () => (isCut = true);
		const end = () => {
			input.removeEventListener("pointermove", move);
			input.removeEventListener("pointercancel", cut);
			// A finger that scrolls the panel began on it: nothing is to be typed.
			if (!moved && !isCut) input.focus({ preventScroll: true });
		};
		input.setPointerCapture(event.pointerId);
		input.addEventListener("pointermove", move);
		input.addEventListener("pointercancel", cut);
		input.addEventListener("lostpointercapture", end, { once: true });
	});
	const typing = () => document.activeElement === input && isTyped();
	return {
		element,
		typing,
		set(part) {
			step = Number(part.step ?? 1) || 1;
			setText(name, part.label);
			setText(after, unitOf(unit));
			input.ariaLabel = part.label;
			if (lowest !== undefined) input.ariaValueMin = lowest;
			if (highest !== undefined) input.ariaValueMax = highest;
			start = String(part.first ?? "");
			input.disabled = part.on === false;
			if (slider) {
				slider.ariaLabel = part.label;
				slider.disabled = part.on === false;
			}
			setMark(mark, part);
			if (isHeld(key) || typing()) return;
			kept = String(part.side ?? "");
			draw(kept);
		},
	};
}

/** Gives the keys to the part `key` of the same panel, once `element` is gone from it. */
function keysTo(element, key) {
	const box = element.closest("#bin, #settings") ?? element.parentElement;
	const until = performance.now() + 2000;
	const look = () => {
		if (element.isConnected) return void (performance.now() < until && requestAnimationFrame(look));
		box.querySelector(`[data-key="${CSS.escape(key ?? "")}"]`)?.focus();
	};
	requestAnimationFrame(look);
}

/** The label of a sample in its text style. Widths are shares of the size of the letters. */
function drawSample(word, label, look) {
	const wanted = JSON.stringify([label, look]);
	if (word.dataset.look === wanted) return;
	word.dataset.look = wanted;
	const { font, color, bold, upper, outline, outlineWidth = 0, background, radius = 0, shadow, spoken, important, thick } = look;
	const mark = spoken ?? important;
	const words = label.split(" ");
	word.replaceChildren(
		...words.flatMap((text, i) => {
			const part = make("span", { textContent: text });
			// The second word stands for the one that is being said.
			if (i === 1 && mark) part.style.color = mark;
			return i ? [" ", part] : [part];
		}),
	);
	Object.assign(word.style, {
		fontFamily: font ? `${JSON.stringify(font)}, system-ui` : "",
		color: color ?? "",
		fontWeight: bold ? "700" : "400",
		textTransform: upper ? "uppercase" : "",
		webkitTextStroke: outline && outlineWidth ? `${2 * outlineWidth}em ${outline}` : "",
		background: background ?? "",
		borderRadius: background ? `${radius / 100}em` : "",
		// The side of thick letters is one shadow behind the other.
		textShadow: thick ? [1, 2, 3, 4].map((n) => `${n * 0.03}em ${n * 0.025}em 0 #8d95a3`).join(", ") : shadow ? "0 0.06em 0.18em rgb(0 0 0 / 0.75)" : "",
		transform: thick ? "perspective(5em) rotateY(-14deg)" : "",
	});
}

/** What a file without a film strip is drawn as. */
const DRAWINGS = { image: "image", lut: "effect", model: "model" };

/** Milliseconds from one picture of a transition that plays to the next. */
const EACH = 80;

/** The tiles that can be seen: only those get a picture of what they do. */
const inView = new WeakSet();
const watcher = new IntersectionObserver((seen) => {
	for (const { target, isIntersecting } of seen) isIntersecting ? inView.add(target) : inView.delete(target);
	wake();
});

/** `twice` is the key that a double press gives in place of its own, and `opens` says that one press does what there is to do. `many(key)` is there for one that can be chosen with others, and says whether it is (chosen.js). */
function tile({ key, twice = key, media: id, drag, draws, shape, letters, picture: address, opens: isMissing, many }, { press }, feature) {
	const picture = make("canvas", shape || address ? { width: 256, height: 144 } : { width: 128, height: 72 });
	const corner = make("span", { className: "side" });
	const add = make("span", { className: "add" }, sign("add"));
	const name = make("span", { className: "label" });
	const face = make("span", { className: "face" }, picture, corner, add);
	const element = make("button", { type: "button", className: "tile" }, face, name);
	let drawn = "";
	/** Where the sound of the tile is, for one that can be heard. */
	let sound = "";
	const source = () => sound || (media.get(id)?.what === "sound" && media.get(id).url) || "";
	const show = (found) => {
		face.querySelector("svg.kind")?.remove();
		picture.getContext("2d").drawImage(found, 0, 0, picture.width, picture.height);
	};
	/** What a press on it does is tried on a picture, where nothing else shows it. */
	const isTried = !id && drag && !draws && !shape && !letters && !address;
	if (isTried) watcher.observe(element);
	/** The pointer is on a transition: it plays there. */
	let plays = 0;
	const isCut = isTried && key.startsWith("cut:");
	function play(at) {
		if (!plays || !element.isConnected) return void (plays = 0);
		const all = playedOf(feature, key);
		if (all?.length) show(all[at % all.length]);
		plays = setTimeout(() => play(all?.length ? at + 1 : 0), EACH);
	}
	element.addEventListener("pointerenter", ({ pointerType }) => {
		if (!isCut || plays || pointerType === "touch" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		plays = -1;
		play(0);
	});
	element.addEventListener("pointerleave", () => {
		if (!plays) return;
		clearTimeout(plays);
		plays = 0;
		const found = tried(feature, key);
		if (found) show(found);
	});
	if (address) {
		const own = new Image();
		own.onload = () => show(own);
		own.src = new URL(address, import.meta.url);
	}
	if (letters) face.prepend(make("span", { className: "letters emoji", textContent: letters }));
	const does = (which = key) => element.ariaDisabled === "true" || press(which);
	// A folder opens with one press. The second of a double press would fall on what is in it. And of a file that is gone
	// there is nothing to take hold of: a press looks for it.
	const opens = isMissing || (!!draws && !drag);
	element.classList.toggle("opens", !!opens);
	if (many) element.dataset.many = "";
	// So is a shape, an emoji or a character added with one, as a text is, and an effect or a transition is put on: what it
	// does shows on the tile already, so there is nothing to look at first. A sound is heard first, and one that was found
	// and can't be heard before it is fetched is not fetched by a press that wanted to hear it.
	const once = opens || !!shape || !!letters || !!address || (isTried && (isCut || feature === "looks"));
	element.addEventListener("click", (event) => {
		if (once) return void (event.detail < 2 && does());
		// The plus, or the keyboard. A plain press only takes hold of the tile.
		if (event.detail === 0 || event.target.closest(".add")) does();
		// A finger has no second button and no other way to hold a tile: a sound is heard, a file is opened, the rest is done.
		else if (inHand().fingers && !source()) does(twice);
		else if (source()) listen(source());
	});
	element.addEventListener("dblclick", (event) => once || event.ctrlKey || event.metaKey || event.shiftKey || inHand().fingers || event.target.closest(".add") || does(twice));
	// A long press is for its menu there.
	element.draggable = !!drag && !inHand().fingers;
	element.addEventListener("dragstart", (event) => {
		dragged = { feature, key };
		event.dataTransfer.setData(TILE, JSON.stringify(dragged));
		event.dataTransfer.effectAllowed = "copy";
		event.dataTransfer.setDragImage(face, 20, 20);
	});
	element.addEventListener("dragend", () => (dragged = null));
	return {
		element,
		set({ label, side = "", hint, on, listen: from }) {
			if (many) element.ariaPressed = many(key) ? "true" : null;
			sound = from ?? "";
			setText(name, label);
			if (hint) element.dataset.tip = hint;
			setText(corner, side);
			corner.hidden = !side;
			element.ariaLabel = side ? `${label}, ${side}` : label;
			setOff(element, on);
		},
		draw() {
			if (letters || address) return;
			if (shape) {
				if (!drawn && paintShape(picture, shape)) drawn = "shape";
				return;
			}
			const file = media.get(id);
			const film = file?.film;
			if (file?.what === "model") {
				watcher.observe(element);
				const found = inView.has(element) && modelPicture(file);
				if (found && drawn !== file.url) {
					drawn = file.url;
					show(found);
				}
				if (drawn === file.url) return;
			}
			if (!film?.count || file.what === "model") {
				const found = isTried && !sound && (inView.has(element) || drawn === "tried") ? tried(feature, key) : null;
				if (found) {
					if (drawn !== "tried") show(found);
					drawn = "tried";
					return;
				}
				if (file?.font) {
					if (drawn === file.font.family) return;
					drawn = file.font.family;
					face.querySelector(".letters")?.remove();
					const letters = make("span", { className: "letters", textContent: "Aa" });
					letters.style.fontFamily = `${JSON.stringify(drawn)}, system-ui`;
					face.prepend(letters);
					return;
				}
				const plays = source() && source() === heard();
				const drawing = draws ?? (plays ? "pause" : sound ? "sound" : id ? (DRAWINGS[file?.what] ?? (document.body.classList.contains("cards") ? "own-sound" : "sound")) : "effect");
				if (drawn !== drawing) {
					drawn = drawing;
					face.querySelector("svg.kind")?.remove();
					const kind = sign(drawing);
					kind.classList.add("kind");
					face.prepend(kind);
				}
				return;
			}
			const at = film.first + Math.floor(film.count / 4);
			if (drawn === `${at}`) return;
			const found = pictures.get(at);
			if (!found) return;
			// Another moment of the file stands in until the right one is there.
			if (pictures.has(at)) drawn = `${at}`;
			show(found);
		},
	};
}
