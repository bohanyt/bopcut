// The thread of buildings.js.

import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { areasOf } from "./blocks/areas.js";
import { readBuilding } from "./blocks/building.js";
import { findMinecraft, looksOf, NO_MINECRAFT, readPack } from "./blocks/looks.js";
import { buildingGlb } from "./blocks/model.js";
import { LARGEST } from "./buildings.js";

/** Toward the light of a clear day, and of a lamp in a room. */
const SUN = [5, 9, 12];
const LAMP = [2, 8, 7];

parentPort.on("message", () => parentPort.close());

async function made({ path, area, sun, env, home = homedir() }) {
	const gone = () => Promise.reject(Error(`"${basename(path)}" can't be read. It may have been moved or deleted: find it again first.`));
	const { size } = await stat(path).catch(gone);
	if (size > LARGEST) throw Error(`"${basename(path)}" is larger than ${LARGEST / 1024 / 1024} MB. Save a smaller part of it.`);
	const building = readBuilding(new Uint8Array(await readFile(path).catch(gone)));
	const game = await findMinecraft({ env, home });
	if (!game) throw Error(NO_MINECRAFT);
	const looks = looksOf(`Minecraft ${game.version}`, [readPack(new Uint8Array(await readFile(game.file)))]);
	const areas = areasOf(building, looks);
	const at = areas.find(({ name }) => name === area);
	if (area !== undefined && !at) throw Error(`This building has no area "${area}". It has ${areas.map(({ name, what }) => `${name} (${what})`).join("; ")}.`);
	if (sun !== undefined && !(Array.isArray(sun) && sun.length === 3 && sun.every(Number.isFinite) && Math.hypot(...sun) > 0))
		throw Error('"sun" is the way toward the light: [x, y, z], seen from the stage, such as [5, 9, 12].');
	const { glb, lamps, left } = buildingGlb(building, looks, at, sun ?? (at?.inside ? LAMP : SUN));
	return {
		glb,
		about: {
			name: building.name,
			size: building.size,
			blocks: building.count,
			lamps,
			looks: looks.name,
			left,
			mobs: building.mobs,
			...(at && { area: at.name }),
			areas: areas.map(({ name, what, spots }) => ({ name, what, spots: Object.keys(spots) })),
		},
	};
}

try {
	const answer = await made(workerData);
	parentPort.postMessage(answer, [answer.glb.buffer]);
} catch (error) {
	parentPort.postMessage({ why: error.message });
}
