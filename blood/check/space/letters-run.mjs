// Text in 3D: the shapes of its letters beside the page, then whole texts in Chrome: they stand where the flat text
// stands, have sides and light, and move letter by letter.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> PACKAGES=<node_modules with three> node letters-run.mjs
//
// The pictures go to SCRATCH/sources/letters/<case>.png.

import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { keep, open, serve, tally } from "../sources/lib.mjs";
import { camera, graphic, ground, keys, light, scene, words } from "./scenes.mjs";

const three = pathToFileURL(path.join(process.env.PACKAGES, "three/")).href;
// As the import map of a page.
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (name, context, next) => next(name === "three" ? "${three}build/three.module.js" : name, context);`)}`);
const { checkShapes } = await import("./letter-shapes.mjs");

const t = tally();
checkShapes(t.check);
const { server } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
const near = (a, b, by) => Math.abs(a - b) <= by;
const [RED, WHITE] = [[255, 0, 0], [255, 255, 255]];

let nth = 0;
/** The picture of a scene at `seconds`, kept as `name`. */
async function drawn(name, clips, { seconds = 0, isFlat = true, isKept = true, at = [[0.5, 0.5]], ...more } = {}) {
	const out = await ask("scene", { name, text: scene(clips, { isFlat, ...more }), files: [], seconds, at, png: isKept });
	if (out.notes.length) t.fail(`${name} has something to say: ${JSON.stringify(out.notes).slice(0, 400)}`);
	if (isKept) keep("letters", `${String(++nth).padStart(2, "0")}-${name}.png`, out.png);
	return out;
}
/** How much of a picture is the side of a letter: its color, darker where less light falls on it. */
const sides = async (name) => ({ share: (await where(name, [6, 3, 185], 75)).share });
const where = (name, color, by) => ask("where", { name, color, by });
const apart = (a, b) => ask("apart", { a, b });
const wide = ({ box }) => box[2] - box[0];
const high = ({ box }) => box[3] - box[1];
/** Its colors as they are, without light on them. */
const FLAT = { "text3d.enabled": true, "text3d.depth": 25, "text3d.edge": 0, "text3d.sideColor": "#0000ff", modelShading: "flat", color: "#ff0000" };
const solid = (content, some, more) => words("title", content, { ...FLAT, ...some }, more);

