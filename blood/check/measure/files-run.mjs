// Measures whole files in Chrome as a page does: the made-up films, written with ffmpeg, through the worker.
//
//   SCRATCH=<a folder outside the repository> PACKAGES=<node_modules> PLAYWRIGHT=<…> node files-run.mjs

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { readPng } from "../../server/blocks/read-png.js";
import { open, scratch, serve, tally } from "../sources/lib.mjs";
import { behind, followed, FPS, frameOf, H, passed, scenes, shaken, W } from "./films.mjs";
import { behindErrors, behindText, cutErrors, cutText, followErrors, followText, n, shakeErrors, shakeText } from "./judge.mjs";
import { LIMITS } from "./limits.mjs";

const folder = path.join(scratch, "films");
fs.mkdirSync(folder, { recursive: true });
const run = (args, pictures = null) =>
	new Promise((done, fail) => {
		const maker = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["pipe", "inherit", "inherit"] });
		maker.on("exit", (code) => (code ? fail(Error(`ffmpeg ${args.join(" ")}`)) : done()));
		if (!pictures) return maker.stdin.end();
		(async () => {
			for (const one of pictures) if (!maker.stdin.write(one)) await new Promise((next) => maker.stdin.once("drain", next));
			maker.stdin.end();
		})().catch(fail);
	});
function* picturesOf(film, times) {
	for (let i = 0; i < film.count; i++) yield frameOf(film, i, times).data;
}
/** Writes a film as a camera would: key frames every two seconds, others that lean on later ones. */
const write = (film, name, { times = 1, more = [], fps = FPS } = {}) => run(["-f", "rawvideo", "-pix_fmt", "gray", "-s", `${W * times}x${H * times}`, "-r", String(fps), "-i", "-", ...more, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "60", "-bf", "2", path.join(folder, name)], picturesOf(film, times));

const named = (list, part) => Object.entries(list).find(([name]) => name.includes(part))[1];
const going = named(followed, "grows and turns");
const [hidden, out, hand, swing] = [named(followed, "behind a post"), named(followed, "out of the picture"), named(shaken, "somebody goes by"), named(shaken, "swings fast")];
const began = performance.now();
await Promise.all([
	write(going, "going.mp4"),
	write(going, "large.mp4", { times: 2, more: ["-output_ts_offset", "5"] }),
	write(hidden, "hidden.mp4"),
	write(out, "out.mp4"),
	write(hand, "hand.mp4"),
	write(swing, "swing.mp4"),
	write(scenes, "scenes.mp4"),
	...Object.values(passed).map((film, i) => write(film, `passed-${i}.mp4`)),
]);
// Held upright: the picture lies on its side in the file, and the file says "turn me".
await run(["-i", path.join(folder, "going.mp4"), "-vf", "transpose=2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", path.join(folder, "lying.mp4")]);
await run(["-display_rotation", "-90", "-i", path.join(folder, "lying.mp4"), "-c", "copy", path.join(folder, "turned.mp4")]);
await run(["-i", path.join(folder, "going.mp4"), "-c:v", "libvpx-vp9", "-b:v", "2M", "-deadline", "realtime", "-cpu-used", "8", path.join(folder, "going.webm")]);
console.log(`       the films are made: ${Math.round(performance.now() - began)} ms`);

const t = tally();
const { server } = await serve();
const { chrome, tab, said } = await open("../measure/files.html");
const ask = (what, x) => tab.evaluate(([w, y]) => window.check[w](y), [what, x]);
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
const speed = ({ ms, still }, count) => `${n(ms / count, 1)} ms a picture, the page stood still for ${Math.round(still)} ms at most`;
/** The wish that picks what a film says, and the pictures its answer is of. */
const wishOf = (film, first = 0) => {
	const { i, box } = film.pick;
	const { x, y } = film.way(i);
	return { at: first + (i + 0.5) / FPS, x: x / W + 0.5, y: y / H + 0.5, ...(box ? { width: box[0] / W, height: box[1] / H } : {}) };
};

