// `modelTexture: "pixel"`: the pictures on a model are read at their nearest pixel, so that pixel art stays hard at any
// size. "smooth" puts back what the file says.

import { NearestFilter } from "three";

/** What the file says of a texture that is read hard now. */
const own = new WeakMap();

export function sampleTextures(root, isHard) {
	const textures = new Set();
	root.traverse((object) => {
		if (!object.isMesh) return;
		for (const material of [object.material].flat()) for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
	});
	for (const texture of textures) {
		const saved = own.get(texture);
		if (isHard === (saved !== undefined)) continue;
		if (isHard) {
			own.set(texture, { magFilter: texture.magFilter, minFilter: texture.minFilter, generateMipmaps: texture.generateMipmaps });
			Object.assign(texture, { magFilter: NearestFilter, minFilter: NearestFilter, generateMipmaps: false });
		} else {
			own.delete(texture);
			Object.assign(texture, saved);
		}
		texture.needsUpdate = true;
	}
}
