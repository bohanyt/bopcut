// Draws whole 3D scenes through the module of `reel` and the drawer, in Chrome, and measures them: where things stand,
// what hides what, light, shadow, ground, the camera and its lens, and that a moment is always the same picture.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node space-run.mjs
//
// The pictures go to SCRATCH/sources/space/<case>.png.

import fs from "node:fs";
import path from "node:path";
import { REST_CAMERA, depthOf, nearness, unitsPerPixel } from "../../web/space/scene.js";
import { keep, open, scratch, serve, tally } from "../sources/lib.mjs";
import { SIDES, crane, dice, plainBall, png } from "./made-up.mjs";
import { camera, effect, graphic, ground, image, keys, light, mask, model, scene, words } from "./scenes.mjs";

const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const files = [];
const write = (id, bytes, more) => {
	fs.writeFileSync(path.join(media, id), bytes);
	files.push({ id, silent: true, ...more });
};
const plain = (color) => png(Array.from({ length: 9 }, () => Array.from({ length: 16 }, () => color)));
write("red.png", plain([255, 0, 0]), { width: 16, height: 9 });
write("green.png", plain([0, 255, 0]), { width: 16, height: 9 });
write("blue.png", plain([0, 0, 255]), { width: 16, height: 9 });
write("white.png", plain([255, 255, 255]), { width: 16, height: 9 });
write("half.png", plain([0, 255, 0, 128]), { width: 16, height: 9 });
// Four corners of their own colour: which way round it is.
write("corners.png", png(Array.from({ length: 90 }, (_, y) => Array.from({ length: 160 }, (__, x) => (y < 45 ? (x < 80 ? [255, 0, 0] : [0, 255, 0]) : x < 80 ? [0, 0, 255] : [255, 255, 0])))), { width: 160, height: 90 });
// Wet on the left half only.
write("where.png", png(Array.from({ length: 32 }, () => Array.from({ length: 32 }, (_, x) => (x < 16 ? [255, 255, 255] : [0, 0, 0])))), { width: 32, height: 32 });
// Photos once around: all white; in four parts, of which the second one is straight ahead and the third to the right;
// and one with light brighter than white, kept as twice as high: grey 14 of 255 is 1.98 times as bright.
write("around-white.png", png(Array.from({ length: 32 }, () => Array.from({ length: 64 }, () => [255, 255, 255]))), { width: 64, height: 32 });
write("around-parts.png", png(Array.from({ length: 128 }, () => Array.from({ length: 256 }, (_, x) => [[255, 255, 0], [0, 255, 0], [255, 0, 0], [0, 0, 255]][x >> 6]))), { width: 256, height: 128 });
write("around-bright.png", png(Array.from({ length: 64 }, (_, y) => Array.from({ length: 64 }, () => (y < 32 ? [255, 255, 255] : [14, 14, 14])))), { width: 64, height: 64 });
write("dice.glb", dice(), { model: true });
write("ball.glb", plainBall(), { model: true });
write("crane.glb", crane(), { model: true });

const [RED, GREEN, BLUE, WHITE] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
const BACK = [32, 48, 64];

