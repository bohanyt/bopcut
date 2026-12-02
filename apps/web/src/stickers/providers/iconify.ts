import { buildStickerId, parseStickerId } from "../sticker-id";
import type { StickerItem, StickerProvider, StickerSearchResult } from "../types";

const API = "https://api.iconify.design";
export function iconUrl(name: string): string {
	if (!/^[a-z0-9-]+:[a-z0-9-]+$/.test(name)) throw new Error("Invalid icon name");
	return `${API}/${name.replace(":", "/")}.svg`;
}
export async function loadIcon(name: string): Promise<string> {
	const response = await fetch(iconUrl(name));
	if (!response.ok) throw new Error(`Icon not available: ${name}`);
	return response.text();
}
function item(name: string): StickerItem {
	return { id: buildStickerId({ providerId: "icons", providerValue: name }), provider: "icons", name, previewUrl: iconUrl(name), metadata: {} };
}
/** Icons the Icons tab shows first (Iconify has no popularity order); the rest of Lucide follows. */
const POPULAR = [
	"heart", "star", "check", "x", "plus", "arrow-right", "arrow-left", "arrow-up", "arrow-down", "circle-check", "circle-x",
	"thumbs-up", "thumbs-down", "flame", "zap", "sparkles", "sun", "moon", "cloud", "music-3", "play", "pause", "camera",
	"video", "mic", "bell", "message-circle", "mail", "phone", "map-pin", "house", "search", "settings", "user", "users",
	"gift", "trophy", "crown", "rocket", "lightbulb", "clock", "calendar", "shopping-cart", "dollar-sign", "lock", "eye",
	"hand", "megaphone", "party-popper", "target", "flag", "bookmark", "circle-alert", "info", "volume-2", "gamepad-2", "skull",
];
const BROWSE_LIMIT = 200;
let names: Promise<string[]> | null = null;
/** Lucide's icon names, popular ones first: one request, the first time the Icons tab is browsed. */
function lucideNames(): Promise<string[]> {
	names ??= (async () => {
		const response = await fetch(`${API}/collection?prefix=lucide`);
		if (!response.ok) throw new Error("Icon list failed");
		const data = await response.json() as { uncategorized?: unknown; categories?: Record<string, unknown> };
		const listed = [data.uncategorized, ...Object.values(data.categories ?? {})]
			.flatMap((list) => (Array.isArray(list) ? list : []))
			.filter((name): name is string => typeof name === "string" && /^[a-z0-9-]+$/.test(name));
		const known = new Set(listed);
		return [...new Set([...POPULAR.filter((name) => known.has(name)), ...listed])];
	})();
	// A failed read is asked again next time.
	names.catch(() => { names = null; });
	return names;
}

export const iconifyProvider: StickerProvider = {
	id: "icons",
	async search({ query, options }): Promise<StickerSearchResult> {
		const response = await fetch(`${API}/search?query=${encodeURIComponent(query)}&prefixes=lucide&limit=${options?.limit ?? 100}`);
		if (!response.ok) throw new Error("Icon search failed");
		const data = await response.json() as { icons: string[]; total: number };
		const icons = data.icons.filter((name) => /^lucide:[a-z0-9-]+$/.test(name));
		return { items: icons.map(item), total: data.total, hasMore: data.total > icons.length };
	},
	async browse({ options }) {
		const names = await lucideNames();
		const limit = options?.limit ?? BROWSE_LIMIT;
		return { sections: [{ id: "all", items: names.slice(0, limit).map((name) => item(`lucide:${name}`)), hasMore: names.length > limit, layout: "grid" }] };
	},
	resolveUrl({ stickerId }) { return iconUrl(parseStickerId({ stickerId }).providerValue); },
};
