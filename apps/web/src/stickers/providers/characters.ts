import { FREE_CHARACTERS, type FreeCharacterName, freeCharacterUrl, freeCharacterWords, isFreeCharacter } from "@/model3d/free-characters";
import { buildStickerId, parseStickerId } from "../sticker-id";
import type { StickerItem, StickerProvider } from "../types";

const CHARACTERS_PROVIDER_ID = "characters";
const NAMES = Object.keys(FREE_CHARACTERS) as FreeCharacterName[];

/** The free 3D character a sticker stands for; null for any other. It becomes a 3D clip, not a sticker (see free-character.ts). */
export function parseCharacterStickerId(stickerId: string): FreeCharacterName | null {
	try {
		const { providerId, providerValue } = parseStickerId({ stickerId });
		return providerId === CHARACTERS_PROVIDER_ID && isFreeCharacter(providerValue) ? providerValue : null;
	} catch {
		return null;
	}
}

const itemOf = (name: FreeCharacterName): StickerItem => ({
	id: buildStickerId({ providerId: CHARACTERS_PROVIDER_ID, providerValue: name }), provider: CHARACTERS_PROVIDER_ID,
	name, previewUrl: freeCharacterUrl(name, "png"), metadata: {},
});

export const charactersProvider: StickerProvider = {
	id: CHARACTERS_PROVIDER_ID,
	async search({ query, options }) {
		const words = query.trim().toLowerCase().split(/\s+/), found = NAMES.filter((name) => words.every((word) => freeCharacterWords(name).includes(word)));
		const items = found.slice(0, options?.limit).map(itemOf);
		return { items, total: found.length, hasMore: items.length < found.length };
	},
	async browse({ options }) {
		const items = NAMES.slice(0, options?.limit).map(itemOf);
		return { sections: [{ id: "all", items, hasMore: items.length < NAMES.length, layout: "grid" }] };
	},
	resolveUrl({ stickerId }) {
		const name = parseCharacterStickerId(stickerId);
		return name ? freeCharacterUrl(name, "png") : "";
	},
};
