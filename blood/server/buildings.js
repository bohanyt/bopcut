// A building that was saved in Minecraft as a 3D model: the whole of it, or one place in it where people can act, as a set
// with its light worked out. The blocks are read from the building's file (blocks/building.js), their looks from the game
// on this computer (blocks/looks.js). It takes up to some seconds, so it runs in a thread.
//
//   const { glb, about } = await buildingModel("house.litematic", { area: "inside" });

import { inThread } from "./thread.js";

/** Whether a file is a building, by its name. What it holds says which kind. */
export const isBuilding = (name) => /\.(litematic|schem|schematic|nbt)$/i.test(name);
/** Larger files are not read, in bytes. */
export const LARGEST = 64 * 1024 * 1024;

/**
 * `{ glb, about }`: the bytes of the model, and about it `{ name, size: [wide, high, deep], blocks, lamps, looks, left,
 * mobs, area, areas: [{ name, what, spots }] }` in blocks; `left` are blocks whose looks are not known, by name with how
 * many there are, and `mobs` how many are left out. `area` is one of `areas`: "front" is outside before the building,
 * "inside" its largest room. Without it the model is all of the building, with nothing worked out. `sun` is the way
 * toward the scene's first light seen from the stage, `[x, y, z]`: what comes back from walls and floors depends on it.
 */
export function buildingModel(path, { area, sun } = {}, { signal, longest = 180000, env = process.env, home } = {}) {
	// Only what tells where the game is.
	const { APPDATA, BLOOD_MINECRAFT } = env;
	return inThread(
		new URL("./buildings-worker.js", import.meta.url),
		{ path, area, sun, env: { APPDATA, BLOOD_MINECRAFT }, home },
		{ signal, longest, tooLong: "This building takes too long. Save a smaller part of it.", fell: "This building can't be shown" },
	);
}
