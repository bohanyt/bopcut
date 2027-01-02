// The fonts of texts in Chrome: a font of the editor, a person's own, one that is not here and one that doesn't
// come, each first in the preview while its file is slow, then as a still picture and out of an export.
//
//   SCRATCH=<a folder outside the repository, with core.wasm> [PLAYWRIGHT=…] [PACKAGES=…] node run.mjs
//
// The pictures go to SCRATCH/sources/fonts/.

import { onlyWeight } from "../../server/font-file.js";
import { fontOfSizes } from "../../server/tests/fake-google-fonts.mjs";
import { keep, open, serve, tally } from "../sources/lib.mjs";
import { project, text } from "../sources/projects.mjs";

/** Milliseconds a font file takes to come, and the files that never do. */
let slow = 0;
let broken = "";
/** The font files the page asked for. */
let asked = [];
const { server } = await serve({
	before: async (request, response) => {
		const [, file] = /\/web\/fonts\/([\w-]+)\.woff2$/.exec(request.url) ?? [];
		if (!file) return false;
		asked.push(file);
		await new Promise((done) => setTimeout(done, slow));
		if (!broken || !file.startsWith(broken)) return false;
		response.writeHead(404).end();
		return true;
	},
});
const { chrome, tab, said } = await open("../fonts/fonts.html", { gpu: true });
const t = tally();
const ask = (what, ...x) => tab.evaluate(([w, y]) => window.check[w](...y), [what, x]);
const rest = (ms) => new Promise((done) => setTimeout(done, ms));

const line = (content, params = {}, y = 0) => {
	const made = text(`t${y}`, 0, 2, content);
	return { ...made, params: { ...made.params, "transform.positionY": y, fontSize: 16, color: "#ffffff", fontWeight: "normal", ...params } };
};
const film = (...lines) => project({ words: null, main: [], audio: [], seconds: 2, overlay: lines.map((one, i) => ({ id: `row${i}`, name: `Text ${i}`, type: "text", hidden: false, elements: [one] })) });

