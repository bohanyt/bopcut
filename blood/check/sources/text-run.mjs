// Paints every text case in Chrome and checks what a machine can check; the pictures are for a person.
//
//   SCRATCH=<a folder outside the repository> [PLAYWRIGHT=…] node text-run.mjs
//
// The pictures go to SCRATCH/sources/text/<case>.png.

import { keep, open, serve, tally } from "./lib.mjs";
import { CASES } from "./text-cases.mjs";

/**
 * A plain line against the browser's own drawing of it, in dB; half size against the whole made half as large.
 * Small letters get edges of their own from the browser, so the second is low, and the ink and its weight say more.
 */
const LEAST = { plain: 38, half: 18 };
/** The browser sets each letter on whole pixels, in both pictures: their weights can lie this far apart, in pixels of the small one. */
const MOVES = 1.1;

const { server } = await serve();
const { chrome, tab, said } = await open("text.html");
const t = tally();
try {
	console.log(`fonts: ${await tab.evaluate(() => window.check.fonts())}`);
	for (const c of CASES) {
		const out = await tab.evaluate((x) => window.check.paint(x), c);
		keep("text", `${c.name}.png`, out.png);
		const notes = [`${out.width}x${out.height}`, `${Math.round(out.size[0])}x${Math.round(out.size[1])} in the frame`];
		let isRight = true;
		const wrong = (text) => {
			isRight = false;
			notes.push(text);
		};
		if (out.box[2] < 0 && !(c.typed === 0)) wrong("nothing was painted");
		if (out.edge > 0) wrong(`${out.edge} pixels at the picture's edge: something is cut off`);
		// The picture has a little room around its letters.
		if (c.inside && (out.size[0] > c.frame.width + 40 || out.size[1] > c.frame.height + 40)) wrong("it is larger than the frame");
		if (out.painted !== 1) wrong(`painted ${out.painted} times for 61 frames that show the same`);
		if (!out.same) wrong("a second painter paints other bytes");
		if (c.plain) {
			notes.push(`${out.plain.toFixed(1)} dB against the browser's own line`, `width said ${out.said.toFixed(1)}, of the ink ${out.inked.toFixed(1)}`);
			if (out.plain < LEAST.plain) wrong(`under ${LEAST.plain} dB`);
			if (Math.abs(out.said - out.browser) > 0.01) wrong(`the browser says ${out.browser.toFixed(2)}`);
			if (out.inked > out.said * 1.08 + 6 || out.inked < out.said * 0.85 - 6) wrong("the width said is not that of the ink");
		}
		t.check(isRight, c.name, notes.join(", "));
	}
	for (const name of ["caption", "caption-arabic", "box-block", "lines-left"]) {
		const half = await tab.evaluate((x) => window.check.half(x), CASES.find((c) => c.name === name));
		const isSame = half.psnr >= LEAST.half && Math.abs(half.ink - 1) <= 0.06 && half.moved <= MOVES && half.apart <= 4;
		t.check(isSame, `${name} for half the size against the whole one made as small`, `${half.psnr.toFixed(1)} dB, ${(half.ink * 100).toFixed(1)} % of the ink, its weight ${half.moved.toFixed(2)} pixels away, sizes in the frame ${half.apart.toFixed(2)} apart`);
	}
	const paint = (name, more = {}) => {
		const one = CASES.find((c) => c.name === name);
		return tab.evaluate((x) => window.check.paint(x), { ...one, ...more, settings: { ...one.settings, ...more.settings } });
	};
	const [byHand, free] = [await paint("fit-by-hand"), await paint("fit-by-hand", { settings: { "fit.lines": 0 } })];
	t.check(byHand.size[1] === free.size[1], "lines broken by hand keep their size", `${Math.round(byHand.size[1])} and ${Math.round(free.size[1])} high`);
	const leaving = CASES.find((c) => c.name === "letters-leave").letters;
	const [early, late] = [await paint("letters-leave", { letters: { ...leaving, share: 0.97 } }), await paint("letters-leave", { letters: { ...leaving, share: 0.3 } })];
	const wide = early.box[2] - early.box[0];
	t.check(wide > early.width * 0.7 && late.box[0] > early.box[0] + wide * 0.3 && Math.abs(late.box[2] - early.box[2]) < wide * 0.05, "letters that leave go from the first on", `from ${early.box[0]} to ${early.box[2]}, late from ${late.box[0]} to ${late.box[2]}`);
	// Inter has round dots that are smaller than its outline is wide: there the browser leaves holes.
	const ringed = (color) => tab.evaluate(([x, scales]) => window.check.holes(x, scales), [{ frame: { width: 1080, height: 1920 }, settings: { content: "Wait! Jij?", fontFamily: "Inter", fontWeight: "bold", fontSize: 6, color: "#ffffffff", "stroke.outer.color": color, "stroke.outer.width": 0.2 }, words: [], typed: 1, letters: null, look: 1 }, [0.2, 0.27, 0.35, 0.5, 0.7, 1]]);
	const [solid, half] = [await ringed("#000000ff"), await ringed("#00000080")];
	t.check(solid.every(({ holes }) => holes === 0), "a wide outline has no holes at any size", `${solid.map(({ holes }) => holes).join(", ")} points`);
	// The outlines of two letters lie on each other where they meet: twice a half is three quarters.
	t.check(half.every(({ most }) => most >= 126 && most <= 193), "one that is half see-through gets no darker by that", `at most ${half.map(({ most }) => most).join(", ")} of 255`);
	const line = { frame: { width: 1920, height: 1080 }, settings: { content: "The price of fish doubles", fontSize: 3.5, fontWeight: "bold" }, words: [], typed: 1, letters: null, scale: 1, look: 1 };
	const runs = await tab.evaluate(([x, ways]) => window.check.runs(x, ways), [line, [-250, 0, 137.5, 1000, 4321, 98765.4]]);
	t.check(runs.every(({ width, empty }) => width >= 1920 && width < 2100 && empty < 160), "a line that runs fills the frame from side to side, however far it has run", runs.map(({ width, empty }) => `${Math.round(width)} wide, ${Math.round(empty)} empty`).join("; "));
	const changes = await tab.evaluate((x) => window.check.changes(x), CASES.find((c) => c.name === "caption"));
	t.check(changes.still === 0, "a text that stands still is painted once", `${changes.still} more`);
	t.check(changes.grown <= 3, "a text that grows to twice its size over 61 frames", `painted ${changes.grown} times`);
	t.check(Math.abs(changes.strength - 0.875 * 255) <= 2, "a word comes in fast at first: after half of its time seven eighths of it are there", `${changes.strength} of 255`);
	t.check(changes.coming >= 8 && changes.coming <= 9, "a word that comes in over 8 frames and stays 30", `painted ${changes.coming} times`);
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
