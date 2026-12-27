// When each letter of a typed text appears or is deleted, for the typing sound (editing/typing-sound.ts).
import { presetLayerAt, readPresetSettings } from "@/animation/presets";
import type { TextElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { textNumber } from "./style";

/** A key pressed `at` seconds from the clip's start: a letter, a space, or a letter deleted. */
export type TypedKey = { at: number; kind: "letter" | "space" | "back" };

/** Letters nearer than this sound like one key: hardly anybody types faster, and more clicks a second are a rattle. */
export const FASTEST_KEY = 0.08;
/** How finely the text is looked at, in looks per second: finer than a frame, so clicks do not fall into step with frames. */
const LOOKS = 240;

/** The share of its letters a text shows `localTime` ticks from its start, as it is drawn (measure-element). */
function typedShare(element: TextElement, localTime: number): number {
	const preset = presetLayerAt(readPresetSettings(element.params), localTime, element.duration, 0).typed;
	return Math.min(1, Math.max(0, textNumber(element, "typewriter", 1, localTime)), preset);
}

/**
 * The keys of a text whose `characters` are typed in this order, by the typewriter preset (in and out) and the
 * `typewriter` param. Letters that appear together, or within `FASTEST_KEY` of the last key, make no key of their own.
 */
export function typedKeys(element: TextElement, characters: readonly string[]): TypedKey[] {
	const seconds = element.duration / TICKS_PER_SECOND;
	const shownAt = (at: number) => Math.floor(typedShare(element, at * TICKS_PER_SECOND) * characters.length + 1e-9);
	const keys: TypedKey[] = [];
	let shown = shownAt(0);
	for (let look = 1; look / LOOKS < seconds; look++) {
		const at = look / LOOKS;
		const now = shownAt(at);
		if (now === shown) continue;
		const typed = characters.slice(shown, now);
		const kind = now < shown ? "back" : typed.every((character) => character.trim() === "") ? "space" : "letter";
		shown = now;
		if (keys.length && at - keys[keys.length - 1].at < FASTEST_KEY) continue;
		keys.push({ at, kind });
	}
	return keys;
}

/** The keys split where nothing is typed for `gap` seconds: each part is a sound of its own. */
export function typingParts(keys: readonly TypedKey[], gap = 2): TypedKey[][] {
	const parts: TypedKey[][] = [];
	for (const key of keys) {
		const part = parts[parts.length - 1];
		if (part && key.at - part[part.length - 1].at < gap) part.push(key);
		else parts.push([key]);
	}
	return parts;
}
