// Fonts that are fetched from Google Fonts (fonts.js): which files, what is asked, what is refused; when a project of the
// editor before this one comes over, and when a person asks for one. A small server stands in for the site.
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/fonts.test.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { run } from "../../app/takeover.js";
import { clip, simple, TEXT, track } from "../../check/lib/project.mjs";
import { Agents } from "../agents.js";
import { familiesIn, OwnFonts, shelfOf } from "../fonts.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { fakeGoogle, fontNamed } from "./fake-google-fonts.mjs";
import { makeHost, makeRooms, newProject, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const NORMAL = { weight: 400, italic: false };
const BOLD = { weight: 700, italic: false };
const LEANING = { weight: 400, italic: true };

async function start(t, families) {
	const root = await tempRoot();
	const google = await fakeGoogle(families);
	t.after(() => google.close());
	return { root, google, fonts: new OwnFonts({ root, sites: google.sites, anywhere: true }), kept: `${root}/.library/fonts` };
}
const about = (list) => list.map(({ id, family, weight, italic }) => [id, family, weight, italic]);
const single = (family, stem) => ({
	files: { [`${stem}-Regular.ttf`]: fontNamed(family), [`${stem}-Bold.ttf`]: fontNamed(family, { weight: 700 }), [`${stem}-BoldItalic.ttf`]: fontNamed(family, { weight: 700, italic: true }), [`${stem}-Light.ttf`]: fontNamed(family, { weight: 300 }) },
	licence: ["UFL.txt", "UBUNTU FONT LICENCE"],
});

test("the fonts of a project are found with the weights that its texts use", () => {
	const found = familiesIn({ tracks: [{ params: { fontFamily: "Open Sans", fontWeight: "bold" } }, { inside: { fontFamily: " open sans ", fontStyle: "italic" } }, { fontFamily: "Open Sans", fontWeight: "bold" }, { fontFamily: "", fontWeight: "900" }, { fontFamily: "Lato", fontWeight: "900" }] });
	assert.deepEqual([...found], [["open sans", { family: "Open Sans", faces: [BOLD, LEANING] }], ["lato", { family: "Lato", faces: [{ weight: 900, italic: false }] }]]);
});

test("a family is fetched once, with its licence beside it, and only its name is told", async (t) => {
	const { root, google, fonts, kept } = await start(t, { "Market Pen": single("Market Pen", "MarketPen") });
	assert.deepEqual([fonts.fonts(), fonts.has("Market Pen")], [[], false]);
	await Promise.all([fonts.get("Market Pen", [BOLD]), fonts.get("Market Pen", [BOLD])]);
	assert.deepEqual(about(fonts.fonts()), [["font~market-pen~market-pen-400.ttf", "Market Pen", 400, false], ["font~market-pen~market-pen-700.ttf", "Market Pen", 700, false]]);
	assert.deepEqual(google.asked, ["/download/list?family=Market Pen", "/s/Market Pen/MarketPen-Regular.ttf", "/s/Market Pen/MarketPen-Bold.ttf"]);
	for (const head of google.heads) assert.deepEqual(Object.keys(head).sort(), ["connection", "host", "user-agent"]);
	assert.equal(await readFile(`${kept}/market-pen/UFL.txt`, "utf8"), "UBUNTU FONT LICENCE");
	assert.deepEqual((await readdir(`${kept}/market-pen`)).sort(), ["UFL.txt", "about.json", "market-pen-400.ttf", "market-pen-700.ttf"]);
	// Another program asks the folder and not the site. In small letters it is the same one.
	const again = new OwnFonts({ root, sites: google.sites, anywhere: true });
	await again.get("market pen", [NORMAL, BOLD]);
	assert.equal(google.asked.length, 3);
	// A weight more: only that comes. The nearest one stands for one that the family has not.
	assert.equal(again.has("Market Pen", [{ weight: 700, italic: true }]), false);
	await again.get("Market Pen", [{ weight: 700, italic: true }, { weight: 800, italic: false }]);
	assert.deepEqual(google.asked.slice(3), ["/download/list?family=Market Pen", "/s/Market Pen/MarketPen-BoldItalic.ttf"]);
	assert.ok(again.has("market pen", [{ weight: 800, italic: false }, { weight: 700, italic: true }]));
	// What a pack has goes first, and a file that somebody took away is fetched again.
	const pack = { id: "pack~a~x", family: "MARKET PEN", weight: 400, italic: false };
	assert.deepEqual(shelfOf({ packs: { fonts: () => [pack] }, fonts: again }), [pack]);
	await rm(`${kept}/market-pen/market-pen-700.ttf`);
	assert.equal(again.has("Market Pen", [BOLD]), false);
	await again.get("Market Pen", [BOLD]);
	assert.ok(existsSync(`${kept}/market-pen/market-pen-700.ttf`));
});

test("a variable font is one file for every weight, and is called as the texts call it", async (t) => {
	const range = [100, 900];
	const { google, fonts } = await start(t, {
		"Wide Sans": { files: { "static/WideSans_18pt-Bold.ttf": fontNamed("Wide Sans 18pt", { weight: 700 }), "WideSans-VariableFont_opsz,wght.ttf": fontNamed("Wide Sans 9pt", { range }), "WideSans-Italic-VariableFont_opsz,wght.ttf": fontNamed("Wide Sans 9pt", { range, italic: true }) } },
		Color: { files: { "Color-Regular-VariableFont_EDPT,EHLT.ttf": fontNamed("Color") } },
		"Two Sizes": { files: { "static/TwoSizes_Condensed-Bold.ttf": fontNamed("Two Sizes Condensed", { weight: 700 }), "static/TwoSizes-SemiBold.ttf": fontNamed("Two Sizes", { weight: 600 }) } },
	});
	await fonts.get("Wide Sans", [BOLD, { weight: 300, italic: false }]);
	assert.deepEqual(about(fonts.fonts()), [["font~wide-sans~wide-sans-variable.ttf", "Wide Sans", range, false]]);
	await fonts.get("Wide Sans", [LEANING]);
	assert.deepEqual(about(fonts.fonts()).map(([, family, weight, italic]) => [family, weight, italic]), [["Wide Sans", range, false], ["Wide Sans", range, true]]);
	await fonts.get("Color", [BOLD]);
	await fonts.get("Two Sizes", [BOLD]);
	assert.deepEqual(about(fonts.fonts()).filter(([, family]) => family !== "Wide Sans"), [["font~color~color-variable.ttf", "Color", 400, false], ["font~two-sizes~two-sizes-600.ttf", "Two Sizes", 600, false]]);
	assert.equal(google.asked.filter((one) => one.includes("static/")).length, 1);
});

test("a name that is none is not asked for, and becomes no folder", async (t) => {
	const { root, google, fonts } = await start(t, {});
	for (const name of ["../Open Sans", "..", "", " ", "Open  Sans", "Open/Sans", "Open\\Sans", "C:Sans", "Öpen", "Sans\u0000", "a&key=1", "nul", "x".repeat(61), null, 5]) await assert.rejects(fonts.get(name, [NORMAL]), { kind: "none", message: /^Google Fonts has no "/ }, JSON.stringify(name));
	assert.deepEqual(google.asked, []);
	await assert.rejects(fonts.get("Nobody Has This", []), { kind: "none", message: 'Google Fonts has no "Nobody Has This".' });
	assert.equal(google.asked.length, 1);
	assert.equal(existsSync(`${root}/.library`), false);
	// Somebody changed what is kept by hand: a path in it leads nowhere.
	await mkdir(`${root}/.library/fonts/open-sans`, { recursive: true });
	await writeFile(`${root}/.library/fonts/secret.ttf`, fontNamed("Secret"));
	for (const about of [{ family: "Open Sans", asked: ["400"], faces: [{ file: "../secret.ttf", weight: 400 }] }, { family: "../x", asked: [], faces: [] }, { family: "Other", asked: [], faces: [] }, [], "x"]) {
		await writeFile(`${root}/.library/fonts/open-sans/about.json`, JSON.stringify(about));
		assert.deepEqual([fonts.fonts(), fonts.has("Open Sans", [NORMAL])], [[], false], JSON.stringify(about));
	}
});

test("what is broken, too large, without a licence or from elsewhere is not kept", async (t) => {
	const font = fontNamed("Pen");
	const { root, google, fonts } = await start(t, {
		Broken: { files: { "Broken-Regular.ttf": font, "Broken-Bold.ttf": font.subarray(0, 60) } },
		Page: { files: { "Page-Regular.ttf": Buffer.from("<!doctype html><p>Sign in") } },
		Bare: { files: { "Bare-Regular.ttf": font }, licence: ["README.md", "none"] },
		Empty: { files: {} },
		Away: { files: { "Away-Regular.ttf": "http://127.0.0.2:9/a.ttf" } },
		Inside: { files: { "Inside-Regular.ttf": "file:///etc/passwd" } },
		Large: { files: { "Large-Regular.ttf": font } },
	});
	const refused = { Broken: /can't be read as a font/, Page: /can't be read as a font/, Bare: /has no "Bare"/, Empty: /has no "Empty"/, Away: /where nothing is fetched from/, Inside: /begins with https/, Large: /sent more than 64 MB/ };
	google.answers = (request, response) => {
		if (!request.url.startsWith("/s/Large")) return false;
		const part = Buffer.alloc(8 << 20);
		const more = () => response.destroyed || response.write(part, more);
		return more(), true;
	};
	for (const [family, why] of Object.entries(refused)) await assert.rejects(fonts.get(family, [BOLD]), { name: "Refusal", message: why, status: 422 }, family);
	assert.equal(existsSync(`${root}/.library`), false);
	// The default addresses are https, and no answer leads to another one.
	assert.ok(Object.values(new OwnFonts({ root }).sites).every((at) => at.startsWith("https://")));
});

test("without a network one try is enough, and a page that wants a login counts as none", async (t) => {
	const { google, fonts } = await start(t, { Pen: single("Pen", "Pen") });
	google.answers = (_, response) => (response.end("<!doctype html>"), true);
	await assert.rejects(fonts.get("Pen", []), { kind: "offline" });
	google.answers = (_, response) => (response.writeHead(503).end(), true);
	await assert.rejects(fonts.get("Pen", []), { kind: "offline" });
	google.asked.length = 0;
	const wanted = ["Pen", "Ink"].map((family) => ({ family, faces: [] }));
	assert.deepEqual(await fonts.getAll(wanted), ["Pen", "Ink"].map((family) => ({ family, ok: false, why: "Google Fonts can't be reached now. Try again later." })));
	assert.equal(google.asked.length, 1);
	google.close();
	await assert.rejects(fonts.get("Pen", []), { kind: "offline" });
});

test("a name in small letters is found too", async (t) => {
	const { google, fonts } = await start(t, { "Market Pen": single("Market Pen", "MarketPen") });
	await fonts.get("market pen", []);
	assert.ok(fonts.has("Market Pen"));
	await assert.rejects(fonts.get("lost pen", []), { kind: "none", message: 'Google Fonts has no "lost pen".' });
	assert.deepEqual(google.asked.filter((one) => one.startsWith("/download")), ["market pen", "Market Pen", "lost pen", "Lost Pen"].map((family) => `/download/list?family=${family}`));
});

const text = (id, fontFamily, more = {}) => clip(id, id, TEXT, 0, 1000, { trimStart: 0, trimEnd: 0, params: { content: id, fontFamily, ...more } });
/** A project whose texts are these, each on its own track. */
const film = (id, ...texts) => {
	const made = simple([], texts.map((one) => track(`t-${one.id}`, "Text", "text", [one])));
	return { ...made, metadata: { id, name: id } };
};

test("a project that comes over has its fonts, and says which one nobody has", TIME, async (t) => {
	const { root: data, google } = await start(t, { "Market Pen": single("Market Pen", "MarketPen"), Roboto: single("Roboto", "Roboto") });
	const from = await tempRoot();
	for (const [id, ...texts] of [["one", text("a", "Market Pen", { fontWeight: "bold" }), text("b", "Lost Pen"), text("c", "Roboto"), text("d", "Georgia"), text("e", "Anton"), text("f", "../Up")], ["two", text("a", "market pen")]]) {
		await mkdir(`${from}/projects/${id}`, { recursive: true });
		await writeFile(`${from}/projects/${id}/project.json`, JSON.stringify(film(id, ...texts)));
	}
	const root = `${data}/projects`;
	const own = new OwnFonts({ root, sites: google.sites, anywhere: true });
	const take = async (given) => {
		const lines = [];
		const count = await run({ from, data, makeHost, google: own, say: (line) => lines.push(line), ...given });
		return [count, lines.join("\n")];
	};
	const [, looked] = await take({});
	assert.match(looked, /FONT NOT FOUND: "Market Pen", "Lost Pen", "Roboto", "\.\.\/Up"\./);
	assert.deepEqual(google.asked, [], "a look asks nobody");
	const [count, said] = await take({ write: true, all: true });
	assert.deepEqual([count.done, count.failed], [2, 0], said);
	assert.match(said, /FONT: "Market Pen" came from Google Fonts\n/i);
	assert.match(said, /FONT: "Roboto" came from Google Fonts\n/);
	assert.match(said, /FONT NOT HERE: "Lost Pen"\. Google Fonts has no "Lost Pen"\. Its texts are drawn in another one/);
	assert.match(said, /FONT NOT HERE: "\.\.\/Up"/);
	assert.deepEqual(google.asked.filter((one) => one.startsWith("/download")).sort(), ["Lost Pen", "Market Pen", "Roboto"].map((family) => `/download/list?family=${family}`), "each family once");
	assert.deepEqual(own.fonts().map(({ family, weight }) => [family, weight]), [["Market Pen", 400], ["Market Pen", 700], ["Roboto", 400]]);
	assert.deepEqual((await readdir(root)).filter((one) => !one.startsWith(".")).sort(), ["one", "two"]);
	// Another one later needs no network; without one a project comes over all the same.
	google.close();
	await mkdir(`${from}/projects/three`);
	await writeFile(`${from}/projects/three/project.json`, JSON.stringify(film("three", text("a", "Market Pen"))));
	const [third, clean] = await take({ write: true, ids: ["three"] });
	assert.deepEqual([third.done, third.clean], [1, 1], clean);
	await mkdir(`${from}/projects/four`);
	await writeFile(`${from}/projects/four/project.json`, JSON.stringify(film("four", text("a", "Ink"))));
	const [fourth, away] = await take({ write: true, ids: ["four"] });
	assert.equal(fourth.done, 1, away);
	assert.match(away, /FONT NOT HERE: "Ink"\. Google Fonts can't be reached now/);
});

test("a person asks for the font of a text: the page gets it, and the check before an export has nothing to say of it", TIME, async (t) => {
	const { root, google, fonts } = await start(t, { "Market Pen": single("Market Pen", "MarketPen") });
	await newProject(root, "film", JSON.stringify(film("film", text("a", "Market Pen"), text("b", "Lost Pen"))));
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, fonts });
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(async () => {
		await web.close();
		await agents.close();
		await rooms.close();
	});
	const ask = async (family) => (await fetch(`${web.at}/media/film`, { method: "POST", body: JSON.stringify({ do: "font", family }) })).json();
	const check = async () => (await agents.tool("do", { project: "film", ops: [{ do: "export.check" }] })).text;
	assert.match(await check(), /in "Market Pen", which does not come with the editor[^]*in "Lost Pen"/);
	assert.deepEqual(google.asked, [], "nothing is fetched by itself");
	const got = await ask("Market Pen");
	assert.deepEqual([got.ok, got.family], [true, "Market Pen"], got.why);
	const list = await (await fetch(`${web.at}/media/film`)).json();
	const [{ stamp, ...font }] = list.fonts;
	assert.deepEqual(font, { id: "font~market-pen~market-pen-400.ttf", family: "Market Pen", weight: 400, italic: false });
	assert.ok(stamp && !JSON.stringify(list).includes(root), "no path goes out");
	const bytes = Buffer.from(await (await fetch(`${web.at}/media/film/${encodeURIComponent(font.id)}`)).arrayBuffer());
	assert.deepEqual(bytes, fontNamed("Market Pen"));
	assert.equal((await fetch(`${web.at}/media/film/${encodeURIComponent("font~market-pen~about.json")}`)).status, 404);
	const now = await check();
	assert.doesNotMatch(now, /Market Pen/);
	assert.match(now, /in "Lost Pen"/);
	assert.deepEqual([(await ask("Lost Pen")).why, (await ask("Anything Else")).why], ['Google Fonts has no "Lost Pen".', "No text of this project has this font any more."]);
	assert.ok(!google.asked.some((one) => one.includes("Anything")), "only fonts of the project are asked for");
});
