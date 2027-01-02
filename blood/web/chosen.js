// Which files of Media are chosen together. How a person chooses them is in choosing.js, and what is done with them in
// tile-menu.js. A tile that can be chosen has `many` in its part (panel.js).
import { held } from "./hands.js";

const TILES = ".tile[data-many]";

/** The keys of the chosen files, in the order they were chosen in. */
const chosen = new Set();
let bin = null;
let changed = () => {};
/** The file where a stretch begins, for the next press with Shift. */
let from = "";
/** Under fingers: whether a tap chooses a file, in place of what it does else. */
let taps = false;

/** The panel the files are in; `listener` hears when others are chosen. */
export function choosesFrom(panel, listener) {
	bin = panel;
	changed = listener;
}

/** Leaves the keys with the files, when the one that had them goes. */
export const keepKeys = () => bin?.focus({ preventScroll: true });

/** The tile that this lies in, when it can be chosen. */
export const tileAt = (element) => element.closest?.(TILES) ?? null;
/** Whether there is a file to choose. */
export const hasTiles = () => !!bin?.querySelector(TILES);
/** The files that can be seen, from the first on: not those in a folded folder, or that a search left out. */
export const tiles = () => [...(bin?.querySelectorAll(TILES) ?? [])].filter((tile) => tile.checkVisibility());
export const keyOf = (tile) => tile.dataset.key;

export const isChosen = (key) => chosen.has(key);
/** The chosen files, in the order of the bin. One that is out of sight is not among them. */
export const allChosen = () => tiles().map(keyOf).filter(isChosen);
/** The same, in the order they were chosen in. */
export function asChosen() {
	const there = new Set(allChosen());
	return [...chosen].filter((key) => there.has(key));
}
/** All that are chosen, also those out of sight; where the next stretch begins; whether taps choose. */
export const nowChosen = () => ({ keys: [...chosen], from, taps });

/** Chooses these files and no others. The next stretch begins at `start`. */
export function choose(keys, start = keys.at(-1) ?? "") {
	chosen.clear();
	for (const key of keys) chosen.add(key);
	from = start;
	if (!chosen.size) taps = false;
	for (const tile of bin?.querySelectorAll(TILES) ?? []) {
		const now = isChosen(keyOf(tile)) ? "true" : null;
		if (tile.ariaPressed !== now) tile.ariaPressed = now;
	}
	changed();
}
export function toggle(key) {
	choose(isChosen(key) ? [...chosen].filter((one) => one !== key) : [...chosen, key], key);
}
/** Chooses all from where the stretch began to this one, beside what is chosen already or alone. */
export function stretch(key, adds) {
	const all = tiles().map(keyOf);
	const to = all.indexOf(key);
	const at = all.indexOf(from);
	const start = at < 0 ? to : at;
	const part = all.slice(Math.min(start, to), Math.max(start, to) + 1);
	choose([...new Set(adds ? [...chosen, ...part] : part)], all[start]);
}

/** A menu opens on this file: one that is not chosen is taken alone, or beside the others while taps choose. */
export function takeForMenu(key) {
	if (isChosen(key)) return;
	if (taps) toggle(key);
	else if (!held().fingers) choose([key]);
}

/** Whether the menu of a file can lead to choosing by taps. */
export const offersTaps = () => held().fingers && !taps && tiles().length > 1;
export function chooseByTaps(key) {
	taps = true;
	choose([key]);
}
