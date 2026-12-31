// What stands in an open 3D scene and how a hand takes it, in Node: no browser, no graphics card.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> PACKAGES=<node_modules with three> node things-run.mjs

import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { person } from "./made-up.mjs";
import { camera, ground, image, light, model, scene } from "./scenes.mjs";

const { SCRATCH: scratch, PACKAGES: packages } = process.env;
const three = pathToFileURL(path.join(packages, "three/")).href;
// As the import map of a page.
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => next(name === "three" ? "${three}build/three.module.js" : name.startsWith("three/addons/") ? "${three}examples/jsm/" + name.slice(13) : name, context);`)}`);
const { Things } = await import("../../web/space/things.js");
const { openFilm } = await import("../../web/sources/film.js");
const { ARROWS, caught, floorDrag, footOf, moveDrag, scaleDrag, turnDrag } = await import("../../web/space/hands/drag.js");
const { arrowsAt, cornersOf, handleSizes, outlineOf, ringsAt, thingsAt } = await import("../../web/space/hands/shapes.js");
const { aimedAt, cameraShape, eyeOf, framed, orbited, panned, project, viewNumbers, zoomedAt } = await import("../../web/space/hands/view.js");

let failed = 0;
const check = (isRight, what, more = "") => {
	if (!isRight) failed++;
	console.log(`${isRight ? "ok    " : "FAILS "} ${what}${more ? `: ${more}` : ""}`);
};
const near = (a, b, by = 0.1) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= by);
const said = (list) => list.map((x) => (x + 0).toFixed(2)).join(" ");

const wasm = (await WebAssembly.instantiate(fs.readFileSync(path.join(scratch, "core.wasm")), {})).instance.exports;
wasm._initialize?.();
const files = { "ann.glb": person() };
const list = [{ id: "ann.glb", model: true, silent: true }, { id: "card.png", width: 200, height: 100 }];

/** The scene at a second, once its models are read. */
async function look(clips, { second = 0, view = null, texts = () => ({}) } = {}) {
	const film = openFilm(wasm, scene(clips), { scene: "s1", files: list });
	const things = new Things({ film, bytes: async (name) => files[name], changed: () => {} });
	const read = () => things.at(second, { size: (name) => list.find(({ id }) => id === name), texts, view });
	read();
	await new Promise((done) => setTimeout(done, 200));
	return { ...read(), read };
}
const of = ({ things }, clip) => things.find((thing) => thing.clip === clip);
const unit = (2 * 3.5 * Math.tan(Math.PI / 8)) / 360;
const middle = { x: 320, y: 180 };
/** A file fits the canvas: this makes it as many pixels wide as it has. */
const own = { scaleX: 200 / 640, scaleY: 200 / 640 };

