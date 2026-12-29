// Draws the free characters (web/characters), each alone before a plain background: whole, and as on its tile in the
// bin. Their arms are down, as a person stands.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node characters-run.mjs
//
// The pictures go to SCRATCH/sources/characters: <name>.png is the whole one, <name>-tile.png is twice as large as
// the tile's own picture in web/characters.

import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { keep, open, root, scratch, serve, tally } from "../sources/lib.mjs";
import { modelOf } from "../../server/model-file.js";
import { model, scene } from "./scenes.mjs";

const from = path.join(root, "web/characters");
const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const names = fs.readdirSync(from).filter((name) => name.endsWith(".glb.gz")).map((name) => name.slice(0, -7));
for (const name of names) fs.writeFileSync(path.join(media, `${name}.glb`), gunzipSync(fs.readFileSync(path.join(from, `${name}.glb.gz`))));
const files = names.map((name) => ({ id: `${name}.glb`, model: true, silent: true }));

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
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log([...new Set(said)].slice(-30).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