const part = async (what, work) => {
	const began = Date.now();
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 900)}`);
	}
	if (Date.now() - began > 15000) console.log(`       ${what} took ${Math.round((Date.now() - began) / 1000)} s`);
};

try {
	await part("places", async () => {
		const texts = [
			["one-line", "Game over", {}],
			["two-lines", "Left and\nlong enough", { textAlign: "left", fontSize: 14, letterSpacing: 6, lineHeight: 1.5 }],
			["upper-case", "small caps", { textCase: "upper", fontWeight: "normal", fontStyle: "italic", fontSize: 16 }],
			["moved", "Aside & up", { fontSize: 12, x: 90, y: -60, turn: 20, scaleX: 1.4, scaleY: 1.4 }],
		];
		for (const [name, content, some] of texts) {
			await drawn(`${name}-flat`, [words("title", content, { color: "#ff0000", ...some })], { isKept: false });
			await drawn(name, [solid(content, { "text3d.depth": 0, ...some })], { isKept: false });
			keep("letters", `${String(++nth).padStart(2, "0")}-${name}.png`, await ask("beside", { names: [`${name}-flat`, name] }));
			const [flat, thick] = [await where(`${name}-flat`, RED), await where(name, RED)];
			const { mean, share } = await apart(`${name}-flat`, name);
			t.check(flat.box.every((side, i) => near(side, thick.box[i], 1.5)) && share < 0.03, `${name}: without a thickness, its letters are where the flat ones are`, `${flat.box} and ${thick.box}; ${(share * 100).toFixed(2)} % of the points differ, mean ${mean.toFixed(2)}`);
		}
	});

	await part("thickness", async () => {
		await drawn("ahead", [solid("HI")], { isKept: false });
		t.check((await sides("ahead")).share < 0.002, "seen from the front, no side of it shows");
		for (const [name, turn] of [["turned-left", -35], ["turned-right", 35]]) await drawn(name, [solid("HI", { rotationY: turn })]);
		await drawn("thicker", [solid("HI", { rotationY: 35, "text3d.depth": 60 })]);
		const [left, right, thicker] = [await sides("turned-left"), await sides("turned-right"), await sides("thicker")];
		t.check(left.share > 0.005 && near(left.share, right.share, 0.004) && thicker.share > right.share * 1.7, "turned, its sides show in their own color, more of them when it is thicker", [left, right, thicker].map(({ share }) => `${(share * 100).toFixed(2)} %`).join(", "));
		await drawn("grows", [solid("HI", { rotationY: 35 }, { animations: { "text3d.depth": keys([0, 0], [4, 80]) } })], { isKept: false });
		const seen = [];
		for (const seconds of [0, 1, 3]) {
			await ask("still", { name: `grows ${seconds}`, seconds });
			seen.push((await sides(`grows ${seconds}`)).share);
		}
		t.check(seen[0] < 0.002 && seen[1] > 0.003 && seen[2] > seen[1] * 1.8, "its thickness has keyframes", seen.map((share) => `${(share * 100).toFixed(2)} %`).join(", "));
		await drawn("edge-straight", [solid("HI", { "text3d.edge": 12, "text3d.edgeShape": "straight", modelShading: "file", color: "#4080c0", rotationY: 20 })]);
		await drawn("edge-round", [solid("HI", { "text3d.edge": 12, "text3d.edgeShape": "round", modelShading: "file", color: "#4080c0", rotationY: 20 })]);
		t.check((await apart("edge-straight", "edge-round")).share > 0.003, "a cut-off edge is another one than a round one", `${((await apart("edge-straight", "edge-round")).share * 100).toFixed(2)} % of the points differ`);
		const fronts = await ask("fronts", { letters: ["a", "&", "@", "g", "%", "\u{1F600}", "\u{1F389}", "\u2764\uFE0F", "\u{1F1EE}\u{1F1E9}"], font: `bold 80px "Liberation Sans", sans-serif` });
		t.check(fronts.every(({ part }) => near(part, 1, 0.03)), "letters and emoji have their whole front", fronts.map(({ text, part, outlines }) => `${text} ${(part * 100).toFixed(1)} % of ${outlines}`).join(", "));
	});

	await part("light", async () => {
		const lit = { modelShading: "file", "text3d.edge": 2 };
		for (const [name, color] of [["white", WHITE], ["blue", [64, 128, 192]]]) {
			const hex = `#${color.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
			await drawn(`front-${name}`, [solid("HI", { ...lit, color: hex })]);
			await drawn(`flat-${name}`, [words("title", "HI", { color: hex })], { isKept: false });
			const [front, flat] = [await where(`front-${name}`, color, 45), await where(`flat-${name}`, color, 45)];
			t.check(front.share > flat.share * 0.8, `the front of a ${name} text that faces the camera has about its color`, `${(front.share * 100).toFixed(1)} % of the picture, ${(flat.share * 100).toFixed(1)} % when flat`);
		}
		const look = { ...lit, color: "#ffc53d", "text3d.sideColor": "#b8741a", "text3d.depth": 35, "text3d.edge": 4, rotationY: 26, rotationX: 6 };
		await drawn("plain", [solid("GOLD", look)]);
		await drawn("gold", [solid("GOLD", { ...look, "text3d.metal": 100, "text3d.shine": 80 })]);
		const metal = await apart("plain", "gold");
		t.check(metal.share > 0.03 && metal.most > 40, "metal mirrors a room", `${(metal.share * 100).toFixed(1)} % of the points differ`);
		await drawn("toon", [solid("TOON", { modelShading: "toon", color: "#ffd24a", "text3d.sideColor": "#a3a0b5", toonOutline: 6, toonOutlineColor: "#00ff00", rotationY: 26 })]);
		t.check((await where("toon", [0, 255, 0], 60)).share > 0.005, "a toon has its outline");
		await drawn("shadow", [solid("HI", { ...lit, modelShadow: "ground", modelShadowOpacity: 0.8, cameraElevation: 20, color: "#ffffff" })], { background: "#a0a0a0" });
		await drawn("no-shadow", [solid("HI", { ...lit, cameraElevation: 20, color: "#ffffff" })], { background: "#a0a0a0", isKept: false });
		t.check((await ask("darker", { a: "shadow", b: "no-shadow", by: 10 })) > 0.003, "its shadow lies on the ground it stands on");
	});

	await part("letters", async () => {
		const own = { fontSize: 30, letterSpacing: 20, "text3d.depth": 0 };
		const text = (some, more) => [solid("AB C", { ...own, ...some }, more)];
		await drawn("rest", text({}), { isKept: false });
		await drawn("letter-2", text({ "part.letter_2.positionY": 60 }));
		await drawn("word-2", text({ "part.word_2.positionY": 60, "part.letter_1.rotationY": 60 }));
		await drawn("alone", [solid("A", own)], { isKept: false });
		const rest = await where("rest", RED);
		const [up, word] = [await where("letter-2", RED), await where("word-2", RED)];
		// The room of the first letter, and that of the last one, in shares of the picture.
		const letter = wide(await where("alone", RED));
		const [first, last] = [(rest.box[0] + letter) / 640, (rest.box[2] - letter) / 640];
		const moved = async (a, from, to) => ask("half", { a, b: "rest", from, to });
		t.check((await moved("letter-2", 0, first - 0.01)) === 0 && (await moved("letter-2", last + 0.01, 1)) === 0 && near(rest.box[1] - up.box[1], 60, 1.5) && near(up.box[3], rest.box[3], 1.5), "a setting of the second letter moves that one alone, as many pixels up", `${rest.box} and ${up.box}`);
		t.check(near(rest.box[1] - word.box[1], 60, 1.5) && (await moved("word-2", 0, first)) > 50, "one of a word moves the word, and a letter turns where it stands", String(word.box));
		await drawn("dropping", text({}, { animations: { "part.letter_1.positionY": keys([0, 100], [2, 0]) } }), { seconds: 1, isKept: false });
		t.check(near(rest.box[1] - (await where("dropping", RED)).box[1], 50, 2), "keyframes alone move a letter");
	});

	await part("coming in", async () => {
		const own = { fontSize: 24, "text3d.depth": 10 };
		await drawn("come", [solid("HHHH", own)], { isKept: false });
		const full = await where("come", RED);
		await drawn("typed", [solid("HHHH", { ...own, typewriter: 0.5 })]);
		const typed = await where("typed", RED);
		t.check(near(typed.share, full.share / 2, 0.004) && near(typed.box[0], full.box[0], 1.5) && typed.box[2] < 330, "half typed, half of its letters are there, where they stay", `${(typed.share * 100).toFixed(2)} of ${(full.share * 100).toFixed(2)} %`);
		for (const preset of ["letters", "letters-pop", "typewriter"]) {
			await drawn(preset, [solid("HHHH", { ...own, "animation.in": preset, "animation.inDuration": 2 })], { seconds: 0.9 });
			const part = await where(preset, RED);
			await ask("still", { name: `${preset} later`, seconds: 3 });
			const { most } = await apart(`${preset} later`, "come");
			t.check(part.share > full.share * 0.1 && part.share < full.share * 0.98 && most === 0, `${preset}: on the way a part of it, and then all of it`, `${((part.share / full.share) * 100).toFixed(0)} %, ${most}`);
		}
		await drawn("read", [solid("HIMO", own)], { isKept: false });
		await drawn("scramble", [solid("HIMO", { ...own, "animation.in": "scramble", "animation.inDuration": 2 })], { seconds: 0.5 });
		await ask("still", { name: "scramble later", seconds: 3 });
		const [mixed, after] = [await apart("scramble", "read"), await apart("scramble later", "read")];
		t.check(mixed.share > 0.005 && after.most === 0, "scramble: other letters on the way, and then its own", `${(mixed.share * 100).toFixed(2)} % of the points differ, ${after.most}`);
	});

	await part("what stays flat", async () => {
		const caption = { caption: { approximate: false, words: [{ text: "said", start: 0, end: 1 }, { text: "aloud", start: 1, end: 2 }] } };
		const flat = await drawn("caption", [words("title", "said aloud", { color: "#ff0000" }, caption)], { isKept: false });
		const same = await drawn("caption-3d", [solid("said aloud", { rotationY: 40 }, caption)], { isKept: false });
		t.check(flat.print === same.print, "a caption stays flat");
		const off = await drawn("off", [solid("HI", { rotationY: 40, "text3d.enabled": false })], { isKept: false });
		const plain = await drawn("plain-text", [words("title", "HI", { color: "#ff0000" })], { isKept: false });
		t.check(off.print === plain.print, "switched off, it is the flat text it was, whatever else is set");
		const emoji = await drawn("emoji", [solid("a \u{1F600}", { rotationY: 30, "text3d.depth": 40 })]);
		t.check(emoji.width === 640 && (await where("emoji", [255, 200, 50], 60)).share > 0.003, "an emoji has its picture on the front");
	});

	await part("in a space", async () => {
		const deep = { modelShading: "flat", "text3d.depth": 0 };
		await drawn("space-flat", [words("title", "Room", { color: "#ff0000", x: 40, y: 20 })], { isFlat: false, isKept: false });
		await drawn("space-solid", [solid("Room", { ...deep, x: 40, y: 20 })], { isFlat: false, isKept: false });
		const [flat, thick] = [await where("space-flat", RED), await where("space-solid", RED)];
		t.check(flat.box.every((side, i) => near(side, thick.box[i], 1.5)), "in a 3D scene too it stands where the flat text would", `${flat.box} and ${thick.box}`);
		const wall = (z) => graphic("rectangle", "wall", { fill: "#00ff00", scaleX: 0.5, scaleY: 1, z });
		const shown = {};
		for (const [name, z] of [["wall-behind", -150], ["wall-before", 150]]) {
			await drawn(name, [wall(z), solid("ROOM", { "text3d.depth": 40 })], { isFlat: false });
			shown[name] = (await where(name, RED)).share;
		}
		t.check(shown["wall-before"] < shown["wall-behind"] * 0.6, "a shape before it hides it, one behind it does not", JSON.stringify(shown));
		await drawn("space-turned", [solid("ROOM", { turnY: 40, "text3d.depth": 40 })], { isFlat: false, isKept: false });
		t.check((await sides("space-turned")).share > 0.005, "it is turned there as a flat clip is, and has its sides");
		const set = [ground({ groundShow: "color", groundColor: "#9098a8" }, {}), light("sun", { lightIntensity: 3, lightShadow: true, x: -300, y: -500, z: 400 }), light("even", { lightKind: "ambient", lightIntensity: 0.4 }), camera({ cameraElevation: 15, cameraOrbit: -20, cameraDistance: 4.5 })];
		const lit = { modelShading: "file", color: "#ffd24a", "text3d.sideColor": "#a8452a", "text3d.depth": 45, fontSize: 26, "text3d.metal": 40, "text3d.shine": 70 };
		await drawn("set-empty", set, { isFlat: false, isKept: false });
		await drawn("set", [solid("TITLE", lit), ...set], { isFlat: false });
		await drawn("set-no-shadow", [solid("TITLE", { ...lit, "transform.castShadow": false }), ...set], { isFlat: false, isKept: false });
		t.check((await ask("darker", { a: "set", b: "set-no-shadow", by: 10 })) > 0.003, "it throws a shadow there");
	});

	await part("again", async () => {
		const clip = solid("Again", { modelShading: "file", "text3d.metal": 60, "animation.in": "letters", "animation.inDuration": 2 }, { animations: { rotationY: keys([0, -60], [2, 20]), "part.letter_2.scale": keys([0, 1], [3, 1.6]) } });
		const text = scene([clip], { isFlat: true });
		const first = [];
		await ask("open", { text, files: [] });
		for (const seconds of [0.4, 1.1, 2.7]) first.push(await ask("still", { name: `again ${seconds}`, seconds }));
		await ask("open", { text, files: [] });
		const again = [];
		for (const seconds of [2.7, 1.1, 0.4]) again.unshift(await ask("still", { name: "late", seconds }));
		t.check(first.every(({ print }, i) => print === again[i].print), "asked for the other way round, each moment is the same to the last bit");
		const live = await ask("live", { name: "live", text, files: [], seconds: 1.1 });
		const { most } = await apart("live", "again 1.1");
		t.check(!live.notes.length && most <= 1, "the preview shows the same picture", `at most ${most} apart`);
		const began = Date.now();
		for (let i = 0; i < 30; i++) await ask("still", { name: "speed", seconds: 2 + i / 30 });
		console.log(`       a frame of it takes ${((Date.now() - began) / 30).toFixed(0)} ms here, its size in the picture ${high(await where("speed", RED, 200))}`);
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
