// Pixel-art textures stay crisp: with `modelTexture: "pixel"` every texture of the model is sampled at its
// nearest texel (no blending between texels, no mipmaps), so a 64 × 64 skin shows hard pixel edges at any
// size. "smooth" (default) puts each texture's own filtering back.
import * as THREE from "three";

type Filters = { mag: THREE.MagnificationTextureFilter; min: THREE.MinificationTextureFilter; mipmaps: boolean };
const own = new WeakMap<THREE.Texture, Filters>();

/** Every texture on the model's materials (maps of any kind). */
export function texturesOf(root: THREE.Object3D): Set<THREE.Texture> {
	const textures = new Set<THREE.Texture>();
	root.traverse((object) => {
		if (!(object instanceof THREE.Mesh)) return;
		for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
			for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
		}
	});
	return textures;
}

/** Puts the model's textures on nearest sampling (`pixel`) or back on their own filtering. */
export function applyTextureSampling(root: THREE.Object3D, pixel: boolean): void {
	for (const texture of texturesOf(root)) {
		const saved = own.get(texture);
		if (pixel) {
			if (!saved) own.set(texture, { mag: texture.magFilter, min: texture.minFilter, mipmaps: texture.generateMipmaps });
			if (texture.magFilter === THREE.NearestFilter && texture.minFilter === THREE.NearestFilter) continue;
			texture.magFilter = THREE.NearestFilter;
			texture.minFilter = THREE.NearestFilter;
			texture.generateMipmaps = false;
			texture.needsUpdate = true;
		} else if (saved) {
			own.delete(texture);
			texture.magFilter = saved.mag;
			texture.minFilter = saved.min;
			texture.generateMipmaps = saved.mipmaps;
			texture.needsUpdate = true;
		}
	}
}
