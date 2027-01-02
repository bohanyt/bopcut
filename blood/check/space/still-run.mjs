// What is on the card already is not made again, and what is made early looks as it does in an export: a still 3D scene
// with texts that come and go, masks whose fonts come late, a model with an effect, many large pictures. With earlier
// trees in SCRATCH/before and SCRATCH/first (folders with blood/web in them) it plays and writes the same with those.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node still-run.mjs

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { open, scratch, serve, tally } from "../sources/lib.mjs";
import { dice, hall } from "./made-up.mjs";
import { camera, ground, image, light, mask, model, scene, words } from "./scenes.mjs";
import { compound, files as others, FIRST, kind, ONE, STEP, text as film, TWO, write } from "./smooth-film.mjs";

// Sixty things in one file, each a mesh of its own.
write("many.glb", hall(Array.from({ length: 60 }, (_, i) => [`Box${i}`, [0.6, 0.3 + (i % 5) * 0.2, 0.6], [(i % 10) - 4.5, 0.3, Math.floor(i / 10) - 3]]), []));
write("toy.glb", dice());
const files = [...others, ...["many.glb", "toy.glb"].map((id) => ({ id, model: true, silent: true }))];
const has = (tree) => fs.existsSync(path.join(scratch, tree, "blood/web"));
const SECONDS = 7;
const whole = { seconds: SECONDS };
const stood = scene(
	[
		model("many", "many.glb", { scaleX: 1.2, scaleY: 1.2 }, whole),
		[1, 2, 3, 4, 5.5].map((start, i) => words(`line${i}`, `Line number ${i + 1}`, { y: 120, z: 60, fontSize: 7 }, { start, seconds: 0.5 })),
		[image("picture", "p3.png", { x: -180, y: -90, scaleX: 0.3, scaleY: 0.3 }, { start: 4.6, seconds: 0.6 }), { ...image("video", "v0.mp4", { x: -180, y: -90, scaleX: 0.3, scaleY: 0.3 }, { start: 5.2, seconds: 0.8 }), type: "video", sourceDuration: 360000 }],
		light("sun", { x: 200, y: -500, z: 400, lightShadow: true }, whole),
		ground({ y: 110, groundShow: "color", groundColor: "#777777" }, whole),
		camera({ cameraElevation: 25 }, whole),
	],
	whole,
);

