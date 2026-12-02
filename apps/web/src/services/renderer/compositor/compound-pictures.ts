import { incrementCounter } from "@/diagnostics/render-perf";
import type { FrameDescriptor, TextureUploadDescriptor } from "./types";

/** The last transparent picture of each compound clip, by the texture id it is drawn with. */
const pictures = new Map<string, { key: string; picture: OffscreenCanvas }>();

// Stable identity key for CanvasImageSource. Using a WeakMap → counter keeps
// hash string length bounded and avoids holding sources alive.
const identityKeys = new WeakMap<object, number>();
let nextIdentity = 1;
export function identityKey(source: CanvasImageSource): string {
	if (typeof source === "object" && source !== null) {
		let key = identityKeys.get(source);
		if (key === undefined) {
			key = nextIdentity++;
			identityKeys.set(source, key);
		}
		return `@${key}`;
	}
	return "@?";
}

/**
 * Everything a compound's nested frame shows: its layers, and each texture's pixels by source object and
 * version (external) or content hash (rendered). Equal keys draw equal pictures.
 */
export function compoundPictureKey(frame: FrameDescriptor, textures: readonly TextureUploadDescriptor[]): string {
	return JSON.stringify([frame, textures.map((texture) => texture.kind === "external"
		? [texture.id, identityKey(texture.source), texture.version ?? null, texture.width, texture.height]
		: [texture.id, texture.contentHash, texture.width, texture.height, texture.isMask === true])]);
}

/**
 * The picture of the compound drawn with texture `id`: while `key` stays the same, the last one is reused
 * and nothing is drawn or read back again; otherwise `draw` makes a new one.
 */
export function compoundPicture({ id, key, draw }: { id: string; key: string; draw: () => OffscreenCanvas }): OffscreenCanvas {
	const cached = pictures.get(id);
	if (cached?.key === key) {
		incrementCounter({ name: "compoundPictureReuse" });
		return cached.picture;
	}
	const picture = draw();
	pictures.set(id, { key, picture });
	return picture;
}

/** Forgets the picture of a texture the compositor released (the compound left the frame). */
export function dropCompoundPicture(id: string): void {
	pictures.delete(id);
}

export function clearCompoundPictures(): void {
	pictures.clear();
}
