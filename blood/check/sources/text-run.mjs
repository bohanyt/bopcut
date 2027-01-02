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
	t.check(await tab.evaluate(() => [300, 700].every((weight) => { const ink = new OffscreenCanvas(1, 1).getContext("2d"); const wide = (font) => ((ink.font = `${weight} 100px ${font}`), ink.measureText("Wait! Jij?").width); return wide("Inter, monospace") !== wide("monospace"); })), "the font of the next lines is here", "Inter");
	// Inter has round dots that are smaller than its outline is wide: there the browser leaves holes.
	const ringed = (color, more = {}) => tab.evaluate(([x, scales]) => window.check.holes(x, scales), [{ frame: { width: 1080, height: 1920 }, settings: { content: "Wait! Jij?", fontFamily: "Inter", fontWeight: "bold", fontSize: 6, color: "#ffffffff", "stroke.outer.color": color, "stroke.outer.width": 0.2, ...more }, words: [], typed: 1, letters: null, look: 1 }, [0.2, 0.27, 0.35, 0.5, 0.7, 1]]);
	const [solid, half] = [await ringed("#000000ff"), await ringed("#00000080")];
	t.check(solid.every(({ holes }) => holes === 0), "a wide outline has no holes at any size", `${solid.map(({ holes }) => holes).join(", ")} points`);
	// The outlines of two letters lie on each other where they meet: twice a half is three quarters.
	t.check(half.every(({ most }) => most >= 126 && most <= 193), "one that is half see-through gets no darker by that", `at most ${half.map(({ most }) => most).join(", ")} of 255`);
	const said = ["Wait", "what", "was", "that"].map((text) => ({ text, isKey: false, isSpoken: false, isCut: false, shown: 1 }));
	t.check(true, "cost", JSON.stringify(await tab.evaluate((x) => window.check.cost(x), { frame: { width: 1080, height: 1920 }, settings: { content: "Wait what was that", fontFamily: "Inter", fontWeight: "bold", fontSize: 7, "stroke.outer.color": "#000000ff", "stroke.outer.width": 0.2, "caption.activeEnabled": true }, words: said, typed: 1, letters: null, look: 1 })));
	// One letter as straight as a stick: its outline meets no other.
	const pale = await ringed("#000000cc", { content: "l", color: "#00000000", "stroke.outer.width": 0.4 });
	t.check(pale.every(({ most, lines }) => lines === 0 && Math.abs(most - 204) < 2), "one that is a little see-through has no finer lines inside", `${pale.map(({ lines }) => lines).join(", ")} points, at most ${pale.map(({ most }) => most).join(", ")} of 255`);
	// The letters are left out: only the line counts. The browser itself draws one of less than a point too strong, so the two smallest do not count.
	const thin = (await ringed("#000000ff", { color: "#00000000", "stroke.outer.widthPx": 3 })).slice(2).map(({ ink }) => ink);
	t.check(thin.every((ink) => Math.abs(ink / thin.at(-1) - 1) < 0.04), "a thin outline is no heavier in a small picture", `${thin.map((ink) => Math.round(ink)).join(", ")} points`);
	// As the editor before this one has them, measured from its pictures (check/same).
	const own = (content, settings = {}, more = {}) => tab.evaluate((x) => window.check.paint(x), { frame: { width: 1080, height: 1920 }, settings: { content, fontSize: 8, ...settings }, words: [], typed: 1, letters: null, scale: 1, look: 1, ...more });
	const middleOf = ({ box, height, size }) => (((box[1] + box[3]) / 2 - height / 2) * size[1]) / height;
	const widthOf = ({ box, width, size }) => ((box[2] - box[0]) * size[0]) / width;
	const [two, space, three] = [await own("ab cd", {}, { typed: 0.41 }), await own("ab cd", {}, { typed: 0.79 }), await own("ab cd", {}, { typed: 0.81 })].map(widthOf);
	t.check(two === space && three > two + 20, "a space is typed as a letter is", `${Math.round(two)}, ${Math.round(space)} and ${Math.round(three)} wide`);
	const marked = (scale) => own("HH HH", { "caption.highlightScale": scale, "caption.maxWidth": 2000 }, { words: [{ text: "HH", isKey: false, isSpoken: false, shown: 1, isCut: false }, { text: "HH", isKey: true, isSpoken: false, shown: 0, isCut: false }] });
	const [even, beside] = [await marked(1), await marked(2)].map(middleOf);
	t.check(Math.abs(even - beside) < 1.5, "a word beside a larger one stays on the middle of its line", `${even.toFixed(1)} and ${beside.toFixed(1)}`);
	const cast = (blur) => own("HH", { "shadow.opacity": 1, "shadow.blur": blur });
	const grown = (widthOf(await cast(30)) - widthOf(await cast(0))) / 2;
	t.check(grown > 40 && grown < 75, "a shadow is as soft as its number says, in pixels from its edge to a third of it", `seen ${grown.toFixed(0)} pixels out at 30`);
	const roomy = (room) => own("HHHHHH HHHHHH", { fontSize: 20, "caption.maxWidth": 2400, "caption.room": room }, { words: ["HHHHHH", "HHHHHH"].map((text) => ({ text, isKey: false, isSpoken: false, shown: 1, isCut: false })) });
	const [seen, kept] = [await roomy(1), await roomy(3)].map(widthOf);
	t.check(seen <= 1080 && seen > 700 && kept > 1500, "a caption that is too wide gets smaller, and keeps its size where its clip makes it smaller", `${Math.round(seen)} and ${Math.round(kept)} wide`);
	const [kerned, loose] = [await own("A A A A"), await own("A A A A", { fontKerning: "none" })].map(widthOf);
	t.check(kerned < loose - 10, "a letter is pulled towards the space beside it", `${Math.round(kerned)} and ${Math.round(loose)} wide`);
	const spokenHH = (letters) => own("HHHH", { "caption.activeScale": 1.5 }, { words: [{ text: "HHHH", isKey: false, isSpoken: true, shown: 1, isCut: false }], letters });
	const [whole, apiece] = [await spokenHH(null), await spokenHH({ kind: "letters", motion: "rise", share: 1, leaves: false, step: 0 })].map(widthOf);
	t.check(Math.abs(whole - apiece) < 2, "letters that come one by one stand as far apart as the word they are of has grown", `${Math.round(whole)} and ${Math.round(apiece)} wide`);
	const behind = (shape, share) => own("HHHH", { "background.enabled": true, "background.shape": shape }, { letters: { kind: "letters", motion: "rise", share, leaves: false, step: 0 } });
	const [wordSoon, wordDone, lineSoon] = [await behind("word", 0.4), await behind("word", 1), await behind("line", 0.4)].map(widthOf);
	t.check(Math.abs(wordSoon - wordDone) < 2 && lineSoon < wordDone - 50, "the box of a word is as wide as all of it from its first letter on, that of a line grows", `${Math.round(wordSoon)} of ${Math.round(wordDone)}, the line's ${Math.round(lineSoon)}`);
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