const t = tally();
const from = execFileSync("fc-match", ["-f", "%{file}", "Liberation Mono:bold"], { encoding: "utf8" });
fs.copyFileSync(from, path.join(scratch, "media", "letters.ttf"));
// A font comes as late as its address says.
const before = async (request) => {
	const late = Number(new URL(request.url, "http://localhost").searchParams.get("late") ?? 0);
	if (late) await new Promise((done) => setTimeout(done, late));
	return false;
};
const { server } = await serve({ before });
const { chrome, tab, said } = await open("../space/still.html", { gpu: true });
const ask = (what, x) => tab.evaluate(([name, given]) => window.check[name](given), [what, x]);
const ms = (x) => `${Math.round(x)} ms`;
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
try {
	await part("a still 3D scene with texts", async () => {
		const trees = ["before", "now", "first", "before", "now"].filter((tree) => tree === "now" || has(tree));
		for (const tree of trees) {
			await ask("open", { tree, text: stood, files });
			const { pictures, gaps, over, count, notes } = await ask("play", { from: 0, to: SECONDS - 0.5 });
			const until = (second) => pictures.findLast(({ seconds }) => seconds < second)?.steps ?? 0;
			const after = until(Infinity) - until(1.5);
			const late = pictures.filter(({ firsts }) => firsts.length);
			console.log(`       ${tree}: ${pictures.length} pictures of the film, ${count} of the screen; the longest waits ${gaps.map(([gap, seconds]) => `${ms(gap)} at ${seconds.toFixed(2)}`).join(", ")}; ${ms(over)} in waits above 50 ms; steps of getting 3D ready: ${until(1.5)} up to the end of the first text, ${after} after it${late.length ? `; made in a picture: ${late.slice(0, 6).map(({ seconds, firsts }) => `${seconds.toFixed(2)} s ${firsts.join(", ")}`).join("; ")}` : ""}`);
			if (tree === "now") t.check(after === 0 && until(1.5) < 20 && late.length === 0 && notes.length === 0, "texts that come into a still 3D scene, a picture and a video: what was made for it is not made again, and nothing in the middle of a picture", `${until(1.5)} steps for the first text, ${after} for all others, ${late.length} pictures that had to make something`);
		}
	});

	await part("masks whose fonts come late", async () => {
		for (const tree of ["now", "first"].filter((one) => one === "now" || has(one))) {
			const font = (nth) => `Late ${tree} ${nth}`;
			const masked = (id, nth, y, more) => image(id, "p1.png", { y, scaleX: 0.9, scaleY: 0.45 }, { masks: [mask("text", { content: "MiMiMi", fontFamily: font(nth), fontSize: 40 })], ...more });
			const text = scene([masked("shows", 1, -80, { seconds: 4 }), image("other", "p3.png", { x: 250, scaleX: 0.15, scaleY: 0.15 }, { start: 0.5, seconds: 0.5 }), masked("comes", 2, 80, { start: 2, seconds: 2 })], { isFlat: true });
			const fonts = [1, 2].map((nth) => ({ id: font(nth), family: font(nth), url: `/scratch/media/letters.ttf?late=${nth === 1 ? 2200 : 900}&of=${tree}${nth}` }));
			const { share, most, notes } = await ask("letters", { tree, text, files, fonts, from: 0, to: 3 });
			const told = `${(share * 100).toFixed(2)} % of the points differ, by ${most} at most ${JSON.stringify(notes)}`;
			if (tree === "now") t.check(share < 0.001, "the letters of a mask have their font in the preview as in a still, also when it comes late", told);
			else console.log(`       ${tree}: ${told}`);
		}
	});

	await part("a model with an effect", async () => {
		const inner = [model("toy", "toy.glb", { scaleX: 0.5, scaleY: 0.5 }, { seconds: 2, effects: kind("old-film", { intensity: 60, wear: 30 }) }), light("sun", { x: 200, y: -500, z: 400 }, { seconds: 2 }), camera({}, { seconds: 2 })];
		const text = scene([compound("space", "s2", 3)], { isFlat: true, seconds: 5, scenes: [["s2", inner, false]] });
		for (const tree of ["now", "first"].filter((one) => one === "now" || has(one))) {
			await ask("open", { tree, text, files });
			const { pictures, notes } = await ask("play", { from: 1, to: 3.3, speed: 0.25 });
			const made = pictures.at(-1).pipelines;
			if (tree === "now") t.check(made === 0 && notes.length === 0, "a model with an effect comes: no pipeline is made while the page waits", `${made} made at once ${JSON.stringify(notes)}`);
			else console.log(`       ${tree}: ${made} made at once`);
		}
	});

	await part("many large pictures", async () => {
		const out = await ask("many", { count: 44, side: 2048 });
		t.check(out.full === 0 && out.late === 0 && out.most <= 512 * 1024 * 1024 + 2048 * 2048 * 4, "44 pictures of 16 MB, one after the other: there is always room for the next one, and the one that shows stays", JSON.stringify(out));
	});

	if (has("before"))
		await part("the same film written by both", async () => {
			const parts = [["overlays", FIRST, FIRST + 10 * STEP, 10], ["space", ONE, ONE + 0.4, 10], ["another", TWO, TWO + 0.4, 10]];
			for (const tree of ["before", "now"]) {
				await ask("open", { tree, text: film, files });
				for (const [name, start, end, fps] of parts) await ask("write", { name: `${name}-${tree}`, from: start, to: end, fps });
				if (tree === "before") await ask("write", { name: "overlays-again", from: FIRST, to: FIRST + 10 * STEP, fps: 10 });
			}
			const again = await ask("beside", ["overlays-before", "overlays-again"]);
			console.log(`       written twice by the tree before: ${JSON.stringify(again)}`);
			for (const [name] of parts) {
				const out = await ask("beside", [`${name}-before`, `${name}-now`]);
				t.check(out.differ === 0 && out.frames[0] === out.frames[1] && out.frames[0] > 3, `an export of ${name}: each decoded picture is the same to the point as the one of the tree before`, JSON.stringify(out));
			}
		});
	await ask("close");
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	if (t.failed) console.log([...new Set(said)].slice(-20).join("\n"));
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
