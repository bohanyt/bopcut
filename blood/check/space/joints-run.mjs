// Where the parts of a model are in the picture, and what a drag there makes of their turns, in Node: no browser, no
// graphics card.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> PACKAGES=<node_modules with three> node joints-run.mjs

import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { crane, person } from "./made-up.mjs";
import { camera, keys, model, scene } from "./scenes.mjs";

const { SCRATCH: scratch, PACKAGES: packages } = process.env;
const three = pathToFileURL(path.join(packages, "three/")).href;
// As the import map of a page.
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => next(name === "three" ? "${three}build/three.module.js" : name.startsWith("three/addons/") ? "${three}examples/jsm/" + name.slice(13) : name, context);`)}`);
const { Joints, nearest } = await import("../../web/space/joints.js");
const { openFilm } = await import("../../web/sources/film.js");

let failed = 0;
const check = (isRight, what, more = "") => {
	if (!isRight) failed++;
	console.log(`${isRight ? "ok    " : "FAILS "} ${what}${more ? `: ${more}` : ""}`);
};
const near = (a, b, by = 0.6) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= by);
const said = (list) => list.map((x) => x.toFixed(1)).join(" ");

const free = ["streamer", "plain", "casual", "cap", "long-hair", "hijab", "suit"];
const files = { "crane.glb": crane(), "ann.glb": person() };
for (const name of free) files[name] = gunzipSync(fs.readFileSync(new URL(`../../web/characters/${name}.glb.gz`, import.meta.url)));
const wasm = (await WebAssembly.instantiate(fs.readFileSync(path.join(scratch, "core.wasm")), {})).instance.exports;
wasm._initialize?.();
const list = Object.keys(files).map((id) => ({ id, model: true, silent: true }));
const LIMBS = ["Head", "Chest", "Body", ...["R", "L"].flatMap((side) => ["Arm", "Forearm", "Hand", "Leg", "Shin"].map((name) => name + side))];

