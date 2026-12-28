// What a message of `model` needs before it can be done, worked out in Node: no browser, no graphics card.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> PACKAGES=<node_modules with three> node answer-run.mjs

import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { crane, dice, hall } from "./made-up.mjs";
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
const files = { "dice.glb": dice(), "crane.glb": crane(), "armed.glb": armed, "hall.glb": hall(), "tower.glb": hall([["Tower", [2, 6.6, 2], [0, 3.3, 0]], ["Door", [0.8, 1.2, 0.1], [0, 0.6, 1]]], []), "yard.glb": hall([["Floor", [10, 0.2, 8], [0, -0.1, 0]], ["Post", [0.4, 3, 0.4], [3, 1.5, 3.5]]], []) };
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
const about = async (clips, reply) => {
	const film = openFilm(wasm, scene(clips), { scene: "s1", files: list });
	try {
		return await answer({ scene: "s1", from: 0, ...reply }, { film, bytes: async (name) => files[name] });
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
	check(near(still[0].slice(4), [2 / unit, 2 / unit, 2 / unit], 0.01), "and its box is as wide, high and deep as it stands there", String(still[0].slice(4)));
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
	check(near(first.size, [0.56 * px, 0.56 * px, 0.56 * px], 0.3), "with the size of its box", String(first.size));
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
	// A hall 10.4 wide, 3 high and 8.2 deep, whose file is placed as it is: its middle is where its clip is.
	const placed = (more = {}) => model("hall", "hall.glb", { modelPlacement: "file", ...more });
	const of = ["hall.Stage", "hall.Window", "hall.Door"];
	const { rooms } = await about([placed(), model("a", "yard.glb", { modelPlacement: "file" })], { needs: ["rooms"], rooms: ["hall", "a"] });
	check(near([rooms.hall.side, rooms.hall.back], [4.7, -3.7], 0.11), "how far a camera may go in a place", JSON.stringify(rooms.hall));
	check(JSON.stringify(rooms.a) === "{}", "a yard has no walls", JSON.stringify(rooms.a));
	const { rooms: tower } = await about([model("a", "tower.glb", { modelPlacement: "file" })], { needs: ["rooms"], rooms: ["a"] });
	check(JSON.stringify(tower.a) === "{}", "nor has a tower, which is seen from outside", JSON.stringify(tower.a));
	const { spots } = await about([placed()], { needs: ["spots"], of });
	const far = (x) => x.map((value) => value * unit);
	check(near(far(spots["hall.Stage"]), [0, -0.4, -2.5], 0.02), "one stands on a low part", far(spots["hall.Stage"]).map((x) => x.toFixed(2)).join(" "));
	check(near(far(spots["hall.Window"]), [-4.5, 0, 1], 0.02), "an empty is a spot on the floor under it", far(spots["hall.Window"]).map((x) => x.toFixed(2)).join(" "));
	const door = far(spots["hall.Door"]);
	check(Math.abs(door[1]) < 0.02 && door[2] > -3.9 && door[2] < -3, "one stands before a door", door.map((x) => x.toFixed(2)).join(" "));
	const { spots: turned } = await about([placed({ x: 100, turnY: 90, scaleX: 0.5, scaleY: 0.5 })], { needs: ["spots"], of: ["hall.Stage"] });
	check(near(far(turned["hall.Stage"]), [100 * unit - 1.25, -0.2, 0], 0.02), "they go with the place, its turn and its size", far(turned["hall.Stage"]).map((x) => x.toFixed(2)).join(" "));
	const both = await about([placed()], { needs: ["points", "rooms"], of: ["hall.Door"], rooms: ["hall"], until: 1 });
	check(both.points["hall.Door"].length === 21 && both.rooms.hall.side > 0, "both at once");
	check((await said(about([placed()], { needs: ["spots"], of: ["hall.Attic"] }))).startsWith('"hall" has no spot "Attic". It has: '), "a spot that is not there");
	check((await said(about([placed()], { needs: ["rooms"], rooms: ["b"] }))) === '"b" is not there at 0 s of the scene.', "a place that is not there");
}
{
	// A dice 2 units large in the middle, and a post 3 high that stands 3.5 before it.
	const px = (...places) => places.map((value) => value / unit);
	const post = (more = {}) => model("yard", "yard.glb", { modelPlacement: "file", x: px(-3)[0], ...more });
	const both = [model("a", "dice.glb"), post()];
	const { boxes } = await about(both, { needs: ["boxes"], things: ["a", "yard"] });
	check(near(boxes.a.map((x) => x * unit), [-1, -1, -1, 1, 1, 1], 0.01) && near(boxes.yard.map((x) => x * unit), [-8, -3, -4, 2, 0.2, 4], 0.01), "the box around a clip as it stands, y down", JSON.stringify(boxes));
	const { boxes: turned } = await about([post({ x: 0, turnY: 90, scaleX: 0.5, scaleY: 0.5 })], { needs: ["boxes"], things: ["yard"] });
	check(near(turned.yard.map((x) => x * unit), [-2, -1.5, -2.5, 2, 0.1, 2.5], 0.01), "it goes with the turn and the size of the clip", JSON.stringify(turned));
	// Straight on the post is before it; from the right it is not.
	const eyes = [px(0, -0.5, 8), px(6, -0.5, 5)];
	const marks = [[0, ...px(0, -0.5, 0), 1], [0, ...px(0.9, -0.5, 0), 1]];
	const hides = async (clips, more = {}) => (await about(clips, { needs: ["clear"], eyes, marks, own: ["a"], ...more })).clear;
	check(JSON.stringify(await hides(both)) === '[["10","yard"],["00",""]]', "a post hides what is right behind it, and not what is beside it", JSON.stringify(await hides(both)));
	check((await hides([model("a", "dice.glb"), post({ "part.Post.visible": false })]))[0][0] === "00", "a part that is not shown hides nothing");
	check((await hides(both, { people: ["yard"] }))[0][0] === "00", "nor does a clip in people");
	const [, side] = await hides(both, { marks: [[0, ...px(0, -0.5, 0), 0], [0, ...px(0, -0.5, 0), 0, 0, 0, 0, ...px(1.01, 1.01, 1.01)]] });
	check(side[0] === "10" && side[1] === "a", "what is not its own is hidden inside a thing, unless the box around it does not count", JSON.stringify(side));
	const goes = { animations: { "transform.positionX": keys([0, px(-3)[0]], [2, px(3)[0]]) } };
	check((await hides([model("a", "dice.glb"), model("yard", "yard.glb", { modelPlacement: "file" }, goes)], { marks: [0, 2].map((t) => [t, ...px(0, -0.5, 0), 1]) }))[0][0] === "10", "each mark at its own second");
	const { ways } = await about(both, { needs: ["ways"], ways: [[px(0, -1, 8), px(0, -1, 5), px(0, -1, 2)], [px(4, -1, 8), px(4, -1, 2)], [px(0, -4, 8), px(0, -4, -8)]] });
	check(JSON.stringify(ways) === '[[1,"yard"],[0,""],[0,""]]', "a way goes through a thing, beside it or over it", JSON.stringify(ways));
}
{
	// 8 s of a camera that pans to the right all the time and shakes in a known way, as vid.stab writes it in whole pixels.
	const [width, height, fps] = [1280, 720, 30];
	const lens = Math.hypot(width, height) / 2 / Math.tan((39.5 * Math.PI) / 180);
	const wave = (far, often, from, t) => far * Math.sin(2 * Math.PI * often * t + from);
	const shake = (t) => [wave(0.9, 1.7, 0, t), wave(0.7, 2.3, 2, t), wave(0.8, 1.3, 0.5, t)];
	const way = (t) => [150 * t + lens * Math.tan((shake(t)[0] * Math.PI) / 180), -lens * Math.tan((shake(t)[1] * Math.PI) / 180), (shake(t)[2] * Math.PI) / 180];
	const line = (i, isStill) => {
		const [x, y, roll] = i === 0 || isStill ? [0, 0, 0] : way(i / fps).map((now, k) => now - way((i - 1) / fps)[k]);
		const fields = [];
		for (let v = 60; v < height; v += 100) for (let u = 60; u < width; u += 100) fields.push(`(LM ${Math.round(x - roll * (v - 360))} ${Math.round(y + roll * (u - 660))} ${u} ${v} 32 0.61 0.02)`);
		// In some pictures nothing is found.
		return `Frame ${i + 1} (List ${fields.length} [${i % 50 === 49 || i === 0 ? "" : fields.join(",")}])`;
	};
	const motions = (isStill) => async (video) => ({ text: `VID.STAB 1\n${Array.from({ length: 240 }, (_, i) => line(i, isStill)).join("\n")}\n`, width, height, fps, name: `${video}.mp4` });
	const reply = { needs: ["curve"], video: "walk", start: 2, seconds: 8 };
	const { curve } = await answer(reply, { motions: motions(false) });
	const [, rate, data, ...from] = curve.split(":");
	const numbers = new Int16Array(new Uint8Array(Buffer.from(data, "base64")).buffer);
	check(rate === "20" && numbers.length === 150 * 4 && from.join(":") === "2:walk.mp4", "the movement of a video as a clip keeps it", `${numbers.length / 4} moments, ${from.join(":")}`);
	let off = 0;
	for (let k = 30; k <= 130; k++) for (const [part, wanted] of shake(k / 20).entries()) off = Math.max(off, Math.abs(numbers[k * 4 + part] / 100 - wanted));
	check(off < 0.2, "it is the known shake, without the pan", `at most ${off.toFixed(3)} degrees off`);
	check((await said(answer(reply, { motions: motions(true) }))).includes("does not shake"), "a camera on a stand has none");
	check((await said(answer(reply, {}))).includes("FFmpeg"), "and without FFmpeg nobody can say");
	const lost = async () => Promise.reject(Object.assign(Error('no such file or directory, open "/some/where/walk.mp4"'), { code: "ENOENT" }));
	check((await said(answer({ ...reply, video: "/some/where/walk.mp4" }, { motions: lost }))) === `The video "walk.mp4" can't be read. It may have been moved or deleted: find it again first.`, "a video that is gone, without its folders");
}
{
	const one = [model("a", "dice.glb"), image("flat", "dice.png")];
	check((await said(points(one, ["a.Hand"], 0, 1))) === 'The model of "a" has no part "Hand".', "a part that is not there");
	check((await said(points(one, ["b.Hand"], 0, 1))).startsWith('"b.Hand" is not there between 0 and 1 s'), "a clip that is not there");
	check((await said(points(one, ["a.dice"], 2, 1))) === '"until" (1 s) is before "from" (2 s).', "an end before the beginning");
	check((await said(answer({ needs: ["song"] }, {}))).startsWith('"song" cannot'), "what it cannot work out");
	asked = 0;
	await points([model("a", "dice.glb"), model("b", "dice.glb")], ["a.dice", "b.dice"], 0, 3);
	check(asked === 1, "a file is read once", String(asked));
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
