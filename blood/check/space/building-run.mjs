// A building of blocks as a place: its room and its front drawn in Chrome with somebody in them. Its light is worked out
// beside the server (server/blocks) and drawn here. All blocks are made up.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node building-run.mjs
//
// The pictures go to SCRATCH/sources/building/<case>.png.

import fs from "node:fs";
import path from "node:path";
import { areasOf } from "../../server/blocks/areas.js";
import { readBuilding } from "../../server/blocks/building.js";
import { looksOf, readPack } from "../../server/blocks/looks.js";
import { buildingGlb } from "../../server/blocks/model.js";
import { MADE_GAME, madeJar, madeLitematic } from "../../server/tests/made-blocks.mjs";
import { unitsPerPixel } from "../../web/space/scene.js";
import { keep, open, scratch, serve, tally } from "../sources/lib.mjs";
import { person } from "./made-up.mjs";
import { camera, light, model, scene } from "./scenes.mjs";

const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const files = [];
const write = (id, bytes) => {
	fs.writeFileSync(path.join(media, id), bytes);
	files.push({ id, silent: true, model: true });
};

/** A house of 9 by 7 with a door to the south and a window, on a field; a lamp stands in the corner of its room. */
const house = (isLit) =>
	readBuilding(
		madeLitematic({
			house: {
				size: [15, 6, 15],
				block: (x, y, z) => {
					const isWithin = x >= 3 && x <= 11 && z >= 3 && z <= 9;
					const isWall = isWithin && (x === 3 || x === 11 || z === 3 || z === 9);
					if (y === 0 || (y === 4 && isWithin)) return "minecraft:brick";
					if (y > 4 || !isWithin) return null;
					if (x === 7 && z === 9 && y < 3) return `minecraft:oak_door[facing=south,half=${y === 1 ? "lower" : "upper"}]`;
					if (x === 3 && z === 6 && y === 2) return "minecraft:gem_glass";
					if (x === 10 && z === 8 && y === 1) return `minecraft:redstone_lamp[lit=${isLit}]`;
					if (x === 4 && z === 4 && y === 1) return "minecraft:chest[facing=south]";
					return isWall ? "minecraft:brick" : null;
				},
			},
		}),
	);
const looks = looksOf("made up", [readPack(madeJar(MADE_GAME))]);
const areas = areasOf(house(true), looks);
for (const { name } of areas) for (const isLit of [true, false]) write(`${name}-${isLit ? "lit" : "dark"}.glb`, buildingGlb(house(isLit), looks, areas.find((area) => area.name === name), [2, 8, 7]).glb);
write("person.glb", person());

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
const unit = unitsPerPixel(360);
const inFile = { modelPlacement: "file" };
/** The lower half of the picture, where the floor is. */
const FLOOR = Array.from({ length: 60 }, (_, i) => [0.1 + 0.8 * ((i % 10) / 9), 0.62 + 0.33 * (Math.floor(i / 10) / 5)]);
const drawn = async (name, clips, at = FLOOR) => {
	const out = await ask("scene", { name, text: scene(clips), files, seconds: 0, at, png: true });
	keep("building", `${name}.png`, out.png);
	t.check(!out.notes.length, `${name} is drawn with nothing to remark`, JSON.stringify(out.notes).slice(0, 300));
	return out.colors;
};
const lights = [light("sun", { lightKind: "directional", lightIntensity: 0.5, x: 2 / unit, y: -8 / unit, z: 7 / unit }), light("even", { lightKind: "ambient", lightIntensity: 0.25 })];
const eye = camera({ cameraDistance: 7, cameraElevation: 12, y: -1.1 / unit });
const share = (a, b) => a.filter((color, i) => color.some((value, c) => Math.abs(value - b[i][c]) > 12)).length / a.length;

try {
	const set = (name, how) => model("set", `${name}-${how}.glb`, inFile);
	const ann = model("ann", "person.glb", inFile);
	const alone = await drawn("room", [set("inside", "lit"), ...lights, eye]);
	const dark = await drawn("room-dark", [set("inside", "dark"), ...lights, eye]);
	const gains = alone.map((color, i) => color.slice(0, 3).map((value, c) => value - dark[i][c]));
	const most = gains.reduce((best, each) => (each[0] > best[0] ? each : best));
	const least = Math.min(...gains.map(([red]) => red));
	t.check(most[0] > 20 && least < most[0] / 2, "the lamp lights the floor near it more than far from it", `${most[0]} of 255 at most, ${least} at least`);
	t.check(most[0] > most[2], "in its own warm color", String(most));
	// Where they are in the picture, from the head to the hips.
	const MIDDLE = Array.from({ length: 24 }, (_, i) => [0.485 + 0.03 * ((i % 4) / 3), 0.38 + 0.16 * (Math.floor(i / 4) / 5)]);
	const empty = await drawn("room-empty", [set("inside", "lit"), ...lights, eye], MIDDLE);
	const held = await drawn("room-ann", [set("inside", "lit"), ann, ...lights, eye], MIDDLE);
	t.check(share(empty, held) > 0.95, "nothing stands between the camera and somebody in the middle of the room", `${(share(empty, held) * 100).toFixed(0)} % of the points in the middle are them`);
	const before = await drawn("front", [set("front", "lit"), ...lights, eye], MIDDLE);
	const stands = await drawn("front-ann", [set("front", "lit"), ann, ...lights, eye], MIDDLE);
	t.check(share(before, stands) > 0.95, "nor before the building", `${(share(before, stands) * 100).toFixed(0)} %`);
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log([...new Set(said)].slice(-30).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
