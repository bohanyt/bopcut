// Opens a whole project with a 3D model in it through the module of `reel`, in Chrome, and draws moments of it with
// the drawer: the settings with their keyframes, the clip's place, size and opacity, and the model between other layers.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node film-run.mjs
//
// The pictures go to SCRATCH/sources/film/<second>.png.

import fs from "node:fs";
import path from "node:path";
import { keep, open, scratch, serve, tally } from "../sources/lib.mjs";
import { crane } from "./made-up.mjs";

fs.mkdirSync(path.join(scratch, "media"), { recursive: true });
fs.writeFileSync(path.join(scratch, "media", "crane.glb"), crane());

const T = 120000;
const place = { "transform.positionX": 0, "transform.positionY": 0, "transform.scaleX": 1, "transform.scaleY": 1, "transform.rotate": 0, opacity: 1, blendMode: "normal" };
const keys = (...pairs) => ({ keys: pairs.map(([seconds, value], i) => ({ id: String(i), time: seconds * T, value, segmentToNext: "linear", tangentMode: "flat" })) });
const model = {
	type: "image", id: "crane", name: "crane", mediaId: "crane.glb", startTime: 0, duration: 4 * T, trimStart: 0, trimEnd: 0, hidden: false,
	params: { ...place, "transform.positionX": 90, modelAnimationName: "swing", modelAnimationLoop: "pingpong", cameraElevation: 18, modelShadow: "all", modelShadowOpacity: 0.4, ambientIntensity: 0.9 },
	animations: { cameraOrbit: keys([0, -20], [4, 50]), cameraDistance: keys([0, 5], [1.5, 3.4]), opacity: keys([3.5, 1], [3.9, 0]) },
};
const words = {
	type: "text", id: "words", name: "words", startTime: 0, duration: 4 * T, trimStart: 0, trimEnd: 0, hidden: false,
	params: { ...place, "transform.positionX": -170, content: "3D", fontFamily: "Liberation Sans", fontSize: 26, color: "#ffffff", textAlign: "center", fontWeight: "bold" },
};
const track = (id, type, elements) => ({ id, name: id, type, hidden: false, muted: false, elements });
const project = JSON.stringify({
	version: 31,
	currentSceneId: "s1",
	metadata: { id: "p1", name: "made up", duration: 4 * T, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
	settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#2f6f8f" } },
	scenes: [{ id: "s1", name: "Main scene", isMain: true, bookmarks: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", tracks: { overlay: [track("t3", "text", [words]), track("t2", "video", [model])], main: track("t1", "video", []), audio: [] } }],
});

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("../space/model.html", { gpu: true });
const stills = async (times, more) => {
	const pictures = [];
	for (const seconds of times) pictures.push({ seconds, ...(await tab.evaluate((x) => window.check.still(x), { name: "still", seconds, png: true, ...more })) });
	return { pictures, notes: pictures.flatMap((p) => p.notes) };
};
try {
	await tab.evaluate((x) => window.check.open(x), { text: project, files: [{ id: "crane.glb", model: true, silent: true }] });
	const times = [0, 0.8, 1.6, 2.4, 3.2, 3.95];
	const { pictures, notes } = await stills(times);
	for (const { seconds, png } of pictures) keep("film", `${seconds}.png`, png);
	t.check(notes.length === 0, "a film with a 3D model has nothing to say", JSON.stringify(notes));
	t.check(new Set(pictures.map((p) => p.print)).size === times.length, "each moment is another picture: the model moves, and so does its camera");
	const again = (await stills([...times].reverse())).pictures.reverse();
	t.check(again.every((p, i) => p.print === pictures[i].print), "asked for again the other way round, each is the same to the last bit", again.map((p, i) => p.print === pictures[i].print).join(" "));
	const large = await stills([1.6], { width: 1920, height: 1080 });
	keep("film", "1.6-large.png", large.pictures[0].png);
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log(said.slice(-20).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
