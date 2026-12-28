// What a message of `model` needs before it can be done, worked out in Node: no browser, no graphics card.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> PACKAGES=<node_modules with three> node answer-run.mjs

import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { crane, dice } from "./made-up.mjs";
import { camera, image, keys, model, scene } from "./scenes.mjs";

const { SCRATCH: scratch, PACKAGES: packages } = process.env;
const three = pathToFileURL(path.join(packages, "three/")).href;
// As the import map of a page.
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => next(name === "three" ? "${three}build/three.module.js" : name.startsWith("three/addons/") ? "${three}examples/jsm/" + name.slice(13) : name, context);`)}`);
const { answer } = await import("../../web/space/answer.js");
const { openFilm } = await import("../../web/sources/film.js");

let failed = 0;
const check = (isRight, what, more = "") => {
	if (!isRight) failed++;
	console.log(`${isRight ? "ok    " : "FAILS "} ${what}${more ? `: ${more}` : ""}`);
};
const near = (a, b, by = 0.6) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= by);

const files = { "dice.glb": dice(), "crane.glb": crane() };
const wasm = (await WebAssembly.instantiate(fs.readFileSync(path.join(scratch, "core.wasm")), {})).instance.exports;
wasm._initialize?.();
const list = Object.keys(files).map((id) => ({ id, model: true, silent: true }));
let asked = 0;
const points = async (clips, of, from, until) => {
	const film = openFilm(wasm, scene(clips), { scene: "s1", files: list });
	try {
		return (await answer({ needs: ["points"], scene: "s1", of, from, until }, { film, bytes: async (name) => (asked++, files[name]) })).points;
	} finally {
		film.close();
	}
};
/** What it says when it fails. */
const said = (work) => work.then(() => "nothing", (e) => e.message);

// A canvas 640 by 360: a fitted model is 2 units large, and the canvas 2 · 3.5 · tan(22.5°) units high.
const unit = (2 * 3.5 * Math.tan(Math.PI / 8)) / 360;

{
	// The dice fills 2 units, in the middle of its clip whatever its file says.
	const { "a.dice": still } = await points([model("a", "dice.glb", { x: 50, y: -20, z: 30 }), camera({ cameraOrbit: 70 })], ["a.dice"], 0, 1);
	check(still.length === 21 && still[0][0] === 0 && still[20][0] === 1, "20 moments a second, with both ends", String(still.length));
	check(still.every((row) => near(row.slice(1), [50, -20, 30], 0.01)), "a model that stands still is where its clip is, whatever the camera does", String(still[7]));
	const { "a.dice": goes } = await points([model("a", "dice.glb", { scaleX: 0.5, scaleY: 0.5 }, { animations: { "transform.positionX": keys([0, 0], [2, 200]) } })], ["a.dice"], 0.5, 1.5);
	check(near(goes[0], [0.5, 50, 0, 0], 0.01) && near(goes.at(-1), [1.5, 150, 0, 0], 0.01), "one that moves is where it is at each second of the scene", `${goes[0]} … ${goes.at(-1)}`);
	const { "a.dice": late } = await points([model("a", "dice.glb", { x: 10 }, { start: 1, seconds: 2 })], ["a.dice"], 0, 4);
	check(late[0][0] === 1 && late.at(-1)[0] < 3.001 && late.length >= 40, "only while its clip is there", `${late[0][0]} to ${late.at(-1)[0]}`);
}
{
	// The arm goes round with the mast: the middle of the arm is beside the mast, first to the right, after 2 s behind it.
	const own = (seconds, more = {}) => points([model("c", "crane.glb", { modelAnimationName: "swing", ...more })], ["c.arm", "c.load", "c.mast"], seconds, seconds);
	const [first, last] = [await own(0), await own(1.999)];
	const from = (all, name) => all[name][0].slice(1).map((x, i) => x - all["c.mast"][0][i + 1]);
	const [a, b] = [from(first, "c.arm"), from(last, "c.arm")];
	check(a[0] > 20 && Math.abs(a[2]) < 0.1 && Math.abs(b[0]) < 1 && near([b[2]], [-a[0]], 0.5) && near([a[1]], [b[1]], 0.01), "a part goes with the animation of its file", `${a.map(Math.round)} then ${b.map(Math.round)}`);
	check(from(first, "c.load")[0] > a[0] && first["c.load"][0][2] > first["c.arm"][0][2], "y goes down: what hangs from the arm is below it", String(first["c.load"][0]));
	const turned = await own(0, { turnY: 90 });
	const c = from(turned, "c.arm");
	check(near([c[2]], [-a[0]], 0.1) && Math.abs(c[0]) < 0.1, "and with the turn of its clip", String(c.map(Math.round)));
	const bent = await own(0, { "part.arm.positionY": -0.5 });
	const by = bent["c.arm"][0][2] - first["c.arm"][0][2];
	check(by > 5 && near([by], [bent["c.load"][0][2] - first["c.load"][0][2]], 0.1), "a setting of a part moves it, and what hangs on it", by.toFixed(1));
	const half = await own(0, { scaleX: 0.5, scaleY: 0.5 });
	check(near(from(half, "c.arm"), a.map((x) => x / 2), 0.1), "half as large, half as far");
	const twice = await points([model("c", "crane.glb", { x: -100 }), model("d", "crane.glb", { x: 100, turnY: 180 })], ["c.arm", "d.arm"], 0, 0);
	check(near([twice["c.arm"][0][1] + 100, twice["d.arm"][0][1] - 100], [a[0] + first["c.mast"][0][1], -a[0] - first["c.mast"][0][1]], 0.5), "one file in two clips: each has its own place", `${twice["c.arm"][0]} and ${twice["d.arm"][0]}`);
}
{
	const one = [model("a", "dice.glb"), image("flat", "dice.png")];
	check((await said(points(one, ["a.Hand"], 0, 1))) === 'The model of "a" has no part "Hand".', "a part that is not there");
	check((await said(points(one, ["b.Hand"], 0, 1))).startsWith('"b.Hand" is not there between 0 and 1 s'), "a clip that is not there");
	check((await said(answer({ needs: ["acted"] }, {}))).startsWith('"acted" cannot'), "what it cannot do yet");
	asked = 0;
	await points([model("a", "dice.glb"), model("b", "dice.glb")], ["a.dice", "b.dice"], 0, 3);
	check(asked === 1, "a file is read once", String(asked));
	check(Number.isFinite(unit) && typeof globalThis.document === "undefined", "all of it without a page");
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
