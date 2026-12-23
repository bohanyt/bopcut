// The icon of an agent's element: a full name of the icon library (lucide:star), or a word for a thing (cat, money bag),
// which gives a colour emoji of it at the size of a sticker. The names it is found under never have to be guessed.
import { EMOJI_SET, loadIcon, searchIcons } from "@/stickers/providers/iconify";
import type { AgentElement } from "./elements";
import { emojiFor } from "./emoji-words";

/** An emoji fills the frame's shorter side at 1; this leaves the picture under it to be seen. */
export const EMOJI_SCALE = 0.35;
const TONES = /-(light|medium-light|medium|medium-dark|dark)$/;

/**
 * The best of the emoji names a search gave: every word of the thing as a word of its own (king is not cooking), the
 * shortest name, without skin tones.
 */
export function bestEmoji(names: readonly string[], slug: string): string | undefined {
	const words = slug.split("-"), has = (name: string, word: string) => `-${name}-`.includes(`-${word}-`);
	return names.filter((name) => !TONES.test(name) && words.every((word) => has(name, word) || has(name, word.replace(/s$/, ""))))
		.sort((a, b) => a.length - b.length)[0];
}

async function emojiName(thing: string): Promise<string> {
	const slug = thing.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
	const known = emojiFor(slug);
	if (known) return known;
	const found = slug && bestEmoji((await searchIcons(slug.replaceAll("-", " "), EMOJI_SET)).map((name) => name.slice(EMOJI_SET.length + 1)), slug);
	if (!found) throw new Error(`no emoji is called ${JSON.stringify(thing)}. Use a plain English word for the thing (cat, printer, money, angry), or a full icon name such as lucide:star`);
	return found;
}

/** Loads the picture of the element's icon into it. */
export async function loadElementIcon(element: AgentElement): Promise<void> {
	const { icon } = element;
	if (!icon) return;
	if (typeof icon.name !== "string" || !icon.name.trim()) throw new Error("icon takes a name: a thing, such as cat, or a full icon name such as lucide:star");
	if (icon.name.includes(":")) {
		element.icon = { ...icon, svg: await loadIcon(icon.name) };
		return;
	}
	const name = `${EMOJI_SET}:${await emojiName(icon.name)}`;
	element.icon = { ...icon, name, svg: await loadIcon(name) };
	const sized = element.size !== undefined || Object.keys(element.params ?? {}).some((key) => key.startsWith("transform.scale"));
	if (!sized) element.params = { ...element.params, "transform.scaleX": EMOJI_SCALE, "transform.scaleY": EMOJI_SCALE };
}
