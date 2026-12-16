import { incrementCounter } from "@/diagnostics/render-perf";
import type { FrameDescriptor, TextureUploadDescriptor } from "./types";

/** The key of the picture each compound clip's texture holds, by texture id. */
const pictures = new Map<string, string>();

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
	return JSON.stringify([frame, textures.map((texture) => {
		if (texture.kind === "external") {
			return [texture.id, identityKey(texture.source), texture.version ?? null, texture.width, texture.height];
		}
		// A compound inside this one: its own picture key.
		if (texture.kind === "composited") return [texture.id, texture.contentKey, texture.width, texture.height];
		if (texture.kind === "table") return [texture.id];
		return [texture.id, texture.contentHash, texture.width, texture.height, texture.isMask === true];
	})]);
}

/**
 * Makes texture `id` hold the compound picture `key`: while `key` stays the same, the texture already holds
 * it and nothing is drawn again; otherwise `draw` composites it.
 */
export function compoundPicture({ id, key, draw }: { id: string; key: string; draw: () => void }): void {
	if (pictures.get(id) === key) {
		incrementCounter({ name: "compoundPictureReuse" });
		return;
	}
	draw();
	pictures.set(id, key);
}

/** Forgets the picture of a texture the compositor released (the compound left the frame). */
export function dropCompoundPicture(id: string): void {
	pictures.delete(id);
}

export function clearCompoundPictures(): void {
	pictures.clear();
}
