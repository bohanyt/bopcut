// How a person chooses several files of Media: with Ctrl or Shift and a press, with a box pulled over the empty ground,
// with Ctrl+A once one is chosen, or with Shift and the arrow keys; under fingers from the menu of a file on, and then each tap chooses one.
// What is chosen is in chosen.js.
import { onFrame } from "./bridge.js";
import { allChosen, choose, choosesFrom, hasTiles, isChosen, keyOf, nowChosen, stretch, tileAt, tiles, toggle } from "./chosen.js";
import { held } from "./hands.js";
import { keysFirst, toEditor, toolOf, typesIn } from "./keys.js";
import { TILE } from "./panel.js";
import { undoesRemoval } from "./removing.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

/** A box begins after so many points; less is a press. */
const PULL = 4;
/** So many points a frame the files go by at most, when the box is pulled past their edge. */
const FAST = 24;

/**
 * Whether a press brought the keys to the files. Then those that play and cut are still the timeline's. The browser's
 * `:focus-visible` tells it only at the moment the keys come: it can hold from the next key on.
 */
let byPress = false;
let pressedIn = null;
function pressed(is) {
	byPress = is;
	pressedIn.toggleAttribute("data-pressed", is);
}

/** Under fingers: a row below the files with how many are chosen, and what to do with them. */
function rowBelow({ add, goes, menu, offers }) {
	const count = Object.assign(document.createElement("span"), { role: "status" });
	const button = (name, drawn, does) => {
		const made = Object.assign(document.createElement("button"), { type: "button", className: drawn ? "signed" : "go" });
		if (drawn) made.append(sign(drawn));
		made.dataset.key = name;
		made.addEventListener("click", does);
		return made;
	};
	const close = button("chosen none", "close", () => choose([]));
	const go = button("chosen add", "", () => add(allChosen()));
	const more = button("chosen menu", "menu", (event) => {
		// The panel around it would give the keys back to the timeline (chrome.js), and the menu has them now.
		event.stopPropagation();
		menu(allChosen(), more);
	});
	const row = Object.assign(document.createElement("div"), { id: "chosen", role: "toolbar", hidden: true });
	row.append(close, count, go, more);
	return {
		row,
		show() {
			row.hidden = !nowChosen().taps || !hasTiles();
			// It stands where the bar of a phone is else (phone.css).
			row.parentNode.classList.toggle("choosing", !row.hidden);
			if (row.hidden) return;
			const all = allChosen();
			// They are gone, as after they were removed.
			if (!all.length) return choose([]);
			count.textContent = say(`${all.length} chosen`, `${all.length} dipilih`);
			go.textContent = say("Add", "Tambah");
			go.hidden = !all.some(goes);
			more.hidden = !offers(all);
			close.ariaLabel = say("Choose none", "Batal pilih");
			more.ariaLabel = say("Menu of the chosen files", "Menu file yang dipilih");
			row.ariaLabel = say("Chosen files", "File yang dipilih");
		},
	};
}

/**
 * Lets several files be chosen in `panel`. `acts`: what is done with the keys of some, `{ add, remove, menu(keys, beside),
 * goes(key), offers(keys) }`; `goes` says whether a file has a place on the timeline, `offers` whether the menu has a line for them.
 */
