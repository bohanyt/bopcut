import { expect, test } from "bun:test";
import { BoxGeometry, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, NearestFilter, Texture } from "three";
import { applyTextureSampling } from "./pixel-textures";
import { model3dState } from "./state";

test("pixel textures sample the nearest texel without mipmaps, and smooth puts each texture's own filtering back", () => {
	const map = new Texture();
	map.magFilter = LinearFilter;
	map.minFilter = LinearMipmapLinearFilter;
	const root = new Group().add(new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map })));
	const version = map.version;
	applyTextureSampling(root, true);
	expect([map.magFilter, map.minFilter, map.generateMipmaps] as unknown[]).toEqual([NearestFilter, NearestFilter, false]);
	expect(map.version).toBeGreaterThan(version);
	// Again: nothing to upload.
	const uploaded = map.version;
	applyTextureSampling(root, true);
	expect(map.version).toBe(uploaded);
	applyTextureSampling(root, false);
	expect([map.magFilter, map.minFilter, map.generateMipmaps] as unknown[]).toEqual([LinearFilter, LinearMipmapLinearFilter, true]);
	expect([model3dState({ modelTexture: "pixel" }).pixelTextures, model3dState({}).pixelTextures]).toEqual([true, false]);
});
