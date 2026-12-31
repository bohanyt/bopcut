// Draws made-up models in Chrome, one at a time, and measures where they are, how they are lit and how they move.
//
//   SCRATCH=<a folder outside the repository> node model-run.mjs
//
// The pictures go to SCRATCH/sources/model/<case>.png.

import fs from "node:fs";
import path from "node:path";
import { keep, open, scratch, serve, tally } from "../sources/lib.mjs";
import { apart, bricks, crane, dice, plainBall, SIDES } from "./made-up.mjs";

const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const write = (name, bytes) => fs.writeFileSync(path.join(media, name), bytes);
write("dice.glb", dice());
write("ball.glb", plainBall());
write("crane.glb", crane());
write("change.glb", dice());
write("cut.glb", crane().subarray(0, 900));
write("apart.gltf", apart());
for (const [name, bytes] of Object.entries(bricks())) write(name, bytes);
write("words.glb", "this is no model");

const t = tally();
const { server, asked } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const model = (what) => tab.evaluate((x) => window.check.model(x), what);
const near = (a, b, by) => Math.abs(a - b) <= by;
const same = (a, b, by = 3) => b.every((v, i) => near(a[i], v, by));
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
const middle = [[0.5, 0.5]];
const wide = (box) => box[2] - box[0];
const high = (box) => box[3] - box[1];
/** How much of the picture's height something 1 unit high takes up, this far from the eye. */
const share = (size, far, fov = 45) => size / (2 * far * Math.tan((fov * Math.PI) / 360));