export function choosesIn(panel, acts) {
	const bar = rowBelow(acts);
	choosesFrom(panel, bar.show);
	panel.after(bar.row);
	// A press beside the files leaves the keys with them.
	panel.tabIndex = -1;
	pressedIn = panel;
	panel.addEventListener("pointerdown", () => pressed(true), true);
	panel.addEventListener("focusin", ({ target }) => pressed(!target.matches(":focus-visible")));
	// Another tab of the bin has no files, and other files come and go, in a box that stays.
	new MutationObserver(bar.show).observe(panel, { childList: true, subtree: true });
	let opened = -1;
	onFrame(({ state }) => {
		if (state.opened === opened) return;
		opened = state.opened;
		if (nowChosen().keys.length) setTimeout(() => choose([]));
	});

	// Before the tile itself hears of it. One that is taken here does nothing else.
	panel.addEventListener(
		"click",
		(event) => {
			const tile = tileAt(event.target);
			if (!tile) return;
			const key = keyOf(tile);
			const adds = event.ctrlKey || event.metaKey;
			if (event.shiftKey) stretch(key, adds);
			else if (adds || nowChosen().taps) toggle(key);
			// The plus of one of several is for all of them, and so are Enter and Space.
			else if ((!event.detail || event.target.closest(".add")) && isChosen(key) && allChosen().length > 1) acts.add(allChosen());
			else return void (held().fingers || choose([key]));
			event.preventDefault();
			event.stopImmediatePropagation();
		},
		true,
	);
	// After the tile itself: it has put its own file there.
	panel.addEventListener("dragstart", (event) => {
		const tile = tileAt(event.target);
		if (!tile || event.defaultPrevented || !isChosen(keyOf(tile))) return;
		const keys = allChosen().filter(acts.goes);
		if (keys.length < 2) return;
		event.dataTransfer.setData(TILE, JSON.stringify({ feature: "media", key: keyOf(tile), keys }));
		const face = tile.querySelector(".face");
		const count = Object.assign(document.createElement("span"), { className: "count", textContent: keys.length });
		face.append(count);
		event.dataTransfer.setDragImage(face, 20, 20);
		// The browser takes the picture once this is over.
		setTimeout(() => count.remove());
	});

	const pulled = pullsBox(panel);
	keysFirst((event) => pulled(event) || takesKey(event, panel, acts));
}

/** A box pulled over the ground beside the files chooses those it touches. A finger scrolls there. Answers what hears the keys meanwhile. */
function pullsBox(panel) {
	const box = Object.assign(document.createElement("div"), { id: "pulled" });
	let now = null;
	function look() {
		const { left, top, right, bottom } = panel.getBoundingClientRect();
		const past = now.toY < top ? now.toY - top : now.toY > bottom ? now.toY - bottom : 0;
		if (past) panel.scrollTop += Math.max(-FAST, Math.min(FAST, past / 3));
		const y = now.y - panel.scrollTop;
		const area = { left: Math.min(now.x, now.toX), right: Math.max(now.x, now.toX), top: Math.min(y, now.toY), bottom: Math.max(y, now.toY) };
		const hit = tiles().filter((tile) => {
			const one = tile.getBoundingClientRect();
			return one.left < area.right && one.right > area.left && one.top < area.bottom && one.bottom > area.top;
		});
		const keys = [...new Set([...now.beside, ...hit.map(keyOf)])];
		if (keys.length !== nowChosen().keys.length || !keys.every(isChosen)) choose(keys, hit.length ? keyOf(hit.at(-1)) : now.start);
		const seen = { left: Math.max(left, area.left), top: Math.max(top, area.top), right: Math.min(right, area.right), bottom: Math.min(bottom, area.bottom) };
		Object.assign(box.style, { left: `${seen.left}px`, top: `${seen.top}px`, width: `${Math.max(0, seen.right - seen.left)}px`, height: `${Math.max(0, seen.bottom - seen.top)}px` });
	}
	const again = () => {
		look();
		now.frame = requestAnimationFrame(again);
	};
	/** `takes`: what the box chose stays. */
	function end(takes) {
		if (!now) return;
		cancelAnimationFrame(now.frame);
		if (!takes) choose(now.was, now.start);
		else if (now.frame) look();
		// A press on the ground lets go of all.
		else if (!now.adds) choose([]);
		box.remove();
		now = null;
	}
	panel.addEventListener("pointerdown", (event) => {
		const { target, button, pointerType, clientX: x, clientY, pointerId } = event;
		if (button || pointerType === "touch" || now || target.closest("button, input, select, textarea, label, a") || !hasTiles()) return;
		// The bar that scrolls.
		if (x >= panel.getBoundingClientRect().left + panel.clientLeft + panel.clientWidth) return;
		const adds = event.ctrlKey || event.metaKey || event.shiftKey;
		const { keys: was, from } = nowChosen();
		now = { x, y: clientY + panel.scrollTop, toX: x, toY: clientY, adds, was, beside: adds ? was : [], start: from, frame: 0 };
		panel.setPointerCapture(pointerId);
	});
	panel.addEventListener("pointermove", ({ clientX, clientY }) => {
		if (!now) return;
		Object.assign(now, { toX: clientX, toY: clientY });
		if (now.frame || Math.hypot(clientX - now.x, clientY + panel.scrollTop - now.y) < PULL) return;
		document.body.append(box);
		again();
	});
	panel.addEventListener("pointerup", () => end(true));
	panel.addEventListener("pointercancel", () => end(false));
	return ({ key }) => {
		if (!now || key !== "Escape") return false;
		end(false);
		return true;
	};
}