/** The page anew, without any font it had, with this project in it. */
async function fresh(...lines) {
	await tab.reload();
	await tab.waitForFunction(() => window.check?.ready);
	asked = [];
	await ask("open", film(...lines));
}
/** What a person sees now: of the preview, or of the exact picture under it. */
const seen = async (canvas = "film") => (canvas === "film" ? (await ask("pictures")).at(-1) : (await tab.locator(`#${canvas}`).screenshot()).toString("base64"));
const alike = async (one, other) => (await ask("compare", one, other)).alike;
/** All that the preview showed since the film was opened or changed. */
async function watch(ms = 2500) {
	await rest(ms);
	return ask("pictures");
}
const part = async (what, work) => {
	try {
		await work();
	} catch (e) {
		t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 700)}`);
	}
};
/** Whether each of these pictures is empty or the last one: nothing was shown in another font before. */
async function noOther(pictures) {
	const last = pictures.at(-1);
	const counts = { empty: 0, right: 0, other: 0 };
	for (const one of pictures) {
		const { alike: near, lit } = await ask("compare", one, last);
		counts[near > 45 ? "right" : lit === 0 ? "empty" : "other"]++;
	}
	return counts;
}
const plain = {};

try {
	await part("without a font to fetch", async () => {
		await fresh(line("Plain Words", { fontFamily: "Arial" }));
		await ask("at", 1);
		await rest(600);
		plain.words = await seen();
		t.check(asked.length === 0 && (await ask("compare", plain.words, plain.words)).lit > 500, "a project without a font of ours fetches none", asked.join());
	});

	await part("a font of the editor", async () => {
		slow = 1000;
		await fresh(line("Plain Words", { fontFamily: "Anton" }));
		await ask("at", 1);
		const pictures = await watch();
		const counts = await noOther(pictures);
		const last = pictures.at(-1);
		keep("fonts", "anton-preview.png", last);
		t.check(counts.other === 0 && counts.empty > 0 && counts.right > 0 && (await alike(last, plain.words)) < 25, "a text waits for its font, and is never shown in another", JSON.stringify(counts));
		t.check(asked.join() === "anton-400-latin", "only the file with its letters is fetched", asked.join());
		t.check((await ask("notes")).length === 0, "nothing is said of a font that is here");
		for (const [how, name, least] of [[["still", 1], "still picture", 45], [["export", 0.5, 1.5], "export", 28]]) {
			await fresh(line("Plain Words", { fontFamily: "Anton" }));
			await ask(...how);
			const exact = await seen("exact");
			keep("fonts", `anton-${how[0]}.png`, exact);
			const near = await alike(exact, last);
			t.check(near > least, `a ${name} asked for before the font is here has the letters of the preview`, `${near.toFixed(1)} dB`);
		}
	});

	await part("letters of another script", async () => {
		slow = 300;
		await fresh(line("Привет Ẁ", { fontFamily: "Montserrat" }));
		await ask("still", 1);
		keep("fonts", "scripts.png", await seen("exact"));
		t.check(asked.sort().join() === "montserrat-700-cyrillic,montserrat-700-latin,montserrat-700-latin-ext", "letters of other scripts come from their own files", asked.join());
	});

	await part("another font for a text that is seen", async () => {
		slow = 1000;
		await fresh(line("Plain Words"));
		const out = await ask("swap", "Plain Words", "Arial", "Bebas Neue");
		t.check(out.kept && out.other === null && out.then, "it keeps the picture it had until the new font is here", JSON.stringify(out));
	});

	await part("a person's own font", async () => {
		slow = 1000;
		// A file of ours under a name of its own, as a file of a project would come.
		const own = { id: "pen", family: "Brush Pen", weight: 400, italic: false, url: "/web/fonts/luckiest-guy-400-latin.woff2" };
		await fresh(line("Plain Words", { fontFamily: "brush pen" }));
		await ask("own", [own]);
		await ask("at", 1);
		const pictures = await watch();
		const counts = await noOther(pictures);
		keep("fonts", "own-preview.png", pictures.at(-1));
		t.check(counts.other === 0 && counts.right > 0 && (await alike(pictures.at(-1), plain.words)) < 25 && (await ask("notes")).length === 0 && (await ask("here"))[0] === "Brush Pen", "a text in a person's own font", JSON.stringify(counts));
		await fresh(line("Plain Words", { fontFamily: "Brush Pen" }));
		await ask("own", [own]);
		await ask("export", 0.5, 1.5);
		const exact = await seen("exact");
		keep("fonts", "own-export.png", exact);
		t.check((await alike(exact, pictures.at(-1))) > 28, "an export has it too", `${(await alike(exact, pictures.at(-1))).toFixed(1)} dB`);
		await ask("at", 1);
		await rest(800);
		await ask("own", []);
		await rest(800);
		t.check((await alike(await seen(), plain.words)) > 45 && (await ask("notes")).length === 1, "when its file goes the text is drawn in Arial", JSON.stringify(await ask("notes")));
	});

	await part("a font that arrives while a film is written", async () => {
		slow = 0;
		await fresh(line("Plain Words", { fontFamily: "Brush Pen" }));
		await ask("keep", ["Brush Pen"]);
		await ask("own", [{ id: "pen", family: "Brush Pen", weight: 400, italic: false, url: "/web/fonts/luckiest-guy-400-latin.woff2" }]);
		// The browser of the checks also says something of the sound.
		const notes = (await ask("export", 0.5, 1.5)).filter(({ name }) => name);
		const near = await alike(await seen("exact"), plain.words);
		t.check(near > 28 && notes.length === 1, "it waits until the film is done, which names it as missing", `${near.toFixed(1)} dB, ${JSON.stringify(notes)}`);
		await ask("release");
		await ask("at", 1);
		await rest(800);
		t.check((await alike(await seen(), plain.words)) < 25 && (await ask("notes")).length === 0, "then the text is drawn in it", JSON.stringify(await ask("notes")));
	});

	await part("a variable font with an axis for the size", async () => {
		const given = fontOfSizes("Block");
		const wide = (bytes) => ask("wide", bytes.toString("base64"), "Plain Words");
		const [itself, kept] = [await wide(given), await wide(onlyWeight(given))];
		t.check(Math.abs(itself - 880) < 2 && Math.abs(kept - 660) < 2, "a browser sets it by itself, and not in a file that was fetched: lines break where they did", `${itself} and ${kept}`);
	});

	await part("a font that is not here", async () => {
		slow = 0;
		await fresh(line("Plain Words", { fontFamily: "Surely Not Installed" }));
		await ask("at", 1);
		await rest(600);
		keep("fonts", "missing-preview.png", await seen());
		const notes = await ask("notes");
		t.check((await alike(await seen(), plain.words)) > 45 && notes.length === 1 && notes[0].problem === 'The font "Surely Not Installed" is not here: its texts are drawn in Arial.', "a font nobody has is drawn in Arial, and that is said", JSON.stringify(notes));
		const told = await ask("export", 0.5, 1.5);
		keep("fonts", "missing-export.png", await seen("exact"));
		t.check((await alike(await seen("exact"), plain.words)) > 28 && told.some(({ name }) => name === "Surely Not Installed"), "the same in an export, which says it too", JSON.stringify(told));
	});

	await part("a file that doesn't come", async () => {
		broken = "poppins";
		await fresh(line("Plain Words", { fontFamily: "Poppins" }));
		await ask("still", 1);
		const notes = await ask("still", 1);
		broken = "";
		t.check((await alike(await seen("exact"), plain.words)) > 45 && notes[0]?.name === "Poppins", "a font whose file doesn't come holds nothing up", JSON.stringify(notes));
	});

	await part("a mask with letters", async () => {
		slow = 800;
		const masked = (fontFamily) => ({ ...line("██████", { fontFamily: "Arial", fontSize: 30 }), masks: [{ id: "m", type: "text", mode: "add", params: { content: "MASK", fontFamily, fontSize: 40, feather: 0, scale: 1, centerX: 0, centerY: 0, rotation: 0 } }] });
		await fresh(masked("Anton"));
		await ask("at", 1);
		const pictures = await watch();
		const counts = await noOther(pictures);
		keep("fonts", "mask.png", pictures.at(-1));
		await fresh(masked("Surely Not Installed"));
		await ask("still", 1);
		const near = await alike(await seen("exact"), pictures.at(-1));
		t.check(counts.other === 0 && counts.right > 0 && near < 25, "the letters of a mask wait for their font", `${JSON.stringify(counts)}, ${near.toFixed(1)} dB from another font`);
	});

	await part("all of them", async () => {
		slow = 0;
		const families = ["Anton", "Archivo Narrow", "Barlow Condensed", "Bebas Neue", "Chivo Mono", "Hanken Grotesk", "Luckiest Guy", "Montserrat", "Newsreader", "Poppins"];
		await fresh(...families.map((fontFamily, i) => ({ ...line(fontFamily, { fontFamily, fontSize: 7 }, -155 + i * 34), id: `f${i}` })));
		const notes = await ask("still", 1);
		keep("fonts", "families.png", await seen("exact"));
		t.check(notes.length === 0 && asked.length === 10, "each family is drawn from its own file", asked.join(" "));
	});
} finally {
	await chrome.close();
	server.close();
}
if (t.failed) console.log(said.slice(-20).join("\n"));
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