try {
	for (const [film, name, first, what] of [
		[going, "going.mp4", 0, "a sign that goes, grows and turns"],
		[going, "going.webm", 0, "the same as WebM"],
		[going, "large.mp4", 5, "the same twice as large, in a file that begins at 5 seconds"],
		[going, "turned.mp4", 0, "the same in a file that is turned"],
		[hidden, "hidden.mp4", 0, "behind a post for a second"],
		[out, "out.mp4", 0, "out of the picture and in again elsewhere"],
	])
		await part(what, async () => {
			const made = await ask("measure", { kind: "follow", name, wishes: wishOf(film, first), path: true });
			if (made.error) throw Error(made.error);
			const { points, lost } = made.answer;
			const errors = followErrors(film, points.map((one) => ({ ...one, i: Math.round((one.time - first) * FPS) })));
			t.check(points.length === film.count && LIMITS.follow(errors), `followed, ${what}`, `${followText(errors)}; lost ${JSON.stringify(lost.map((one) => one.map((s) => Number(n(s)))))}; ${speed(made, film.count)}`);
			if (name !== "hidden.mp4") return;
			const rows = made.path;
			t.check(rows.length === points.length && rows.every((row, i) => (points[i].seen ? row.length === 5 : row.length === 1)) && lost.length === 1 && made.isRising && made.last === 1 && made.shares > 2, "the way as the package `place` takes it, one time without it, and how far it is on the way there", `${JSON.stringify(rows[10])} ${JSON.stringify(rows[points.findIndex((one) => !one.seen)])}, told ${made.shares} times`);
		});

	await part("a part", async () => {
		const made = await ask("measure", { kind: "follow", name: "going.mp4", wishes: { ...wishOf(going), from: 0.5, to: 2 } });
		const times = made.answer.points.map((one) => one.time);
		t.check(Math.abs(times[0] - 0.5) < 0.02 && Math.abs(times.at(-1) - 2) < 0.02 && times.length === 46 && made.answer.lost.length === 0, "a part of a file is followed in that part only", `${times.length} pictures from ${n(times[0])} to ${n(times.at(-1))}`);
	});

	for (const [film, name, what] of [
		[hand, "hand.mp4", "held by hand, somebody goes by"],
		[swing, "swing.mp4", "it swings, turns and comes nearer"],
	])
		await part(what, async () => {
			const made = await ask("measure", { kind: "shake", name });
			if (made.error) throw Error(made.error);
			const errors = shakeErrors(film, made.answer.steps);
			t.check(made.answer.steps.length === film.count && LIMITS.shakeFile(errors), `the shake, ${what}`, `${shakeText(errors)}; ${speed(made, film.count)}`);
		});

	await part("scene changes", async () => {
		const made = await ask("measure", { kind: "cuts", name: "scenes.mp4" });
		if (made.error) throw Error(made.error);
		const errors = cutErrors(scenes, made.answer.cuts);
		t.check(errors.missing.length + errors.wrong.length === 0, "the scene changes of a film with everything", `${cutText(errors)}; ${speed(made, scenes.count)}`);
	});

	for (const [i, [what, film]] of Object.entries(passed).entries())
		await part(what, async () => {
			const made = await ask("measure", { kind: "behind", name: `passed-${i}.mp4`, wishes: { from: 1.5, to: 2.5 } });
			if (made.error) throw Error(made.error);
			const picture = readPng(Buffer.from(made.answer.picture, "base64"));
			const errors = behindErrors(picture.rgba, behind());
			t.check(picture.width === W && picture.height === H && made.answer.isSteady === film.isSteady && (!film.isSteady || LIMITS.behind(errors)) && made.isRising && made.last === 1, `what is behind, ${what}`, `${behindText(errors)}; ${Math.round(made.ms)} ms, the page stood still for ${Math.round(made.still)} ms at most`);
		});

	await part("stopped and refused", async () => {
		const stopped = await ask("stopped", { kind: "cuts", name: "scenes.mp4" });
		t.check(stopped.failure === "AbortError" && stopped.ms < 200 && stopped.after === 0 && stopped.early === "AbortError", "stopped, it is over at once", JSON.stringify(stopped));
		const wrong = [
			await ask("measure", { kind: "follow", name: "scenes.mp4", wishes: { at: 70.5 / FPS, x: 0.5, y: 0.5 } }),
			await ask("measure", { kind: "follow", name: "going.mp4", wishes: { at: 9, x: 0.5, y: 0.5 } }),
			await ask("measure", { kind: "cuts", name: "none.mp4" }),
		].map((one) => one.error);
		const pick = { at: 1, x: 0.5, y: 0.5, width: 0.1, height: 0.1 };
		const odd = [];
		for (const kind of ["cuts", "shake", "follow"]) for (const part of [{ from: NaN }, { to: NaN }, { from: "1" }, { from: 1, to: Infinity }]) odd.push((await ask("measure", { kind, name: "going.mp4", wishes: { ...(kind === "follow" ? pick : {}), ...part } })).error ?? `${kind} ${Object.keys(part)} is taken`);
		odd.push((await ask("measure", { kind: "follow", name: "going.mp4", wishes: { ...pick, width: NaN } })).error ?? "a width is taken");
		t.check(odd.slice(0, -1).every((one) => /has to be a number/.test(one)) && /Say where/.test(odd.at(-1)), "a part or a box that is no number is refused in words, by all three", JSON.stringify([...new Set(odd)]));
		t.check(/hold on/.test(wrong[0]) && /not in the part/.test(wrong[1]) && /could not be read.*404/.test(wrong[2]), "a plain place, a moment outside of the file and a missing file are said in words", JSON.stringify(wrong));
	});
	const bad = said.filter((line) => /Uncaught|Unhandled/i.test(line));
	t.check(bad.length === 0, "nothing failed unseen", bad.slice(0, 4).join(" | "));
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