try {
	const three = () => [...asked.keys()].filter((name) => name.startsWith("/packages/three/"));
	t.check(three().length === 0, "three.js is not loaded before there is a model", three().join(" "));

	await part("the dice", async () => {
		const front = await model({ name: "dice.glb", at: middle, png: true });
		if (front.none) throw Error(front.notes.join(" "));
		keep("model", "dice.png", front.png);
		t.check(three().length > 0, "it is with the first one", three().map((name) => path.basename(name)).join(" "));
		t.check(front.width === 360 && front.height === 360 && front.size.join() === "360,360", "a model that is fitted is a square as high as the frame", `${front.width}x${front.height}`);
		// 2 units large with its front at 1, seen from 3.5.
		t.check(same(front.colors[0], SIDES.front) && near(wide(front.box), share(2, 2.5), 0.006) && near(high(front.box), share(2, 2.5), 0.006) && near(front.box[0] + front.box[2], 1, 0.006), "it stands in the middle, 2 units large, and shows its front", `${wide(front.box).toFixed(4)} of ${share(2, 2.5).toFixed(4)}`);
		const seen = async (what, settings, side) => {
			const out = await model({ name: "dice.glb", settings, at: middle });
			t.check(same(out.colors[0], SIDES[side]), `${what} shows its ${side}`, String(out.colors[0]));
			return out;
		};
		await seen("the camera a quarter around to the right", { cameraOrbit: 90 }, "right");
		await seen("the camera half around", { cameraOrbit: 180 }, "back");
		await seen("the camera above", { cameraElevation: 80 }, "top");
		await seen("the camera below", { cameraElevation: -80 }, "bottom");
		await seen("turned by 90 around y", { rotationY: 90 }, "left");
		await seen("turned by 90 around x", { rotationX: 90 }, "top");
		const small = await model({ name: "dice.glb", settings: { modelScale: 0.5 } });
		t.check(near(wide(small.box), share(1, 3), 0.006), "modelScale 0.5 is half as large", `${wide(small.box).toFixed(4)} of ${share(1, 3).toFixed(4)}`);
		const near2 = await model({ name: "dice.glb", settings: { cameraDistance: 6, cameraFov: 60 } });
		t.check(near(wide(near2.box), share(2, 5, 60), 0.006), "the distance and the angle of the camera", `${wide(near2.box).toFixed(4)} of ${share(2, 5, 60).toFixed(4)}`);
		const aside = await model({ name: "dice.glb", settings: { cameraTargetX: 1, cameraDistance: 8 } });
		const rolled = await model({ name: "dice.glb", settings: { cameraTargetX: 1, cameraDistance: 8, cameraRoll: 90 } });
		const mid = (box) => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
		t.check(mid(aside.box)[0] < 0.4 && near(mid(aside.box)[1], 0.5, 0.01) && mid(rolled.box)[1] < 0.4 && near(mid(rolled.box)[0], 0.5, 0.01), "looking past it to the right leaves it on the left, and a roll of 90 brings that to the top", `${mid(aside.box).map((x) => x.toFixed(3))}, ${mid(rolled.box).map((x) => x.toFixed(3))}`);
		// In the file it is 1 large and 3 to the right.
		const stored = await model({ name: "dice.glb", settings: { modelPlacement: "file", cameraTargetX: 3, cameraDistance: 2 } });
		t.check(stored.size.join() === "640,360" && near(high(stored.box), share(1, 1.5), 0.006) && near(wide(stored.box), (share(1, 1.5) * 360) / 640, 0.006), "placed as in its file, it fills the frame's shape and is where and as large as the file says", `${high(stored.box).toFixed(4)} of ${share(1, 1.5).toFixed(4)}`);
	});

	await part("sizes", async () => {
		const small = await model({ name: "dice.glb", scale: 0.5 });
		const large = await model({ name: "dice.glb", look: 2 });
		const most = await model({ name: "dice.glb", look: 40 });
		t.check(small.width === 180 && large.width === 720 && most.width === 2048 && [small, large, most].every((o) => o.size[0] === 360 && near(wide(o.box), share(2, 2.5), 0.008)), "drawn for the size it is seen at, at most 2,048 pixels, and always the same picture", `${small.width}, ${large.width}, ${most.width}`);
	});

	await part("movement", async () => {
		const names = await tab.evaluate(() => window.check.names("crane.glb"));
		t.check(names.animations.join() === "swing,lift" && names.parts.join() === "crane,foot,mast,arm,rope,load", "the names of its animations and parts", JSON.stringify(names));
		const eye = { cameraElevation: 22, cameraOrbit: 25, cameraDistance: 3.6, modelShadow: "all" };
		const swing = { ...eye, modelAnimationName: "swing" };
		const at = (seconds, settings = swing, more = {}) => model({ name: "crane.glb", seconds, settings, ...more });
		const first = {};
		for (const seconds of [0, 0.5, 1, 1.5, 2]) {
			const out = await at(seconds, swing, { png: true });
			keep("model", `crane-swing-${seconds}.png`, out.png);
			first[seconds] = out.print;
		}
		t.check(new Set(Object.values(first)).size === 5, "its animation moves it");
		const back = [];
		for (const seconds of [1.5, 0, 2, 1, 0.5]) back.push((await at(seconds)).print === first[seconds]);
		t.check(back.every(Boolean), "a moment is the same picture whatever was drawn before it", back.join(" "));
		await tab.evaluate(() => window.check.fresh());
		t.check((await at(1.5)).print === first[1.5] && (await at(0.5)).print === first[0.5], "and the same from one that has drawn nothing else");
		const [held, later] = [await at(2), await at(7)];
		t.check(held.print === later.print && held.drawn === later.drawn, "over, it stays at its end and is not drawn again", `${held.drawn}, ${later.drawn}`);
		const is = async (what, seconds, settings, moment) => t.check((await at(seconds, { ...swing, ...settings })).print === first[moment], what);
		await is("looped, 2.5 s is 0.5 s", 2.5, { modelAnimationLoop: "loop" }, 0.5);
		await is("back and forth, 3 s is 1 s on the way back", 3, { modelAnimationLoop: "pingpong" }, 1);
		await is("at twice the speed, 0.75 s is 1.5 s", 0.75, { modelAnimationSpeed: 2 }, 1.5);
		await is("begun at 1 s, 0.5 s is 1.5 s", 0.5, { modelAnimationStart: 1 }, 1.5);
		await is("still, it stands at its start whatever the time", 1.7, { modelAnimation: "still", modelAnimationStart: 1 }, 1);
		const both = await at(1, eye, { png: true });
		keep("model", "crane-both.png", both.png);
		t.check(both.print !== first[1], "without a name all its animations play together");
		const gone = await at(1, { ...swing, "part.mast.visible": false }, { png: true });
		const lower = await at(1, { ...swing, "part.arm.rotationZ": -30, "part.load.scale": 1.8, "part.foot.positionY": 0.2 }, { png: true });
		keep("model", "crane-without-mast.png", gone.png);
		keep("model", "crane-parts.png", lower.png);
		t.check(high(gone.box) < high(both.box) * 0.6 && lower.print !== first[1] && (await at(1)).print === first[1], "a part is hidden, turned, made larger, and stands as before when that is gone", `${high(gone.box).toFixed(3)} high without the mast, ${high(both.box).toFixed(3)} with it`);
		const [soft, hard] = [await at(0, { ...swing, modelTexture: "smooth" }), await at(0, { ...swing, modelTexture: "pixel" }, { png: true })];
		keep("model", "crane-pixel.png", hard.png);
		t.check(soft.print !== hard.print && (await at(0)).print === soft.print, "its picture is read hard or soft, and soft again after");
		console.log(`       ${(await tab.evaluate((x) => window.check.speed(x), { name: "crane.glb", settings: { ...swing, modelAnimationLoop: "loop" }, frames: 30 })).toFixed(1)} ms for a frame of it on this machine, without a graphics card`);
	});

	await part("light", async () => {
		const sides = [[0.25, 0.5], [0.75, 0.5], [0.5, 0.2], [0.5, 0.8]];
		const ball = (settings, more = {}) => model({ name: "ball.glb", settings, at: sides, ...more });
		const left = await ball({ lightX: -5, lightY: 0, lightZ: 1 }, { png: true });
		keep("model", "ball-left.png", left.png);
		const [l, r] = left.colors;
		t.check(l[0] > r[0] + 60, "a light from the left", `${l[0]} left, ${r[0]} right`);
		const even = await ball({ lightIntensity: 0, ambientIntensity: 1 });
		t.check(even.colors.every((c) => same(c, even.colors[0], 2)) && even.colors[0][0] > 100, "only the even light: every side alike", even.colors.map((c) => c[0]).join(" "));
		const red = await ball({ lightColor: "#ff0000ff", ambientIntensity: 0 });
		t.check(red.colors[2][0] > 100 && red.colors[2][1] < 3, "a red light", String(red.colors[2]));
		const shadowed = { cameraElevation: 25, cameraDistance: 5, lightX: 3, lightY: 3, lightZ: 0, modelShadowOpacity: 1 };
		const [off, on] = [await ball(shadowed), await ball({ ...shadowed, modelShadow: "ground" }, { png: true })];
		const blue = await ball({ ...shadowed, modelShadow: "ground", modelShadowColor: "#0000ff" }, { boxOf: [0, 0, 255] });
		keep("model", "ball-shadow.png", on.png);
		t.check(on.share > off.share * 1.15 && on.box[0] < off.box[0] - 0.05 && blue.share > 0.02, "its shadow lies on the ground, away from the light, in its colour", `${(on.share * 100).toFixed(1)} % covered, ${(off.share * 100).toFixed(1)} % without; ${(blue.share * 100).toFixed(1)} % blue`);
		const raised = await ball({ ...shadowed, modelShadow: "ground", modelGround: 1 });
		t.check(raised.print !== on.print, "the ground can be raised");
	});

	await part("behind it", async () => {
		const corners = [[0.02, 0.01], [0.02, 0.99]];
		const behind = async (settings) => (await model({ name: "ball.glb", settings, at: corners })).colors;
		t.check((await behind({}))[0][3] === 0, "nothing");
		const color = await behind({ modelBackground: "color", modelBackgroundColor: "#336699" });
		t.check(color.every((c) => same(c, [0x33, 0x66, 0x99, 255], 0)), "a colour", String(color[0]));
		const blend = await behind({ modelBackground: "gradient", modelBackgroundColor: "#ff0000", modelBackgroundBottom: "#0000ff" });
		t.check(same(blend[0], [255, 0, 0, 255], 5) && same(blend[1], [0, 0, 255, 255], 5), "a gradient", blend.join(" / "));
		const sky = await model({ name: "crane.glb", seconds: 1, settings: { modelBackground: "sky", cameraElevation: 8, cameraOrbit: 25, modelShadow: "all", modelPlacement: "file", cameraDistance: 6, cameraTargetY: 1.4 }, at: [[0.02, 0.02]], png: true });
		keep("model", "crane-sky.png", sky.png);
		t.check(sky.colors[0][2] > sky.colors[0][0] && sky.colors[0][3] === 255, "a sky", String(sky.colors[0]));
	});

	await part("shading", async () => {
		// The light comes from the right, so the front of the dice has none of it.
		const aside = { lightX: 5, lightY: 0, lightZ: 0 };
		const flat = await model({ name: "dice.glb", settings: { ...aside, modelShading: "flat" }, at: middle });
		t.check(same(flat.colors[0], [142, 4, 18], 2), "flat: the colour of its formula", String(flat.colors[0]));
		const toon = await model({ name: "dice.glb", settings: { ...aside, modelShading: "toon", toonOutline: 0 }, at: middle });
		t.check(same(toon.colors[0], [125, 0, 0], 2), "cartoon: the colour of its formula", String(toon.colors[0]));
		t.check(same((await model({ name: "dice.glb", at: middle })).colors[0], SIDES.front, 0), "and its own again");
		const far = { cameraDistance: 5 };
		const plain = await model({ name: "ball.glb", settings: far });
		const line = await model({ name: "ball.glb", settings: { ...far, modelShading: "toon", toonOutline: 12, toonOutlineColor: "#00ff00" }, png: true });
		const edge = await model({ name: "ball.glb", settings: { ...far, modelSoftEdge: 24 } });
		keep("model", "ball-toon.png", line.png);
		t.check(near(wide(line.box) - wide(plain.box), 24 / 360, 0.01), "the line around it is as wide as it says", `${((wide(line.box) - wide(plain.box)) * 180).toFixed(1)} of 12 pixels on each side`);
		t.check(near(wide(edge.box) - wide(plain.box), 24 / 360, 0.01), "and so is a soft edge", `${((wide(edge.box) - wide(plain.box)) * 180).toFixed(1)} of 12`);
		for (const kind of ["flat", "toon"]) {
			const out = await model({ name: "crane.glb", seconds: 1, settings: { modelShading: kind, cameraElevation: 22, cameraOrbit: 25, toonHighlight: 0.6 }, png: true });
			keep("model", `crane-${kind}.png`, out.png);
		}
	});

	await part("models of other programs", async () => {
		for (const name of Object.keys(bricks())) {
			const isScan = name === "scan.ply";
			const out = await model({ name, at: middle, png: true });
			if (out.none) {
				t.fail(`${name}: ${out.notes.join(" ")}`);
				continue;
			}
			keep("model", `${name.replace(".", "-")}.png`, out.png);
			// The scan is flat, so it stands half a brick further away. Its points are wider than where they are.
			const [w, h] = [share(2, isScan ? 3.5 : 3), share(1, isScan ? 3.5 : 3)];
			t.check(near(wide(out.box), w, isScan ? 0.04 : 0.006) && near(high(out.box), h, isScan ? 0.04 : 0.006), `${name} is a brick, twice as wide as high`, `${wide(out.box).toFixed(4)} by ${high(out.box).toFixed(4)} of ${w.toFixed(4)} by ${h.toFixed(4)}`);
			const [r, g, b] = out.colors[0];
			const isGrey = /obj|stl/.test(name);
			t.check(isGrey ? Math.abs(r - g) < 30 && r > 60 : r > g * 2 && r > b * 2 && r > 60, `${name} has the color of its file`, String(out.colors[0]));
		}
		const [low, up] = [await model({ name: "brick.fbx", seconds: 0, settings: { modelAnimationName: "rise", modelPlacement: "file", cameraDistance: 16 } }), await model({ name: "brick.fbx", seconds: 0.99, settings: { modelAnimationName: "rise", modelPlacement: "file", cameraDistance: 16 } })];
		t.check(low.box && up.box && low.box[1] - up.box[1] > 0.2, "the animation in an FBX plays", `${low.box?.[1]}, ${up.box?.[1]}`);
	});

	await part("files that cannot be drawn", async () => {
		for (const [name, why] of [["missing.glb", "404"], ["words.glb", "no 3D model"], ["cut.glb", "not whole"], ["apart.gltf", "other files"]]) {
			const out = await model({ name });
			t.check(out.none && out.notes.length === 1 && out.notes[0].includes(why), `${name} is left out and says why`, out.notes?.join(" "));
		}
		t.check(same((await model({ name: "change.glb", at: middle })).colors[0], SIDES.front), "a file is drawn");
		write("change.glb", plainBall());
		await tab.evaluate(() => window.check.forget("change.glb"));
		const other = await model({ name: "change.glb", at: middle });
		t.check(!same(other.colors[0], SIDES.front), "changed and forgotten, it is read again", String(other.colors[0]));
	});

	await part("the graphics card", async () => {
		const what = { name: "crane.glb", seconds: 1, settings: { cameraOrbit: 25 } };
		const before = await model(what);
		const told = await tab.evaluate(() => window.check.lose());
		const after = await model({ ...what, seconds: 0.4 });
		const again = await model(what);
		t.check(told > 0 && !after.none && again.print === before.print, "lost, the models come back by themselves, and are the same", `told ${told} times`);
	});
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log(said.slice(-20).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
