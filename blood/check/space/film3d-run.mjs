// Writes a 3D film of three seconds as an MP4 through `Show.export`, in Chrome, and looks up every frame of it again.
// A dice with a red front goes 4 pixels to the right with each frame, so where it is says which frame it is.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node film3d-run.mjs
//
// The film goes to SCRATCH/out/film.mp4, some frames of it to SCRATCH/sources/film3d.

import fs from "node:fs";
import path from "node:path";
import { keep, open, scratch, serve, tally } from "../sources/lib.mjs";
import { REST_CAMERA, nearness } from "../../web/space/scene.js";
import { crane, dice, png } from "./made-up.mjs";
import { camera, ground, image, keys, light, model, scene, words } from "./scenes.mjs";

const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const write = (name, bytes) => fs.writeFileSync(path.join(media, name), bytes);
write("dice.glb", dice());
write("crane.glb", crane());
write("wall.png", png(Array.from({ length: 9 }, (_, y) => Array.from({ length: 16 }, (__, x) => ((x + y) % 2 ? [70, 110, 90] : [90, 130, 160])))));
const files = [{ id: "dice.glb", model: true, silent: true }, { id: "crane.glb", model: true, silent: true }, { id: "wall.png", width: 16, height: 9, silent: true }];

const [FPS, SECONDS] = [30, 3];
const COUNT = FPS * SECONDS;
const STEP = 4;
/** Fitted to the frame it is 2 units large. */
const DICE = 0.12;
const more = { seconds: SECONDS };
const text = scene(
	[
		image("wall", "wall.png", { z: -120, scaleX: 1.3, scaleY: 1.3 }, more),
		model("crane", "crane.glb", { modelAnimationName: "swing", modelAnimationLoop: "loop", scaleX: 0.7, scaleY: 0.7, y: 40 }, more),
		{ ...model("dice", "dice.glb", { scaleX: DICE, scaleY: DICE, y: -120 }, more), animations: { "transform.positionX": keys([0, -180], [SECONDS, -180 + STEP * COUNT]) } },
		words("words", "Every frame", { x: -190, y: 20, z: 40, fontSize: 6 }, more),
		ground({ y: 110, groundShow: "color", groundColor: "#777777" }, more),
		light("sun", { x: 200, y: -500, z: 400, lightShadow: true }, more),
		light("even", { lightKind: "ambient", lightIntensity: 1 }, more),
		{ ...camera({ cameraGlow: 20 }, more), animations: { "params.cameraBlur": keys([0, 0], [SECONDS, 40]) } },
	],
	{ seconds: SECONDS },
);

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
try {
	await ask("open", { text, files });
	const began = Date.now();
	const made = await ask("export", { name: "film.mp4" });
	console.log(`       ${made.picture}, ${made.width ?? 640}x${made.height ?? 360}, ${made.size} bytes in ${((Date.now() - began) / 1000).toFixed(1)} s: ${JSON.stringify(Object.fromEntries(Object.entries(made.times).map(([k, v]) => [k, Math.round(v)])))}`);
	// Chrome for Linux writes no AAC, and says so.
	const notes = made.notes.filter((n) => !n.problem.includes("AAC"));
	t.check(notes.length === 0 && made.frames === COUNT, `a 3D film of ${SECONDS} seconds is written, ${COUNT} frames`, JSON.stringify([made.frames, notes]));
	const some = [0, 20, 45, 70, 89];
	const film = await ask("frames", { file: "out/film.mp4", name: "film", count: COUNT, fps: FPS, color: [255, 0, 0], by: 70, down: 0.35, keep: some });
	// Its front is half its size nearer than its middle, and seen as much larger and further out.
	const front = nearness(REST_CAMERA, REST_CAMERA.distance - DICE);
	const place = (nth) => 320 + (STEP * nth - 180) * front;
	const off = film.middles.map((middle, nth) => (middle ? Math.abs(middle[0] - place(nth)) : Infinity));
	const wrong = off.map((far, nth) => [nth, far]).filter(([, far]) => !(far < STEP / 2));
	t.check(film.middles.length === COUNT && wrong.length === 0, "every frame of the file is the one of its moment", wrong.length ? `not ${wrong.slice(0, 8).map(([nth, far]) => `${nth} (${far.toFixed(1)} px off)`).join(", ")}` : `at most ${Math.max(...off).toFixed(2)} px off, a frame is ${STEP}`);
	const apart = [];
	for (const nth of some) {
		await ask("still", { name: "still", seconds: nth / FPS });
		apart.push((await ask("apart", { a: "still", b: `film ${nth}` })).mean);
		keep("film3d", `${String(nth).padStart(2, "0")}.png`, await ask("png", { name: `film ${nth}` }));
	}
	t.check(apart.every((mean) => mean < 3), "and looks like the exact picture of it, but for what the video format loses", apart.map((mean) => mean.toFixed(2)).join(", "));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log([...new Set(said)].slice(-30).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