/** The tile an arrow key leads to. Up and down go to the one that is nearest in the next row. */
function beside(tile, key) {
	const all = tiles();
	const at = all.indexOf(tile);
	if (at < 0) return null;
	if (key === "Home") return all[0];
	if (key === "End") return all.at(-1);
	if (key === "ArrowLeft") return all[at - 1];
	if (key === "ArrowRight") return all[at + 1];
	const here = tile.getBoundingClientRect();
	const down = key === "ArrowDown";
	const rest = (down ? all.slice(at + 1) : all.slice(0, at).reverse()).map((one) => ({ one, box: one.getBoundingClientRect() })).filter(({ box }) => (down ? box.top >= here.bottom - 1 : box.bottom <= here.top + 1));
	const row = rest.filter(({ box }) => Math.abs(box.top - rest[0].box.top) < 2);
	return row.sort((a, b) => Math.abs(a.box.left - here.left) - Math.abs(b.box.left - here.left))[0]?.one;
}

/** A key pressed on the files, or on the ground beside them. Answers whether it was for them. */
function takesKey(event, bin, { remove }) {
	const { target, key, shiftKey } = event;
	if (!(target instanceof Element) || !bin.contains(target) || typesIn(target)) return false;
	const tile = tileAt(target);
	if (!tile && target !== bin) return false;
	const withCtrl = event.ctrlKey || event.metaKey;
	if (event.altKey) return false;
	// Whoever pressed one file with the pointer goes on with the timeline: these keys are still the editor's.
	const isOne = allChosen().length < 2 && (!tile || byPress);
	if (key === " ") {
		if (withCtrl && tile) {
			if (!event.repeat) toggle(keyOf(tile));
			return true;
		}
		// Whoever chose by the pointer plays the film with it, as after any other press.
		if (withCtrl || shiftKey || (tile && !byPress)) return false;
		toEditor(event);
		return true;
	}
	if (isOne && !withCtrl && !shiftKey) {
		// Enter would press the file, and add it.
		if (key === "Enter") return !toolOf(event);
		if (/^(Arrow|Home|End|Delete|Backspace)/.test(key)) return false;
	}
	if (withCtrl) {
		if (toolOf(event) === "undo") return !event.repeat && undoesRemoval();
		// With none chosen it is the timeline's.
		if (shiftKey || key.toLowerCase() !== "a" || !allChosen().length) return false;
		choose(tiles().map(keyOf), nowChosen().from);
		return true;
	}
	if (/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(key)) {
		// From the ground only Shift goes on, where the stretch began.
		const start = tile ?? (shiftKey ? tiles().find((one) => keyOf(one) === nowChosen().from) : null);
		if (!start) return false;
		if (shiftKey && !allChosen().length) choose([keyOf(start)]);
		const to = beside(start, key);
		if (!to) return true;
		if (shiftKey) stretch(keyOf(to), false);
		else choose([keyOf(to)]);
		to.focus();
		pressed(false);
		return true;
	}
	if (shiftKey) return false;
	if (key === "Delete" || key === "Backspace") {
		const all = allChosen();
		if (!all.length || (tile && !isChosen(keyOf(tile)))) return false;
		remove(all);
		return true;
	}
	if (key !== "Escape" || (!nowChosen().taps && allChosen().length < 2)) return false;
	choose([]);
	return true;
}