const look = async (clips, clip, names, { second = 0, ...how } = {}) => {
	const film = openFilm(wasm, scene(clips, how), { scene: "s1", files: list });
	const joints = new Joints({ film, bytes: async (name) => files[name] });
	try {
		return await joints.of(clip, second, names);
	} finally {
		joints.free();
		film.close();
	}
};
const angle = ({ from, to }) => (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const turns = (part, [x, y, z]) => ({ [`part.${part}.rotationX`]: x, [`part.${part}.rotationY`]: y, [`part.${part}.rotationZ`]: z });

// A canvas 640 by 360 is 2 · 3.5 · tan(22.5°) units high.
const unit = (2 * 3.5 * Math.tan(Math.PI / 8)) / 360;
const px = (...places) => places.map((value) => value / unit);

{
	const ann = await look([model("ann", "ann.glb", { modelPlacement: "file" })], "ann", LIMBS);
	check(ann.size === 13, "all limbs of somebody in a scene", [...ann.keys()].join(" "));
	check(near(ann.get("ArmR").from, px(-0.3, -1.4), 0.1) && near(ann.get("ArmR").to, px(-0.3, -1.1), 0.1), "an arm goes from the shoulder to the elbow, the right one on the left", `${said(ann.get("ArmR").from)} to ${said(ann.get("ArmR").to)}`);
	const [hand, head] = [ann.get("HandR"), ann.get("Head")];
	check(near(hand.from, px(-0.3, -0.8), 0.1) && hand.to[1] > hand.from[1] + 0.08 / unit && Math.abs(hand.to[0] - hand.from[0]) < 2, "a hand to its fingers", said(hand.to));
	check(near(head.from, px(0, -1.5), 0.1) && head.to[1] < head.from[1] - 0.3 / unit, "a head upward", said(head.to));
	// A quarter of a clock from below: to the left.
	const quarter = ann.get("ArmR").turned({ around: 90 });
	const after = await look([model("ann", "ann.glb", { modelPlacement: "file", ...turns("ArmR", quarter) })], "ann", ["ArmR", "HandR"]);
	check(near(after.get("ArmR").to, px(-0.6, -1.4), 0.1) && near(after.get("HandR").from, px(-0.9, -1.4), 0.1), "a quarter with the clock lifts the arm to the side, and the hand goes along", said(quarter));
	const front = ann.get("ArmR").turned({ up: 90 });
	const lifted = await look([model("ann", "ann.glb", { modelPlacement: "file", ...turns("ArmR", front) }), camera({ cameraOrbit: 90 })], "ann", ["ArmR"]);
	check(near([lifted.get("ArmR").to[1]], [lifted.get("ArmR").from[1]], 1) && lifted.get("ArmR").to[0] < lifted.get("ArmR").from[0], "rolled up it comes to the front, as one sees from her left", `${said(front)}: ${said(lifted.get("ArmR").from)} to ${said(lifted.get("ArmR").to)}`);
}
{
	// Whatever turned what the part hangs on, and wherever the camera is, a drag goes on the screen as the hand does.
	const bent = { ...turns("Chest", [20, -35, 12]), ...turns("ForearmL", [-60, 10, 5]), ...turns("ArmL", [-30, 15, 40]) };
	const ways = {
		"in a scene, from the side": (more) => [model("ann", "ann.glb", { x: 10, turnY: 25, scaleX: 0.7, scaleY: 0.7, ...bent, ...more }), camera({ cameraOrbit: 40, cameraElevation: 15, cameraRoll: 10, cameraDistance: 6 })],
		"alone, turned as a clip": (more) => [model("ann", "ann.glb", { x: 60, turn: 30, rotationY: 40, cameraOrbit: -20, ...bent, ...more })],
		"alone and mirrored": (more) => [model("ann", "ann.glb", { scaleX: -0.8, scaleY: 0.8, turn: -20, ...bent, ...more })],
	};
	for (const [what, clips] of Object.entries(ways)) {
		const how = { isFlat: what.startsWith("alone") };
		const before = await look(clips({}), "ann", LIMBS, how);
		const off = [];
		for (const part of ["ArmL", "ForearmL", "Head", "LegR"])
			for (const around of [35, -70]) {
				const after = await look(clips(turns(part, before.get(part).turned({ around }))), "ann", LIMBS, how);
				off.push(apart(angle(after.get(part)) - angle(before.get(part)), around));
				if (Math.hypot(after.get(part).from[0] - before.get(part).from[0], after.get(part).from[1] - before.get(part).from[1]) > 0.2) off.push(999);
			}
		check(Math.max(...off) < 9, `${what}: a part goes as far as the pointer, about where it hangs`, `off by ${said(off)} degrees`);
	}
}
{
	const sways = model("c", "crane.glb", { modelAnimationName: "swing", modelPlacement: "file" });
	const [first, later] = [await look([sways], "c", ["mast", "arm"]), await look([sways], "c", ["mast", "arm"], { second: 1 })];
	check(near(first.get("arm").from, px(0, -2.2), 0.1) && first.get("arm").to[0] > 20 && later.get("arm").to[0] < first.get("arm").to[0] * 0.95, "a part of a thing goes to the middle of what is its own, and along with the animation", `${said(first.get("arm").to)}, then ${said(later.get("arm").to)}`);
	const swung = await look([model("c", "crane.glb", { modelAnimationName: "swing", modelPlacement: "file", ...turns("arm", later.get("arm").turned({ around: 25 })) })], "c", ["arm"], { second: 1 });
	check(apart(angle(swung.get("arm")) - angle(later.get("arm")), 25) < 6, "it is turned on top of the animation", String(angle(swung.get("arm")) - angle(later.get("arm"))));
	const moved = await look([model("ann", "ann.glb", {}, { animations: { "part.ArmR.rotationZ": keys([0, 0], [2, -90]) } })], "ann", ["ArmR"], { second: 1 });
	check(near(moved.get("ArmR").turned({}), [0, 0, -45], 0.01), "with keyframes the turns are those of the moment", said(moved.get("ArmR").turned({})));
	check((await look([sways], "nobody", ["arm"])) === null && (await look([sways], "c", ["Tail"])).size === 0, "a clip or a part that is not there");
	const beside = await look([model("a", "ann.glb", { x: -100 }), model("b", "ann.glb", { x: 100, ...turns("ArmR", [0, 0, -90]) })], "b", ["ArmR", "Head"]);
	check(beside.get("Head").from[0] > 90 && beside.get("ArmR").to[0] < beside.get("ArmR").from[0] - 10, "of two with one file the right one", said(beside.get("Head").from));
}
for (const name of free) {
	const all = await look([model("one", name)], "one", LIMBS);
	const long = [...all].map(([part, { from, to }]) => [part, Math.hypot(to[0] - from[0], to[1] - from[1])]);
	const short = long.filter(([, far]) => far < 6);
	const down = ["ArmR", "ArmL", "LegR", "LegL", "ShinR", "ShinL", "HandR", "HandL"].filter((part) => all.get(part) && all.get(part).to[1] <= all.get(part).from[1]);
	check(all.size === 13 && !short.length && !down.length && all.get("Head").to[1] < all.get("Head").from[1], `${name}: every limb has a line that can be pressed`, `${all.size} limbs, short: ${short.map(([part, far]) => `${part} ${far.toFixed(1)}`).join()}, up: ${down.join()}`);
}
check(near(nearest([179, 0, 0], [-178, 0, 0]), [-181, 0, 0], 0.01) && near(nearest([-170, 10, 180], [10, 170, 0]), [10, 170, 0], 0.01), "the numbers go on from those before", `${nearest([179, 0, 0], [-178, 0, 0])}; ${nearest([-170, 10, 180], [10, 170, 0])}`);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
