// Plays a film in which something new comes all the time, and looks at what had to be made while a picture was drawn:
// nothing, when it was got ready before (web/sources/ahead.js). How long pictures take is printed and not judged: the
// computers of these checks have no graphics card.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node smooth-run.mjs

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { open, scratch, serve, tally } from "../sources/lib.mjs";
import { crane, dice, png } from "./made-up.mjs";
import { camera, graphic, ground, image, light, mask, model, scene, words } from "./scenes.mjs";

const media = path.join(scratch, "media");
fs.mkdirSync(media, { recursive: true });
const write = (name, bytes) => fs.writeFileSync(path.join(media, name), bytes);
write("dice.glb", dice());
write("crane.glb", crane());
const plain = (w, h, color) => png(Array.from({ length: h }, () => Array.from({ length: w }, () => color)));
const COLORS = [[200, 60, 60], [60, 200, 60], [60, 60, 200], [200, 200, 60], [60, 200, 200]];
const SIZES = [[1200, 900], [640, 360], [900, 1200], [320, 320], [2400, 1600]];
for (const [i, [w, h]] of SIZES.entries()) write(`p${i}.png`, plain(w, h, COLORS[i]));
for (const [i, color] of ["orange", "purple", "teal"].entries()) {
	const from = ["-f", "lavfi", "-i", `color=${color}:s=${480 + i * 160}x${270 + i * 90}:r=30:d=3`];
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...from, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "30", path.join(media, `v${i}.mp4`)], { windowsHide: true });
}
const files = [
	...["dice.glb", "crane.glb"].map((id) => ({ id, model: true, silent: true })),
	...SIZES.map(([width, height], i) => ({ id: `p${i}.png`, width, height, silent: true })),
	...[0, 1, 2].map((i) => ({ id: `v${i}.mp4`, width: 480 + i * 160, height: 270 + i * 90, silent: true })),
];