{
	const flat = await look([image("card", "card.png", { x: 40, y: -20, ...own })]);
	const card = of(flat, "card");
	check(near(card.at, [40, -20, 0]) && near(card.corners[0], [-60, -70, 0]) && near(card.corners[2], [140, 30, 0]), "a card stands where its clip is, as large as its file", card.corners.map(said).join(", "));
	const seen = outlineOf(flat.sight, card.corners);
	check(near([seen[0].x, seen[0].y], [260, 110]) && seen.length === 4, "without a camera it is seen as on a flat canvas", seen.map(({ x, y }) => said([x, y])).join(", "));
	check(thingsAt(flat.sight, flat.things, { x: 300, y: 120 }, flat.hits)[0]?.clip === "card" && !thingsAt(flat.sight, flat.things, { x: 100, y: 120 }, flat.hits).length, "a press takes it on its picture and not beside it");
	const by = moveDrag(flat.sight, card.at, middle)({ x: 350, y: 170 });
	check(near(by, [70, -30, 0]), "a drag takes it along with the pointer", said(by));
	const pulled = caught({ sight: flat.sight, from: card.at, to: [3, -30, 0], pixels: 7 });
	check(pulled.place[0] === 0 && pulled.place[1] === -30 && pulled.lines.length === 1, "near the middle it is caught there, with a line", said(pulled.place));
	const up = moveDrag(flat.sight, card.at, middle, ARROWS.y)({ x: 320, y: 150 });
	check(near(up, [40, -50, 0]), "an arrow keeps it to one way", said(up));
	const large = scaleDrag(flat.sight, card.at, { x: 460, y: 160 })({ x: 560, y: 160 });
	check(near([large], [2]), "twice as far from its middle is twice as large", said([large]));
	const spin = card.turns.find(({ key }) => key === "turn");
	const turn = turnDrag(flat.sight, card.at, spin.axis, 80, { x: 440, y: 160 })({ x: 360, y: 240 });
	check(near([turn], [90], 0.5), "a quarter of the way around its middle is a quarter turn, clockwise", said([turn]));
}
{
	const tilted = await look([image("card", "card.png", { ...own, turnY: 40, turnX: 20, turn: 10, z: -100 }), camera({ cameraOrbit: 30, cameraElevation: 15, cameraDistance: 5 })]);
	const card = of(tilted, "card");
	const { arrow } = handleSizes({ width: 640, height: 360 }, false);
	const view = { sight: tilted.sight, scale: 1, on: (point) => point };
	check(arrowsAt(view, card.at, ["x", "y", "z"], handleSizes({ width: 640, height: 360 }, false), 10).length === 3 && arrow === 76, "three arrows");
	const rings = ringsAt(view, card.pivot, card.turns, handleSizes({ width: 640, height: 360 }, false));
	check(rings.map(({ key, name }) => `${key} ${name}`).join() === "turnX x,turnY y,turn z" && rings.every(({ front, back }) => front.startsWith("M") && !back.includes("NaN")), "and three rings");
	const corners = cornersOf(outlineOf(tilted.sight, card.corners), project(tilted.sight, card.at), { width: 640, height: 360 }, 30);
	check(corners.length >= 3 && corners.length <= 4, "and its corners", corners.map(({ x, y }) => said([x, y])).join(", "));
	const { set, to } = viewNumbers(tilted.camera);
	check(near(Object.values(set), [30, 15, 0, 5, 45]) && near([to.x, to.y, to.z], [0, 0, 0]), "a camera in the numbers of its clip", JSON.stringify(set));
	const faces = await look([image("card", "card.png", { faces: true, ...own }), camera({ cameraOrbit: 70 })]);
	const wide = outlineOf(faces.sight, of(faces, "card").corners);
	check(near([Math.max(...wide.map(({ x }) => x)) - Math.min(...wide.map(({ x }) => x))], [200], 0.5) && of(faces, "card").turns.length === 1, "one that faces the camera is as wide from every side, and turns one way");
}
{
	const view = await look([model("ann", "ann.glb", { modelPlacement: "file", y: 100 }), ground({ y: 100 }), light("lamp", { x: -200, y: -200, z: 100, lightKind: "spot" }), light("even", { lightKind: "ambient" })]);
	const [ann, floor] = [of(view, "ann"), of(view, "ground")];
	const [low, high] = [Math.max(...ann.corners.map((corner) => corner[1])), Math.min(...ann.corners.map((corner) => corner[1]))];
	check(ann.kind === "model" && near([low], [100], 1) && high < low - 1 / unit, "a model as its file has it stands on its place", said([low, high]));
	check(ann.sizes[0].key === "modelScale" && ann.turns.length === 3, "and is sized by its own scale");
	const chest = project(view.sight, [0, 100 - 1.1 / unit, 0]);
	check(thingsAt(view.sight, view.things, chest, view.hits)[0]?.clip === "ann", "a press on its chest takes it");
	const beside = project(view.sight, [0.9 / unit, 100 - 1.9 / unit, 0]);
	check(!thingsAt(view.sight, view.things, beside, view.hits).length, "a press beside it goes past it");
	const foot = footOf(ann, [floor], view.hits);
	check(foot && near([foot[1]], [low]), "it stands on the ground");
	const from = framed({ ...view.sight, camera: orbited(view.camera, 0, 60, 360) }, ann.corners);
	const sight = { ...view.sight, camera: from };
	const slid = floorDrag(sight, foot, middle)({ x: 360, y: 200 });
	check(near([slid[1]], [foot[1]], 0.001) && slid[2] > foot[2] && slid[0] > foot[0], "and stays on it when it is dragged: down is nearer", said(slid));
	check(of(view, "lamp").light.kind === "spot" && of(view, "even").light.kind === "ambient" && floor.ground.at.y === 100, "lights and the ground come with what they are");
	const turned = await look([model("ann", "ann.glb", { rotationX: 30, rotationY: 40 })]);
	const [x] = of(turned, "ann").turns;
	// The box at 1 degree more about x is the box now, turned about the axis by 1 degree.
	const after = await look([model("ann", "ann.glb", { rotationX: 31, rotationY: 40 })]);
	const spin = ([a, b, c], [i, j, k], degrees) => {
		const [s, co] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
		const along = (a * i + b * j + c * k) * (1 - co);
		return [a * co + (j * c - k * b) * s + i * along, b * co + (k * a - i * c) * s + j * along, c * co + (i * b - j * a) * s + k * along];
	};
	const [was, is] = [of(turned, "ann").corners, of(after, "ann").corners];
	const off = Math.max(...was.map((corner, i) => Math.hypot(...spin(corner, x.axis, 1).map((value, j) => value - is[i][j]))));
	check(off < 0.1, "the ring of x turns about the axis its number does", off.toFixed(3));
}
{
	const { sight, camera: rest } = await look([image("card", "card.png")]);
	const near2 = zoomedAt(sight, 0.5, { x: 400, y: 180 });
	const [before, now] = [project(sight, [80, 0, 0]), project({ ...sight, camera: near2 }, [80, 0, 0])];
	check(near([before.x, now.x], [400, 400]) && near([now.near], [2], 0.01), "nearer keeps what is under the pointer there");
	const aside = panned(sight, middle, { x: 420, y: 180 });
	check(near([aside.target.x], [-100]), "a hundred to the right shows a hundred more of the left");
	const aimed = aimedAt(sight, [200, 0, 0]);
	check(near(eyeOf({ ...sight, camera: aimed }), eyeOf(sight), 0.5) && near([aimed.target.x], [200]), "a camera looks elsewhere from where it is");
	check(near(cameraShape({ camera: rest, canvas: sight.canvas }).corners[0], [-320, -180, 0]), "it takes all of the canvas");
}
console.log(failed ? `${failed} failed` : "all right");
process.exit(failed ? 1 : 0);
