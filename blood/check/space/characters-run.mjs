// Draws the free characters (web/characters), each alone before a plain background: whole, and as on its tile in the
// bin. Their arms are down, as a person stands. Then heads with
// a face of stickers, one of them drawn from a few words, and the places to stand in.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node characters-run.mjs
//
// The pictures go to SCRATCH/sources/characters: <name>.png is the whole one, <name>-tile.png is twice as large as
// the tile's own picture in web/characters.

import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { keep, open, root, scratch, serve, tally } from "../sources/lib.mjs";
import { drawnFace } from "../../server/blocks/drawn-face.js";
import { personOf } from "../../server/blocks/person.js";
import { SET_NAMES, setOf } from "../../server/blocks/sets.js";
import { drawSkin } from "../../server/blocks/skin.js";
import { withStickers } from "../../server/blocks/stickers.js";
import { modelOf } from "../../server/model-file.js";
import { model, scene } from "./scenes.mjs";

const from = path.join(root, "web/characters");
const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const names = fs.readdirSync(from).filter((name) => name.endsWith(".glb.gz")).map((name) => name.slice(0, -7));
for (const name of names) fs.writeFileSync(path.join(media, `${name}.glb`), gunzipSync(fs.readFileSync(path.join(from, `${name}.glb.gz`))));
const made = [];
const make = (name, glb) => {
	fs.writeFileSync(path.join(media, `${name}.glb`), glb);
	made.push(name);
};
for (const name of ["streamer", "plain", "hijab"]) make(`face-${name}`, withStickers(new Uint8Array(fs.readFileSync(path.join(media, `${name}.glb`))), drawnFace()).glb);
make("face-drawn", withStickers(personOf(drawSkin({ hairStyle: "long", hair: "blonde", glasses: true })), drawnFace()).glb);
const places = SET_NAMES.map((set) => `set-${set}`);
for (const set of SET_NAMES) fs.writeFileSync(path.join(media, `set-${set}.glb`), setOf({ set, ...(set === "street" && { sky: "night" }) }));
const files = [...names, ...made, ...places].map((name) => ({ id: `${name}.glb`, model: true, silent: true }));

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
const BACK = "#39424f";
/** The camera of a model alone: at its head and chest, from a little to the side. */
const NEAR = { cameraTargetY: 0.56, cameraDistance: 2.3, cameraFov: 30, cameraOrbit: 18, cameraElevation: 4, lightIntensity: 2.6, ambientIntensity: 1.4 };
const JOINTS = ["Body", "Chest", "Head", "ArmR", "ArmL", "ForearmR", "ForearmL", "HandR", "HandL", "LegR", "LegL", "ShinR", "ShinL", "Mouth", "Eyelids"];
try {
	t.check(names.length === 7, "there are seven characters", names.join(", "));
	const prints = new Set();
	for (const name of names) {
		const { parts } = modelOf(path.join(media, `${name}.glb`));
		const lacks = JOINTS.filter((joint) => !parts.includes(joint));
		t.check(lacks.length === 0, `${name} has every joint`, lacks.join(", ") || `${parts.length} parts`);
		const pixel = name === "streamer" ? {} : { modelTexture: "pixel" };
		const draw = async (kind, some, size) => {
			const text = scene([model("one", `${name}.glb`, { ...pixel, ...some })], { isFlat: true, background: BACK, size });
			const made = await ask("scene", { name: kind, text, files });
			keep("characters", `${name}${kind}.png`, await ask("png", { name: kind }));
			const { share } = await ask("where", { name: kind, color: [0x39, 0x42, 0x4f], by: 3 });
			t.check(made.notes.length === 0 && share > 0.2 && share < 0.92, `${name}${kind} is seen`, `${Math.round(100 - share * 100)} % of the picture${made.notes.length ? `; ${JSON.stringify(made.notes)}` : ""}`);
			prints.add(made.print);
		};
		await draw("", {}, [480, 640]);
		await draw("-tile", NEAR, [512, 288]);
	}
	t.check(prints.size === names.length * 2, "no two of the pictures are the same");
	for (const name of made) {
		const drawn = await ask("scene", { name, text: scene([model("one", `${name}.glb`, { ...NEAR, cameraDistance: 1.6, modelTexture: "pixel" })], { isFlat: true, background: BACK, size: [512, 288] }), files });
		keep("characters", `${name}.png`, await ask("png", { name }));
		const { share } = await ask("where", { name, color: [0x39, 0x42, 0x4f], by: 3 });
		t.check(drawn.notes.length === 0 && share < 0.92, `${name} is seen`, `${Math.round(100 - share * 100)} % of the picture${drawn.notes.length ? `; ${JSON.stringify(drawn.notes)}` : ""}`);
		prints.add(drawn.print);
	}
	for (const name of places) {
		const drawn = await ask("scene", { name, text: scene([model("one", `${name}.glb`, { cameraElevation: 14, cameraDistance: 0.8, modelTexture: "pixel" })], { isFlat: true, background: BACK, size: [640, 360] }), files });
		keep("characters", `${name}.png`, await ask("png", { name }));
		const { share } = await ask("where", { name, color: [0x39, 0x42, 0x4f], by: 3 });
		t.check(drawn.notes.length === 0 && share < 0.8, `${name} is seen`, `${Math.round(100 - share * 100)} % of the picture${drawn.notes.length ? `; ${JSON.stringify(drawn.notes)}` : ""}`);
		prints.add(drawn.print);
	}
	t.check(prints.size === names.length * 2 + made.length + places.length, "and those of the made ones neither");
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log([...new Set(said)].slice(-30).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
