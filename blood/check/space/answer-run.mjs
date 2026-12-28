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

// The same crane with the ball under a name that arms have.
const armed = Buffer.from(crane().toString("latin1").replace('"name":"load"', '"name":"ArmR"'), "latin1");
const files = { "dice.glb": dice(), "crane.glb": crane(), "armed.glb": armed };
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
	check(still.every((row) => near(row.slice(1, 4), [50, -20, 30], 0.01)), "a model that stands still is where its clip is, whatever the camera does", String(still[7]));
	check(near(still[0].slice(4), [2 / unit, 2 / unit], 0.01), "and its box is as wide and high as it stands there", String(still[0].slice(4)));
	const { "a.dice": goes } = await points([model("a", "dice.glb", { scaleX: 0.5, scaleY: 0.5 }, { animations: { "transform.positionX": keys([0, 0], [2, 200]) } })], ["a.dice"], 0.5, 1.5);
	check(near(goes[0].slice(0, 4), [0.5, 50, 0, 0], 0.01) && near(goes.at(-1).slice(0, 4), [1.5, 150, 0, 0], 0.01), "one that moves is where it is at each second of the scene", `${goes[0]} … ${goes.at(-1)}`);
	const { "a.dice": late } = await points([model("a", "dice.glb", { x: 10 }, { start: 1, seconds: 2 })], ["a.dice"], 0, 4);
	check(late[0][0] === 1 && late.at(-1)[0] < 3.001 && late.length >= 40, "only while its clip is there", `${late[0][0]} to ${late.at(-1)[0]}`);
}
{
	// In the file the ball hangs 1.5 to the right of the middle of the foot and 1.15 above it; the crane is 2.98 wide, which
	// fills 2 units. All of it goes round with the mast, by 90 degrees in 2 s: from the right to behind it.
	const px = 2 / 2.98 / unit;
	const [side, up] = [1.5 * px, 1.15 * px];
	const of = ["c.load", "c.foot"];
	const own = async (seconds, more = {}) => {
		const { "c.load": load, "c.foot": foot } = await points([model("c", "crane.glb", { modelAnimationName: "swing", ...more })], of, seconds, seconds);
		return { off: [1, 2, 3].map((i) => load[0][i] - foot[0][i]), size: load[0].slice(4) };
	};
	const said3 = ({ off }) => off.map((x) => x.toFixed(1)).join(" ");
	const first = await own(0);
	check(near(first.off, [side, -up, 0], 0.1), "a part is where the file has it, y down", said3(first));
	check(near(first.size, [0.56 * px, 0.56 * px], 0.3), "with the size of its box", String(first.size));
	const half = await own(1);
	check(near(half.off, [side * Math.SQRT1_2, -up, -side * Math.SQRT1_2], 0.1), "it goes with the animation of its file", said3(half));
	const turned = await own(0, { turnY: 90 });
	check(near(turned.off, [0, -up, -side], 0.1), "and with the turn of its clip", said3(turned));
	const bent = await own(0, { "part.arm.positionY": -0.5 });
	check(near(bent.off, [side, -up + 0.5 * px, 0], 0.1), "a setting of the part it hangs on moves it, too", said3(bent));
	const small = await own(0, { scaleX: 0.5, scaleY: 0.5 });
	check(near(small.off, [side / 2, -up / 2, 0], 0.1), "half as large, half as far", said3(small));
	const twice = await points([model("c", "crane.glb", { x: -100 }), model("d", "crane.glb", { x: 100, turnY: 180 })], ["c.load", "c.foot", "d.load", "d.foot"], 0, 0);
	const apart = ["c", "d"].map((id) => twice[`${id}.load`][0][1] - twice[`${id}.foot`][0][1]);
	check(near(apart, [side, -side], 0.1), "one file in two clips: each has its own place", apart.map((x) => x.toFixed(1)).join(" "));
	const { "c.arm": arm } = await points([model("c", "crane.glb")], ["c.arm"], 0, 0);
	check(arm[0][5] > 1.3 * px, "the box of a part has all in it that hangs on it", String(arm[0].slice(4)));
	const { "c.ArmR": hand } = await points([model("c", "armed.glb")], ["c.ArmR"], 0, 0);
	check(hand[0].length === 4, "of a hand only its place", String(hand[0]));
}
{
	const one = [model("a", "dice.glb"), image("flat", "dice.png")];
	check((await said(points(one, ["a.Hand"], 0, 1))) === 'The model of "a" has no part "Hand".', "a part that is not there");
	check((await said(points(one, ["b.Hand"], 0, 1))).startsWith('"b.Hand" is not there between 0 and 1 s'), "a clip that is not there");
	check((await said(answer({ needs: ["acted"] }, {}))).startsWith('"acted" cannot'), "what it cannot do yet");
	asked = 0;
	await points([model("a", "dice.glb"), model("b", "dice.glb")], ["a.dice", "b.dice"], 0, 3);
	check(asked === 1, "a file is read once", String(asked));
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