const t = tally();
const { server, asked } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
const near = (a, b, by) => Math.abs(a - b) <= by;
const same = (a, b, by = 4) => b.every((v, i) => near(a[i], v, by));
let nth = 0;
/** The picture of a scene, kept as `name`. */
async function drawn(name, clips, { at = [[0.5, 0.5]], seconds = 0, size = {}, isKept = true, ...more } = {}) {
	const out = await ask("scene", { name, text: scene(clips, more), files, seconds, at, png: isKept, ...size });
	if (out.notes.length) t.fail(`${name} has something to say: ${JSON.stringify(out.notes)}`);
	if (isKept) keep("space", `${String(++nth).padStart(2, "0")}-${name}.png`, out.png);
	return out;
}
const where = (name, color, by) => ask("where", { name, color, by });
const apart = (a, b) => ask("apart", { a, b });
const part = async (what, work) => {
	const began = Date.now();
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 900)}`);
	}
	if (Date.now() - began > 15000) console.log(`       ${what} took ${Math.round((Date.now() - began) / 1000)} s`);
};
const unit = unitsPerPixel(360);
/** How much larger something at this place is seen by the usual camera. */
const larger = (z) => nearness(REST_CAMERA, depthOf(REST_CAMERA, { x: 0, y: 0, z }, unit));
const wide = ({ box }) => box[2] - box[0];
const high = ({ box }) => box[3] - box[1];

try {
	await part("flat clips", async () => {
		const clips = [image("back", "corners.png", { scaleX: 0.8, scaleY: 0.8, x: 30, y: -20 }), graphic("ellipse", "round", { fill: "#ffffff", scaleX: 0.4, scaleY: 0.4, x: -120 }), words("words", "flat", { y: 90 })];
		await drawn("flat", clips, { isFlat: true });
		const three = () => [...asked.keys()].filter((name) => name.startsWith("/packages/three/"));
		t.check(three().length === 0, "a flat scene does not load three.js", three().join(" "));
		await drawn("flat-in-space", clips);
		t.check(three().length > 0, "a 3D scene does");
		const { mean, share } = await apart("flat", "flat-in-space");
		t.check(mean < 1 && share < 0.02, "flat clips at z 0 look as on a flat canvas", `mean ${mean.toFixed(3)} of 255, ${(share * 100).toFixed(2)} % of the points differ`);
	});

	await part("places", async () => {
		for (const z of [0, 150, -300]) {
			await drawn(`z${z}`, [image("a", "red.png", { scaleX: 0.25, scaleY: 0.25, x: 40, y: 30, z })], { isKept: z === 150 });
			const seen = await where(`z${z}`, RED);
			const by = larger(z);
			t.check(near(wide(seen), 160 * by, 2) && near(high(seen), 90 * by, 2) && near(seen.middle[0], 320 + 40 * by, 1) && near(seen.middle[1], 180 + 30 * by, 1), `at z ${z} a picture is ${by.toFixed(3)} times as large, to the right and down`, `${wide(seen)}x${high(seen)} at ${seen.middle.map((m) => m.toFixed(1))}`);
		}
		await drawn("corners", [image("a", "corners.png", { scaleX: 0.5, scaleY: 0.5 })], { isKept: false });
		const mid = async (name, color) => (await where(name, color)).middle;
		const [red, yellow] = [await mid("corners", RED), await mid("corners", [255, 255, 0])];
		t.check(red[0] < yellow[0] && red[1] < yellow[1], "a picture stands upright and is not mirrored");
		await drawn("mirrored", [image("a", "corners.png", { scaleX: -0.5, scaleY: 0.5 })], { isKept: false });
		t.check((await mid("mirrored", RED))[0] > (await mid("mirrored", GREEN))[0], "a scale below 0 mirrors it");
		await drawn("turned", [image("a", "corners.png", { scaleX: 0.5, scaleY: 0.5, turn: 90 })], { isKept: false });
		const [a, b] = [await mid("turned", RED), await mid("turned", GREEN)];
		t.check(near(a[0], b[0], 2) && a[1] < b[1], "a turn goes with the clock", `${a.map(Math.round)} ${b.map(Math.round)}`);
		// The rows and columns near its edges.
		const side = async (name, at) => (await ask("scene", { name, text: scene([image("a", "red.png", { scaleX: 0.5, scaleY: 0.5, ...at })]), files, seconds: 0 }), where(name, RED));
		const spin = await side("spin", { turnY: 50 });
		const tip = await side("tip", { turnX: 50 });
		// The nearer side reaches further from the middle: seen from the front, the left one, and the bottom.
		t.check(320 - spin.box[0] > spin.box[2] - 320 + 10 && near(180 - spin.box[1], spin.box[3] - 180, 2), "turn y above 0 turns the right side back", String(spin.box));
		t.check(tip.box[3] - 180 > 180 - tip.box[1] + 5 && near(320 - tip.box[0], tip.box[2] - 320, 2), "turn x above 0 tips the top back", String(tip.box));
	});

	await part("what is in front", async () => {
		const small = { scaleX: 0.3, scaleY: 0.3 };
		const at = [[0.5, 0.5], [0.4, 0.5], [0.6, 0.5]];
		const behind = await drawn("behind", [image("near", "red.png", { ...small, z: 100 }), image("far", "green.png", { scaleX: 0.6, scaleY: 0.6 })], { at });
		t.check(same(behind.colors[0], RED), "the nearer one hides the other, whatever their tracks", String(behind.colors[0]));
		const plane = await drawn("one-plane", [image("low", "red.png", small), image("high", "green.png", small)], { isKept: false });
		t.check(same(plane.colors[0], GREEN), "in one plane the higher track is in front");
		const crossed = await drawn("crossed", [image("a", "red.png", { ...small, turnY: 40 }), image("b", "green.png", { ...small, turnY: -40 })], { at });
		t.check(same(crossed.colors[1], RED) && same(crossed.colors[2], GREEN), "two that cross cut into each other", crossed.colors.join(" "));
		const glass = await drawn("glass", [image("far", "red.png", { scaleX: 0.6, scaleY: 0.6, z: -50 }), image("near", "half.png", small)], { isKept: false });
		t.check(same(glass.colors[0], [127, 128, 0], 3), "through one that is half see-through the other shows, mixed as on a flat canvas", String(glass.colors[0]));
		const far = await drawn("glass-below", [image("near", "half.png", { ...small, z: 60 }), image("far", "red.png", { scaleX: 0.6, scaleY: 0.6 })], { isKept: false });
		t.check(same(far.colors[0], [127, 128, 0], 3), "also when its track is the lower one", String(far.colors[0]));
		const lit = await drawn("lighter", [image("far", "red.png", { scaleX: 0.6, scaleY: 0.6, z: -50 }), image("near", "green.png", { ...small, blendMode: "plus-lighter" })], { isKept: false });
		t.check(same(lit.colors[0], [255, 255, 0], 3), "a blend mode works on what is behind it", String(lit.colors[0]));
	});

	await part("the camera", async () => {
		const three = [model("dice", "dice.glb", { scaleX: 0.6, scaleY: 0.6 })];
		const look = (some) => camera({ cameraOrbit: 0, ...some });
		for (const [what, some, side] of [["from the front", {}, "front"], ["90 degrees around", { cameraOrbit: 90 }, "right"], ["-90 degrees around", { cameraOrbit: -90 }, "left"], ["89 degrees up", { cameraElevation: 89 }, "top"]]) {
			const out = await drawn(`camera ${what}`, [...three, look(some)], { isKept: false });
			t.check(same(out.colors[0], SIDES[side]), `the camera ${what} sees the ${side}`, String(out.colors[0]));
		}
		await drawn("aimed", [image("a", "red.png", { scaleX: 0.2, scaleY: 0.2, x: 150, y: -60, z: 40, faces: true }), camera({ x: 150, y: -60, z: 40, cameraOrbit: 25 })], { isKept: false });
		const aimed = await where("aimed", RED);
		t.check(near(aimed.middle[0], 320, 1.5) && near(aimed.middle[1], 180, 1.5), "what stands where it looks at is in the middle", String(aimed.middle.map((m) => m.toFixed(1))));
		await drawn("facing", [image("a", "red.png", { scaleX: 0.25, scaleY: 0.25, faces: true }), camera({ cameraOrbit: 60, cameraElevation: 20 })], { isKept: false });
		const facing = await where("facing", RED);
		t.check(near(wide(facing), 160, 2) && near(high(facing), 90, 2), "one that faces the camera is flat to it from any side", `${wide(facing)}x${high(facing)}`);
		await drawn("higher-camera", [image("a", "red.png", { scaleX: 0.25, scaleY: 0.25 }), camera({ cameraDistance: 7 }), graphic("camera3d", "second", { cameraDistance: 1.75 })], { isKept: false });
		t.check(near(wide(await where("higher-camera", RED)), 320, 3), "of two cameras the higher one counts");

		// Held: a movement kept as numbers, here the same at each of its two moments.
		const hands = (...four) => ({ "held.like": "video", "held.curve": `h1:2:${Buffer.from(new Int16Array([...four, ...four]).buffer).toString("base64")}` });
		const target = image("a", "red.png", { scaleX: 0.2, scaleY: 0.2 });
		const lens = 180 / Math.tan((22.5 * Math.PI) / 180);
		const tan = (degrees) => Math.tan((degrees * Math.PI) / 180);
		await drawn("held", [target, camera(hands(400, 300, 0, 0))]);
		const held = (await where("held", RED)).middle;
		t.check(near(held[0], 320 - (lens * tan(4)) / Math.cos((3 * Math.PI) / 180), 1.5) && near(held[1], 180 + lens * tan(3), 1.5), "hands that turn a camera to the right and up move the picture to the left and down", String(held.map((m) => m.toFixed(1))));
		await drawn("held-near", [target, camera(hands(0, 0, 0, 2000))], { isKept: false });
		t.check(near(wide(await where("held-near", RED)), 128 * Math.exp(0.2), 2), "nearer makes it larger");
		await drawn("held-rolled", [target, camera(hands(0, 0, 1000, 0))], { isKept: false });
		await drawn("rolled", [target, camera({ cameraRoll: -10 })], { isKept: false });
		t.check((await apart("held-rolled", "rolled")).most <= 1, "hands that roll it clockwise do what its own roll does the other way round");
		const walk = await drawn("walk", [target, camera({ "held.like": "walk" })], { isKept: false, seconds: 1.3 });
		const calm = await drawn("walk-later", [target, camera({ "held.like": "walk" })], { isKept: false, seconds: 1.5 });
		const again = await drawn("walk", [target, camera({ "held.like": "walk" })], { isKept: false, seconds: 1.3 });
		t.check(walk.print === again.print && walk.print !== calm.print, "somebody who walks holds it elsewhere at each moment, and at the same one always alike");
	});

	await part("models", async () => {
		const some = { modelAnimationName: "swing", rotationX: 15, rotationY: 30, modelScale: 0.9 };
		await drawn("model-alone", [model("crane", "crane.glb", some)], { isFlat: true });
		await drawn("model-in-space", [model("crane", "crane.glb", some)]);
		const { mean, share } = await apart("model-alone", "model-in-space");
		t.check(mean < 1.2 && share < 0.03, "a model in a space without lights looks as it does alone", `mean ${mean.toFixed(3)}, ${(share * 100).toFixed(2)} % differ`);
		for (const shading of ["flat", "toon"]) {
			await drawn(`${shading}-alone`, [model("crane", "crane.glb", { ...some, modelShading: shading })], { isFlat: true, isKept: false });
			await drawn(`${shading}-in-space`, [model("crane", "crane.glb", { ...some, modelShading: shading })], { isKept: false });
			const off = await apart(`${shading}-alone`, `${shading}-in-space`);
			t.check(off.mean < 1.2 && off.share < 0.03, `so does one shaded ${shading}`, `mean ${off.mean.toFixed(3)}, ${(off.share * 100).toFixed(2)} %`);
		}
		const twice = [model("a", "crane.glb", { x: -150, scaleX: 0.7, scaleY: 0.7, modelAnimationName: "swing" }), model("b", "crane.glb", { x: 150, scaleX: 0.7, scaleY: 0.7, modelAnimationName: "swing", modelAnimationStart: 2 })];
		const both = await drawn("twice", twice, { isKept: true });
		await drawn("only-a", [twice[0]], { isKept: false });
		await drawn("only-b", [twice[1]], { isKept: false });
		const left = await ask("half", { a: "twice", b: "only-a", from: 0, to: 0.5 });
		const right = await ask("half", { a: "twice", b: "only-b", from: 0.5, to: 1 });
		t.check(left === 0 && right === 0, "one file in two clips: each has its own pose", `${left} ${right} ${both.print}`);
		const cut = await drawn("through", [model("dice", "dice.glb", { scaleX: 0.5, scaleY: 0.5, rotationY: 45 }), image("sheet", "blue.png", { scaleX: 0.5, scaleY: 0.5 })], { at: [[0.5, 0.5], [0.3, 0.5]] });
		t.check(!same(cut.colors[0], BLUE, 30) && same(cut.colors[1], BLUE), "a picture cuts through a model: its front stands out of it", cut.colors.join(" "));
	});

	await part("a model with something on it", async () => {
		const dicey = (some, more) => model("dice", "dice.glb", { scaleX: 0.6, scaleY: 0.6, ...some }, more);
		const faded = await drawn("faded", [image("far", "blue.png", { z: -200 }), dicey({ opacity: 0.5 })], { isKept: false });
		t.check(same(faded.colors[0], [128, 0, 127], 3), "half see-through, all of it at once", String(faded.colors[0]));
		const at = [[0.5, 0.5], [0.4, 0.5], [0.5, 0.35]];
		const masked = await drawn("masked", [dicey({}, { masks: [mask("rectangle", { width: 0.1, height: 0.4 })] })], { at });
		const seen = await where("masked", RED);
		t.check(same(masked.colors[0], RED) && same(masked.colors[1], BACK) && near(wide(seen), 64, 2) && near(high(seen), 144, 2), "a mask on it is as large as the canvas", `${wide(seen)}x${high(seen)} of 64x144`);
		const grey = await drawn("grey", [image("near", "green.png", { scaleX: 0.1, scaleY: 0.1, z: 150, x: 40 }), dicey({}, { effects: [{ id: "e", type: "black-white", enabled: true, params: { intensity: 100, contrast: 0 } }] })], { at: [[0.5, 0.5], [0.6, 0.5]] });
		const [r, g, b] = grey.colors[0];
		t.check(near(r, g, 2) && near(g, b, 2) && same(grey.colors[1], GREEN), "an effect works on the model alone, and what is in front of it stays in front", grey.colors.join(" "));
		const over = await drawn("over-all", [dicey({}), effect("black-white", { intensity: 100, contrast: 0 })], { isKept: false });
		t.check(near(over.colors[0][0], over.colors[0][1], 2) && near(over.colors[0][1], over.colors[0][2], 2), "an effect on a track of its own works on the whole picture", String(over.colors[0]));
	});

	await part("light and shadow", async () => {
		const ball = (some) => model("ball", "ball.glb", { scaleX: 0.5, scaleY: 0.5, ...some });
		const lit = async (name, lights, more = {}) => drawn(name, [ball(), ...lights], { isKept: false, ...more });
		// White light of π from the front on a surface of 0.8: 0.8 in linear light, that is 231 of 255.
		const front = await lit("front", [light("even", { lightKind: "ambient", lightIntensity: 0 }), light("sun", { z: 500, lightIntensity: Math.PI })]);
		t.check(same(front.colors[0], [231, 231, 231], 3), "a light from the front, as strong as π, shows a surface as it is", String(front.colors[0]));
		// 0.8 × 1 / π in linear light.
		const even = await lit("even", [light("even", { lightKind: "ambient", lightIntensity: 1, lightColor: "#ff0000" }), light("sun", { lightIntensity: 0 })]);
		t.check(near(even.colors[0][0], 138, 3) && even.colors[0][1] < 3, "an even light has its colour and strength on every side", String(even.colors[0]));
		// A canvas height away, and half of that, from the nearest point of the ball: its radius is a quarter of 2.9 units.
		const surface = 1 / unit / 2;
		const lamp = (far) => lit(`lamp ${far}`, [light("even", { lightKind: "ambient", lightIntensity: 0 }), light("lamp", { lightKind: "point", lightIntensity: 1, z: surface + 360 * far })]);
		const linear = (c) => ((c / 255 + 0.055) / 1.055) ** 2.4;
		const [one, half] = [linear((await lamp(1)).colors[0][0]), linear((await lamp(0.5)).colors[0][0])];
		t.check(near(one, 0.8 / Math.PI, 0.01) && near(half / one, 4, 0.12), "a lamp is as strong as a sun a canvas height away, and four times that at half of it", `${one.toFixed(3)}, ${half.toFixed(3)}`);
		const dim = await lit("dim", [light("even", { lightKind: "ambient", lightIntensity: 0 }), light("sun", { z: 500, lightIntensity: Math.PI, opacity: 0.5 })]);
		t.check(near(linear(dim.colors[0][0]), 0.4, 0.01), "its opacity dims a light", String(dim.colors[0]));
		const spot = await drawn("spot", [ground({ y: 120, groundShow: "color", groundColor: "#ffffff" }), light("even", { lightKind: "ambient", lightIntensity: 0.1 }), light("spot", { lightKind: "spot", y: -300, lightTargetY: 120, lightAngle: 40, lightIntensity: 4 }), camera({ cameraElevation: 60, y: 120 })], { at: [[0.5, 0.5], [0.05, 0.5]] });
		t.check(spot.colors[0][0] > 120 && spot.colors[1][0] < 70, "a spot light has a cone", spot.colors.join(" "));
		const sky = await lit("sky", [light("sky", { lightKind: "surroundings", lightIntensity: 1, lightColor: "#0000ff", lightGround: "#ff0000" }), light("sun", { lightIntensity: 0 })], { at: [[0.5, 0.36], [0.5, 0.64]], isKept: true });
		t.check(sky.colors[0][2] > sky.colors[0][0] + 30 && sky.colors[1][0] > sky.colors[1][2] + 30, "light from all around has one colour from above and one from below", sky.colors.join(" "));

		const shadowed = [ball({ y: -20 }), ground({ y: 80, groundShow: "color", groundColor: "#ffffff" }), camera({ cameraElevation: 25, cameraDistance: 5 })];
		const usual = await drawn("ground", shadowed);
		const bare = await drawn("ground-without-shadow", shadowed.map((clip) => (clip.id === "ball" ? { ...clip, params: { ...clip.params, "transform.castShadow": false } } : clip)), { isKept: false });
		const shade = await ask("darker", { a: "ground", b: "ground-without-shadow", by: 25 });
		t.check(shade > 0.005 && shade < 0.2, "a model throws a shadow on the ground", `${(shade * 100).toFixed(1)} % of the picture is darker, ${usual.print !== bare.print}`);
		const under = [image("sheet", "white.png", { y: 80, turnX: 90, scaleX: 1.4, scaleY: 1.4 }), ball({ y: -20 }), light("sun", { x: 0, y: -600, z: 1, lightShadow: true, shadowOpacity: 0.6, shadowSoftness: 4 }), camera({ cameraElevation: 30 })];
		await drawn("shadow-on-a-picture", under);
		await drawn("no-shadow-on-a-picture", under.map((clip) => (clip.id === "sheet" ? { ...clip, params: { ...clip.params, "transform.receiveShadow": false } } : clip)), { isKept: false });
		const falls = await ask("darker", { a: "shadow-on-a-picture", b: "no-shadow-on-a-picture", by: 60 });
		t.check(falls > 0.02 && falls < 0.3, "and on a picture that lies there, when that takes shadows", `${(falls * 100).toFixed(1)} %`);
		await drawn("only-shadow", [ball({ y: -20 }), ground({ y: 80 }), camera({ cameraElevation: 25, cameraDistance: 5 })], { background: "#ffffff" });
		const only = await where("only-shadow", WHITE, 3);
		t.check(only.share > 0.6 && only.share < 0.97, "a ground that shows only shadows leaves the rest as it is", `${(only.share * 100).toFixed(1)} % is white`);
	});

	await part("the lens", async () => {
		const row = [model("ball", "ball.glb", { scaleX: 0.35, scaleY: 0.35 }), image("far", "corners.png", { z: -900, scaleX: 1.2, scaleY: 1.2 }), ground({ y: 46, groundShow: "color", groundColor: "#8090a0" })];
		await drawn("lens-none", [...row, camera({})]);
		await drawn("lens-blur", [...row, camera({ cameraBlur: 80 })]);
		await drawn("lens-glow", [...row, camera({ cameraGlow: 100 })]);
		await drawn("lens-corners", [...row, camera({ cameraCorners: 100 })]);
		const edge = async (name) => (await ask("steps", { name, y: 0.34, from: 0.35, to: 0.65 })).most;
		const [sharp, soft] = [await edge("lens-none"), await edge("lens-blur")];
		t.check(sharp > 100 && soft < sharp / 3, "far from what it looks at the picture is blurred", `steps of ${sharp} and ${soft}`);
		const brighter = await ask("darker", { a: "lens-none", b: "lens-glow", by: 8 });
		t.check(brighter > 0.02, "bright things glow", `${(brighter * 100).toFixed(1)} % is brighter`);
		// A preview is smaller than the file, and shows what the file will.
		const half = { size: { width: 320, height: 180 }, isKept: false };
		await drawn("half-none", [...row, camera({})], half);
		await drawn("half-glow", [...row, camera({ cameraGlow: 100 })], half);
		const halfBrighter = await ask("darker", { a: "half-none", b: "half-glow", by: 8 });
		t.check(near(halfBrighter, brighter, brighter * 0.06), "and as far around them in a picture of half the size", `${(halfBrighter * 100).toFixed(1)} % is brighter there`);
		const letters = [words("title", "Hill", { fontSize: 14 }), image("far", "corners.png", { z: -900, scaleX: 1.2, scaleY: 1.2 }), camera({ cameraBlur: 80 })];
		const white = async (name, more) => (await drawn(name, letters, { isKept: false, ...more }), (await where(name, [255, 255, 255], 60)).share);
		const [whole, small] = [await white("letters"), await white("letters-half", half)];
		t.check(whole > 0.004 && near(small, whole, whole * 0.08), "letters before something blurred keep their width at half the size", `${(whole * 100).toFixed(2)} % is white, at half the size ${(small * 100).toFixed(2)} %`);
		const darker = await ask("darker", { a: "lens-corners", b: "lens-none", by: 8 });
		t.check(darker > 0.002 && darker < 0.3, "it is darker where things meet", `${(darker * 100).toFixed(1)} %`);
		const bright = [model("ball", "ball.glb", { scaleX: 0.5, scaleY: 0.5 }), light("sun", { z: 500, lightIntensity: 12 })];
		const tones = {};
		for (const tone of ["none", "natural", "film"]) tones[tone] = (await drawn(`tone-${tone}`, [...bright, camera({ cameraTone: tone })], { isKept: false })).colors[0][0];
		t.check(tones.none === 255 && tones.natural < 255 && tones.film < 255, "a tone keeps what is brighter than white", JSON.stringify(tones));
		const stop = await drawn("exposure", [model("ball", "ball.glb", { scaleX: 0.5, scaleY: 0.5 }), light("even", { lightKind: "ambient", lightIntensity: 0 }), light("sun", { z: 500, lightIntensity: Math.PI }), camera({ cameraExposure: -1 })], { isKept: false });
		const linear = ((stop.colors[0][0] / 255 + 0.055) / 1.055) ** 2.4;
		t.check(near(linear, 0.4, 0.01), "a stop less is half the light", linear.toFixed(3));
	});

	await part("wet floors", async () => {
		// A red picture stands up, its lower edge 15 above the floor: in the floor it is upside down, 15 below that.
		const wall = (more) => image("wall", "red.png", { scaleX: 0.25, scaleY: 0.25, y: -30, ...more });
		const over = (some) => [wall(), ground({ y: 30, groundShow: "color", groundColor: "#404040", ...some }), camera({ cameraElevation: 10 })];
		const at = [[0.4, 0.76], [0.6, 0.76]];
		const redder = ([r, g]) => r - g;
		const dry = await drawn("floor-dry", over({}), { at, isKept: false });
		const mirror = await drawn("floor-mirror", over({ groundWet: 1 }), { at });
		t.check(redder(dry.colors[0]) < 6 && redder(mirror.colors[0]) > 40, "a wet floor mirrors what stands on it", `${dry.colors[0]} dry, ${mirror.colors[0]} wet`);
		const soft = await drawn("floor-half", over({ groundWet: 0.5 }), { at });
		t.check(redder(soft.colors[0]) > 10 && soft.print !== mirror.print, "less wet it is blurred", String(soft.colors[0]));
		const again = await drawn("floor-again", over({ groundWet: 1 }), { at, isKept: false });
		t.check(again.print === mirror.print, "and drawn once more it is the same to the last bit");
		const half = await drawn("floor-where", over({ groundWet: 1, mediaId: "where.png", groundSize: 1200 }), { at });
		t.check(redder(half.colors[0]) > 40 && redder(half.colors[1]) < 6, "a picture says where it is wet", half.colors.join(" "));
		const pools = await drawn("floor-puddles", over({ groundWet: 1, groundPuddles: 1, groundPuddleSize: 60 }), { at });
		t.check(pools.print !== mirror.print && pools.print !== dry.print, "puddles leave parts of it dry");
		const foot = (some) => [model("crane", "crane.glb", { scaleX: 0.9, scaleY: 0.9, ...some }), light("around", { lightKind: "surroundings", lightIntensity: 1 }), light("sun", { lightIntensity: 1 }), camera({ cameraElevation: 30 })];
		await drawn("part-dry", foot({}), { isKept: false });
		await drawn("part-wet", foot({ "part.foot.wet": 1 }));
		const { share } = await apart("part-dry", "part-wet");
		t.check(share > 0.03 && share < 0.4, "a named part of a model is wet by itself", `${(share * 100).toFixed(1)} % of the picture is another`);
		await drawn("part-dry-again", foot({}), { isKept: false });
		t.check((await apart("part-dry", "part-dry-again")).most === 0, "and dry again after that");
	});

	await part("light from a photo", async () => {
		const place = (file, some) => light("place", { lightKind: "surroundings", lightRoom: "photo", mediaId: file, lightIntensity: 1, ...some });
		const dark = light("sun", { lightIntensity: 0 });
		const ball = model("ball", "ball.glb", { scaleX: 0.5, scaleY: 0.5 });
		const white = await drawn("photo-white", [ball, place("around-white.png"), dark], { isKept: false });
		t.check(same(white.colors[0], [231, 231, 231], 5), "in a white place a surface has its own colour", String(white.colors[0]));
		const bright = await drawn("photo-bright", [ball, place("around-bright.png", { lightIntensity: 0.5 }), dark], { isKept: false });
		t.check(same(bright.colors[0], [230, 230, 230], 5), "one brighter than white lights as much more", String(bright.colors[0]));
		const parts = await drawn("photo-parts", [ball, place("around-parts.png", { lightShown: true }), dark], { at: [[0.05, 0.5], [0.95, 0.5]] });
		t.check(same(parts.colors[0], [255, 255, 0], 4) && same(parts.colors[1], GREEN, 4), "it stands behind the scene: a quarter in from its left edge is straight ahead", parts.colors.join(" "));
		const turned = await drawn("photo-turned", [ball, place("around-parts.png", { lightShown: true, lightTurn: 90 }), dark], { at: [[0.05, 0.5], [0.95, 0.5]] });
		t.check(same(turned.colors[0], GREEN, 4) && same(turned.colors[1], RED, 4), "turned by 90 its middle is", turned.colors.join(" "));
		const inFloor = await drawn("photo-in-floor", [place("around-parts.png", { lightShown: true, lightTurn: 45 }), ground({ y: 60, groundShow: "color", groundColor: "#101010", groundWet: 1 }), camera({ cameraElevation: 12 }), dark], { at: [[0.5, 0.85]] });
		t.check(inFloor.colors[0][1] > inFloor.colors[0][0] + 20 && inFloor.colors[0][1] > inFloor.colors[0][2] + 20, "a wet floor mirrors the photo that is seen", String(inFloor.colors[0]));
		const [left, right] = (await drawn("photo-sides", [ball, place("around-parts.png"), dark], { at: [[0.42, 0.5], [0.58, 0.5]] })).colors;
		t.check(right[0] > right[2] + 30 && left[2] > left[0] - 90 && right[1] < left[1] + 60, "each side has the light of what is there", `${left} and ${right}`);
		const none = await ask("scene", { name: "photo-gone", text: scene([ball, place("gone.png"), dark]), files, seconds: 0, at: [[0.5, 0.5]] });
		t.check(none.notes.length === 1 && none.colors[0][0] > 60, "without its picture the sky shines, and a note says so", JSON.stringify(none.notes));
	});

	await part("cuts, compound clips and blur by movement", async () => {
		const [a, b] = [image("a", "red.png", { scaleX: 0.4, scaleY: 0.4, z: 60 }, { seconds: 2 }), image("b", "green.png", { scaleX: 0.4, scaleY: 0.4, z: 60 }, { start: 2, seconds: 2 })];
		const wipe = image("part", "red.png", { scaleX: 0.4, scaleY: 0.4, z: 60, "transition.direction": "left", "transition.feather": 0 }, { start: 2, seconds: 1, agentId: "b~wipe", transitionOf: "b", transitionFrom: "a" });
		const cut = await drawn("cut", [[a, b], wipe], { seconds: 2.48, at: [[0.35, 0.5], [0.65, 0.5]] });
		t.check(new Set(cut.colors.map(String)).size === 2 && cut.colors.every((c) => same(c, RED, 8) || same(c, GREEN, 8)), "two pictures at a cut are wiped where they stand", cut.colors.join(" "));
		const solid = model("part", "dice.glb", { scaleX: 0.5, scaleY: 0.5 }, { start: 2, seconds: 1, agentId: "b~wipe", transitionOf: "b", transitionFrom: "a" });
		const fades = await drawn("cut-from-model", [[{ ...solid, id: "a", startTime: 0, duration: 240000, agentId: undefined, transitionOf: undefined, transitionFrom: undefined }, b], solid], { seconds: 2.48, isKept: false });
		t.check(fades.colors[0][0] > 80 && fades.colors[0][1] > 80, "a model at a cut fades", String(fades.colors[0]));
		const inner = [model("dice", "dice.glb", { rotationY: 30 }), camera({ cameraOrbit: 20 })];
		const compound = (some) => ({ ...image("compound", null, some), type: "compound", mediaId: undefined, sceneId: "s2" });
		await drawn("inner", inner, { isKept: false, background: "#000000" });
		await drawn("compound", [compound({ scaleX: 0.5, scaleY: 0.5, x: 100 })], { isFlat: true, scenes: [["s2", inner, false]] });
		const [own, held] = [await where("inner", SIDES.front, 60), await where("compound", SIDES.front, 60)];
		t.check(near(wide(held), wide(own) / 2, 2) && near(held.middle[0], (own.middle[0] - 320) / 2 + 420, 1.5), "a 3D scene in a compound clip of a flat one", `${wide(own)}, ${wide(held)}`);
		// Two pictures in a flat compound clip that stands in a space, and one picture as large as the two.
		const pair = [image("left", "red.png", { scaleX: 0.5, x: -160 }), image("right", "green.png", { scaleX: 0.5, x: 160 })];
		const two = await drawn("flat-in-a-compound", [compound({ scaleX: 0.5, scaleY: 0.5, z: -50 })], { scenes: [["s2", pair, true]], background: "#000000", at: [[0.4, 0.5], [0.6, 0.5], [0.1, 0.5]] });
		t.check(same(two.colors[0], RED) && same(two.colors[1], GREEN) && same(two.colors[2], [0, 0, 0]), "a flat compound clip in a 3D scene shows all that is in it", two.colors.join(" "));
		await drawn("space-in-space", [compound({ scaleX: 0.5, scaleY: 0.5, turnY: 40 }), camera({ cameraOrbit: 40 })], { scenes: [["s2", inner, false]] });
		const deep = await where("space-in-space", SIDES.front, 60);
		t.check(near(wide(deep), wide(own) / 2, 3), "and in one of a 3D one", `${wide(deep)}`);
		const moving = (some) => [{ ...image("a", "white.png", { scaleX: 0.1, scaleY: 0.2, motionBlur: some }), animations: { "transform.positionX": keys([0, -300], [0.5, 300]) } }];
		const still = await drawn("moves", moving(false), { seconds: 0.25, background: "#000000", isKept: false, at: [[0.5, 0.5]] });
		await drawn("moves-blurred", moving(true), { seconds: 0.25, background: "#000000" });
		const edges = await ask("steps", { name: "moves-blurred", y: 0.5, from: 0.3, to: 0.7 });
		t.check(same(still.colors[0], WHITE) && edges.most < 90 && edges.brightest > 200, "with motion blur it is spread along its way", JSON.stringify(edges));
		// The camera goes back from 2 to 10 in half a second: about a tenth of the picture's size in each frame.
		const leaves = (some) => [image("a", "white.png", { scaleX: 0.5, scaleY: 0.5 }), { ...camera({ motionBlur: some }), animations: { "params.cameraDistance": keys([0, 2], [0.5, 10]) } }];
		await drawn("camera-leaves", leaves(false), { seconds: 0.1, background: "#000000", isKept: false });
		await drawn("camera-leaves-blurred", leaves(true), { seconds: 0.1, background: "#000000" });
		const [sharp, soft] = [await ask("steps", { name: "camera-leaves", y: 0.5, from: 0, to: 0.45 }), await ask("steps", { name: "camera-leaves-blurred", y: 0.5, from: 0, to: 0.45 })];
		t.check(sharp.most > 100 && soft.most < 70 && soft.brightest > 200, "so is all of it when the camera moves by its distance", `${JSON.stringify(sharp)}, ${JSON.stringify(soft)}`);
		// A model that turns once in half a second, and one that stands still.
		const spins = (some, to) => [{ ...model("dice", "dice.glb", { motionBlur: some }), animations: { rotationY: keys([0, 0], [0.5, to]) } }];
		for (const [name, to] of [["spins", 360], ["stands", 0]]) {
			await drawn(name, spins(false, to), { seconds: 0.2, isKept: false });
			await drawn(`${name}-blurred`, spins(true, to), { seconds: 0.2 });
		}
		const [spun, stood] = [await apart("spins", "spins-blurred"), await apart("stands", "stands-blurred")];
		t.check(spun.share > 0.03 && stood.most <= 1, "and a model that turns, but not one that stands", `${(spun.share * 100).toFixed(1)} % differ, ${stood.most}`);
	});

	await part("models alone that turn", async () => {
		const flat = { isFlat: true, seconds: 0.2, background: "#000000" };
		const dices = (some, moves, animations) => [{ ...model("dice", "dice.glb", { motionBlur: some, ...moves }), animations }];
		const spin = { rotationY: keys([0, 0], [0.5, 360]) };
		const goes = { "transform.positionX": keys([0, -200], [0.5, 200]) };
		const both = async (name, animations, more = {}) => {
			await drawn(name, dices(false, {}, animations), { ...flat, isKept: false, ...more });
			await drawn(`${name}-blurred`, dices(true, {}, animations), { ...flat, ...more });
			return { ...(await apart(name, `${name}-blurred`)), drawn: await ask("drawn") };
		};
		const said = ({ share, most, drawn }) => `${(share * 100).toFixed(1)} % differ, by ${most} at most; drawn ${drawn} times`;
		const spun = await both("alone-spins", spin);
		t.check(spun.share > 0.01 && spun.most > 60 && spun.drawn > 8 && spun.drawn <= 32, "a model on a flat canvas that turns is blurred", said(spun));
		const seen = await both("alone-camera", { cameraOrbit: keys([0, 0], [0.5, 360]) });
		t.check(seen.share > 0.01 && seen.drawn > 8 && seen.drawn <= 32, "also when its own camera goes round it", said(seen));
		const stood = await both("alone-stands", { rotationY: keys([0, 30], [0.5, 30]) });
		t.check(stood.most <= 1 && stood.drawn === 1, "one that stands is drawn once, as without the blur", said(stood));
		const gone = await both("alone-goes", goes);
		t.check(gone.share > 0.01 && gone.drawn === 1, "one that only goes somewhere is drawn once too", said(gone));
		const two = await both("alone-goes-and-spins", { ...spin, ...goes });
		// Beside the same turn in one place: as much light about the same middle, but spread. Its width would not tell, as the turn can draw its sides in.
		await drawn("alone-spins-there", dices(true, { x: -40 }, spin), { ...flat, isKept: false });
		const [here, there] = [await ask("lit", { name: "alone-goes-and-spins-blurred" }), await ask("lit", { name: "alone-spins-there" })];
		const spread = await apart("alone-goes-and-spins-blurred", "alone-spins-there");
		t.check(two.drawn > 8 && two.drawn <= 32 && near(here.middle[0], there.middle[0], 2) && near(here.sum / there.sum, 1, 0.03) && spread.share > 0.003 && spread.most > 40, "and one that does both is spread along its way as it turns", `${said(two)}; middles ${here.middle[0].toFixed(1)} and ${there.middle[0].toFixed(1)}, light ${(here.sum / there.sum).toFixed(3)}, ${(spread.share * 100).toFixed(1)} % differ from the turn in one place, by ${spread.most} at most`);
		// The arm of the crane swings by the animation of its file.
		const cranes = (some, more) => [model("crane", "crane.glb", { modelAnimationName: "swing", modelAnimationLoop: "loop", modelAnimationSpeed: 10, motionBlur: some, ...more })];
		await drawn("alone-plays", cranes(false), { ...flat, isKept: false });
		await drawn("alone-plays-blurred", cranes(true), flat);
		const plays = { ...(await apart("alone-plays", "alone-plays-blurred")), drawn: await ask("drawn") };
		t.check(plays.share > 0.002 && plays.drawn > 8 && plays.drawn <= 32, "and one that plays its own animation", said(plays));
		await drawn("alone-still", cranes(true, { modelAnimation: "still" }), { ...flat, isKept: false });
		t.check((await ask("drawn")) === 1, "which is drawn once while that stands still");
		const text = (some) => [{ ...words("text", "3D", { "text3d.enabled": true, "text3d.depth": 40, fontSize: 40, motionBlur: some }), animations: { rotationY: keys([0, -60], [0.5, 140]) } }];
		await drawn("alone-letters", text(false), { ...flat, isKept: false });
		await drawn("alone-letters-blurred", text(true), flat);
		const letters = { ...(await apart("alone-letters", "alone-letters-blurred")), drawn: await ask("drawn") };
		t.check(letters.share > 0.005 && letters.drawn > 8 && letters.drawn <= 32, "a text in 3D that turns", said(letters));
	});

	await part("the same picture", async () => {
		const clips = [
			{ ...model("crane", "crane.glb", { modelAnimationName: "swing", modelAnimationLoop: "loop", y: 20 }), animations: { "transform.positionX": keys([0, -120], [4, 120]) } },
			model("ball", "ball.glb", { scaleX: 0.2, scaleY: 0.2, x: 160, y: 100, opacity: 0.6 }),
			words("words", "3D", { y: -130, z: -80 }),
			ground({ y: 150, groundShow: "color" }),
			light("sun", { x: 300, y: -500, z: 300, lightShadow: true }),
			{ ...camera({ cameraElevation: 15, cameraGlow: 30, cameraCorners: 40 }), animations: { "params.cameraOrbit": keys([0, -30], [4, 40]) } },
		];
		const text = scene(clips);
		await ask("open", { text, files });
		const times = [0, 0.7, 1.4, 2.6, 3.9];
		const first = [];
		for (const seconds of times) first.push(await ask("still", { name: `film ${seconds}`, seconds, png: true }));
		for (const [i, seconds] of times.entries()) keep("space", `film-${seconds}.png`, first[i].png);
		t.check(new Set(first.map((p) => p.print)).size === times.length, "each moment is another picture");
		const again = [];
		for (const seconds of [...times].reverse()) again.unshift((await ask("still", { name: "again", seconds })).print);
		t.check(again.every((print, i) => print === first[i].print), "asked for the other way round, each is the same to the last bit", again.map((print, i) => print === first[i].print).join(" "));
		const live = await ask("live", { name: "live", text, files, seconds: 1.4 });
		const off = await apart("live", "film 1.4");
		t.check(live.notes.length === 0 && off.most <= 1, "the preview shows the same picture, once all of it is there", `at most ${off.most} apart, drawn ${live.count} times`);
	});
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log([...new Set(said)].slice(-30).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
