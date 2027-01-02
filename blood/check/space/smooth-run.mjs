// Plays a film in which something new comes all the time, and looks at what had to be made while a picture was drawn:
// nothing, when it was got ready before (web/sources/ahead.js). How long pictures take is printed and not judged: the
// computers of these checks have no graphics card.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> node smooth-run.mjs

import { open, serve, tally } from "../sources/lib.mjs";
import { files, FIRST, ONE, overlays, STEP, text, TWO } from "./smooth-film.mjs";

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

/** What getting the 3D scene that begins at `moment` ready took: how often each step, its time in the page and until the next one. */
const tellSteps = ({ steps }, moment) => {
	const own = steps.filter(({ seconds }) => seconds > moment - 2.1 && seconds < moment + 1);
	const kinds = new Map();
	for (const [i, { what, at, ms: spent }] of own.entries()) {
		const all = kinds.get(what) ?? [0, 0, 0];
		kinds.set(what, [all[0] + 1, all[1] + spent, all[2] + (own[i + 1] ? own[i + 1].at - at - spent : 0)]);
	}
	console.log(`       the 3D scene at ${moment} s: ${own.length} steps from ${own[0]?.seconds.toFixed(2)} to ${own.at(-1)?.seconds.toFixed(2)} s: ${[...kinds].map(([what, [count, spent, waited]]) => `${count} x ${what} (${ms(spent)} in the page, ${ms(waited)} until the next)`).join(", ")}`);
	return (what) => kinds.get(what)?.[0] ?? 0;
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
	for (const moment of [ONE, TWO]) tellSteps(after, moment);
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

	tellSteps(spaces, ONE);
	const steps = tellSteps(second, TWO);
	t.check(steps("light") === 1 && steps("light programs") === 1, "its flat clips are got ready in the same go as the rest, before their files may be opened", `${steps("light")} times the light`);
	const turns = steps("programs");
	t.check(turns > 0 && turns <= 7, "programs are asked for once for each thing, and not for a pass that leaves it out", `${turns} turns`);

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