const FIRST = 3;
const STEP = 0.5;
const at = (nth, more = {}) => ({ start: FIRST + nth * STEP, seconds: STEP, ...more });
const small = { scaleX: 0.5, scaleY: 0.5 };
const kind = (type, params) => [{ id: type, type, enabled: true, params }];
const clip = (id, file, nth, more) => ({ ...image(id, file, small, at(nth, more)), type: "video", sourceDuration: 360000 });
/** Ten of them on one track, one right after the other: each is another kind of thing, and wants something of its own. */
const overlays = [
	image("o0", "p0.png", small, at(0)),
	clip("o1", "v0.mp4", 1),
	image("o2", "p1.png", small, at(2, { effects: kind("blur", { intensity: 40 }) })),
	clip("o3", "v1.mp4", 3, { effects: kind("black-white", { intensity: 100, contrast: 0 }) }),
	image("o4", "p2.png", small, at(4, { masks: [mask("heart", {})] })),
	image("o5", "p3.png", { ...small, blendMode: "screen" }, at(5)),
	clip("o6", "v2.mp4", 6, { effects: kind("pixelate", { size: 30 }) }),
	image("o7", "p4.png", { scaleX: 0.3, scaleY: 0.3 }, at(7)),
	image("o8", "p0.png", small, at(8, { effects: kind("glow", { intensity: 60, threshold: 20 }) })),
	image("o9", "p1.png", small, at(9, { masks: [mask("freeform", { path: [[-0.3, -0.3], [0.3, -0.3], [0, 0.4]] })] })),
];
const [ONE, TWO, END] = [FIRST + 10 * STEP + 3, FIRST + 10 * STEP + 7, FIRST + 10 * STEP + 9];
const compound = (id, sceneId, start) => ({ ...image(id, null, {}, { start, seconds: 2 }), type: "compound", mediaId: undefined, sceneId });
const inside = { seconds: 2 };
const text = scene(
	[
		overlays,
		[compound("space1", "s2", ONE), compound("space2", "s3", TWO)],
		// Texts above all of them: when something comes below them they are the same in another row.
		words("always", "Always there", { y: 150, fontSize: 6 }, { seconds: END }),
		[1, 4, 8].map((nth) => words(`w${nth}`, `Words ${nth}`, { y: -140, fontSize: 10 }, at(nth))),
		[graphic("star", "star", { y: -60, scaleX: 0.3, scaleY: 0.3, fill: "#ffee00" }, at(5))],
	],
	{
		isFlat: true,
		seconds: END,
		scenes: [
			["s2", [model("dice", "dice.glb", { scaleX: 0.4, scaleY: 0.4 }, inside), light("sun", { x: 200, y: -500, z: 400, lightShadow: true }, inside), ground({ y: 110, groundShow: "color", groundColor: "#777777" }, inside), camera({}, inside)], false],
			["s3", [image("card", "p3.png", { x: -150, z: -80, scaleX: 0.3, scaleY: 0.3 }, inside), model("crane", "crane.glb", { modelAnimationName: "swing", modelAnimationLoop: "loop", scaleX: 0.7, scaleY: 0.7 }, inside), words("inner", "In the space", { y: 120, z: 40, fontSize: 6 }, inside), light("around", { lightKind: "surroundings", lightRoom: "studio", lightIntensity: 1 }, inside), camera({ cameraGlow: 20 }, inside)], false],
		],
	},
);

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("../space/smooth.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
const ms = (x) => `${Math.round(x)} ms`;
/** The first picture of each new thing, and what had to be made for it. */
function changes(pictures, moments) {
	return moments.map((moment) => pictures.find(({ seconds }) => seconds >= moment - 1e-3)).map((picture, i) => ({ moment: moments[i], firsts: picture?.firsts ?? ["nothing was drawn"], missing: picture?.missing ?? 1 }));
}
const tell = (what, { slowest, count, longest }) => {
	console.log(`       ${what}: ${count} pictures of the screen, the longest step between two ${ms(longest.ms)}${longest.what ? ` (${longest.what})` : ""}; the slowest:`);
	for (const { seconds, gap, drawing, ahead, firsts } of slowest) console.log(`         ${seconds.toFixed(2)} s: ${ms(gap)}, drawing ${ms(drawing)}, getting ready ${ms(ahead)}${firsts.length ? `; made in it: ${firsts.join(", ")}` : ""}`);
};
const judge = (what, pictures, moments) => {
	const all = changes(pictures, moments);
	const bad = all.filter(({ firsts, missing }) => firsts.length || missing);
	t.check(bad.length === 0, what, bad.length ? bad.map(({ moment, firsts, missing }) => `${moment} s: ${firsts.join(", ") || "made nothing"}${missing ? `, ${missing} missing` : ""}`).join("; ") : `${all.length} changes, 0 first uses`);
};

/** A quarter of the speed: these computers need that long for what a graphics card does between two pictures. */
const SLOW = 0.25;
const flat = overlays.map((_, i) => FIRST + i * STEP);
const WHOLE = { from: FIRST - 1, to: TWO + 0.5 };
try {
	await ask("getReady", false);
	await ask("open", { text, files });
	const before = await ask("play", WHOLE);
	tell("at its own speed, with nothing but the files opened before", before);
	const made = changes(before.pictures, [...flat, ONE, TWO]).filter(({ firsts }) => firsts.length);
	t.check(made.length >= 8, "without getting ready most changes make something: this check sees it", made.map(({ moment, firsts }) => `${moment} s: ${firsts.length}`).join(", "));
	const heard = said.length;
	await ask("getReady", true);
	await ask("open", { text, files });
	const after = await ask("play", WHOLE);
	tell("at its own speed", after);
	const drawing = ({ slowest }, moment) => slowest.find(({ seconds }) => Math.abs(seconds - moment) < 0.1)?.drawing;
	for (const moment of [ONE, TWO]) console.log(`       the 3D scene at ${moment} s: its first picture took ${ms(drawing(before, moment) ?? 0)} to draw before, ${ms(drawing(after, moment) ?? 0)} now (0: not among the slowest)`);
	const still = changes(after.pictures, [...flat, ONE, TWO]).filter(({ firsts }) => firsts.length);
	console.log(`       changes that had to make something: ${made.length} of 12 before, ${still.length} now ${still.map(({ moment, firsts }) => `(${moment} s: ${firsts.join(", ")})`).join(" ")}`);

	await ask("open", { text, files });
	const ten = await ask("play", { from: FIRST - 1, to: FIRST + 10 * STEP + 0.2, speed: SLOW });
	tell("ten overlays", ten);
	t.check(ten.notes.length === 0, "everything of the film can be shown", JSON.stringify(ten.notes));
	judge("ten overlays one after the other: nothing is made while the first picture of one is drawn", ten.pictures, flat);

	const spaces = await ask("play", { from: ONE - 2, to: ONE + 0.4, speed: SLOW });
	tell("a 3D scene", spaces);
	judge("a 3D scene begins: its programs, textures and shapes are there", spaces.pictures, [ONE]);
	const second = await ask("play", { from: TWO - 2, to: TWO + 0.4, speed: SLOW });
	tell("another 3D scene", second);
	judge("so does another one, with a picture, a text and the light of a room in it", second.pictures, [TWO]);

	// The page opened anew, and the film played from a place in the middle.
	await ask("open", { text, files });
	const middle = await ask("play", { from: FIRST + 4.2 * STEP, to: FIRST + 8 * STEP + 0.2, speed: SLOW });
	tell("from the middle", middle);
	judge("played from the middle, the same", middle.pictures, flat.slice(5, 9));

	const rests = await ask("rests", { from: 0.5, to: FIRST - 0.2 });
	t.check(rests.during.kept > rests.before.kept && rests.after.keptBytes <= rests.before.keptBytes && rests.after.decoders <= rests.before.decoders, "what was made ready and is not shown is given back", JSON.stringify(rests));
	t.check(rests.asked === 0 && rests.isSame, "a film that stands still does nothing", `${rests.asked} tasks asked for`);

	await ask("close");
	// A card of software says the first two whenever WebGL takes a canvas of WebGPU (`takes` in web/space/draw.js).
	const plain = (line) => line.replace(/^\[\.WebGL-\w+\]\s*/, "");
	const odd = (lines) => [...new Set(lines.filter((line) => /error|invalid|could not be made ready/i.test(line) && !/404|unable to begin access|shared image is not being accessed/.test(line)).map(plain))];
	const [first, all] = [odd(said.slice(0, heard)), odd(said)];
	t.check(all.every((line) => first.includes(line)), "the browser complained of nothing that it does not say without getting ready", `${all.slice(0, 4).join(" | ") || "nothing"}; without: ${first.slice(0, 4).join(" | ") || "nothing"}`);
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log([...new Set(said)].slice(-30).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
