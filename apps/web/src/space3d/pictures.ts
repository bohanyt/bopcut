// The flat pictures of what stands in 3D scenes (a text, a shape, a clip with its effects), each drawn once
// for every change and let go a while after a scene last showed it.
import type { SpacePicture } from "@/model3d/space-cards";

const pictures = new Map<string, { key: string; picture: SpacePicture; used: number }>();
let frames = 0;
let drawn = 0;
/** Frames a picture may go unused: the preview, an export and thumbnails take turns. */
const KEEP_FRAMES = 8;

/**
 * The picture kept as `id`, drawn again when `key` is not the one it was drawn for. `draw` gets the one
 * before, whose canvas it may draw into.
 */
export function keptPicture(id: string, key: string, draw: (before: SpacePicture | undefined) => Pick<SpacePicture, "canvas" | "overWhite">): SpacePicture {
	const kept = pictures.get(id);
	if (kept?.key === key) {
		kept.used = frames;
		return kept.picture;
	}
	// Gone if drawing fails: its canvas may hold half of the new one.
	pictures.delete(id);
	const picture: SpacePicture = { id, version: `drawn:${++drawn}`, ...draw(kept?.picture) };
	pictures.set(id, { key, picture, used: frames });
	return picture;
}

/** Begins the next frame of a 3D scene, and lets go of the pictures no recent one showed. */
export function nextPictures(): void {
	frames++;
	for (const [id, { used }] of pictures) if (frames - used > KEEP_FRAMES) pictures.delete(id);
}

/** Lets go of all of them (for a project that closes). */
export function releaseSpacePictures(): void {
	pictures.clear();
}
