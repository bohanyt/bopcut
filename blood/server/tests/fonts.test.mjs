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
import { fontOf, onlyWeight, tablesOf } from "../font-file.js";
import { familiesIn, OwnFonts, shelfOf } from "../fonts.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { projectsHandler } from "../projects-http.js";
import { makeProject } from "../store.js";
import { fakeGoogle, fontNamed, fontOfSizes } from "./fake-google-fonts.mjs";
import { savedBefore } from "./old-file.mjs";
import { makeHost, makeRooms, newProject, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const NORMAL = { weight: 400, italic: false };
const BOLD = { weight: 700, italic: false };
const LEANING = { weight: 400, italic: true };

async function start(t, families) {
	const root = await tempRoot();
	const google = await fakeGoogle(families);
	t.after(() => google.close());
	return { root, google, fonts: new OwnFonts({ root, sites: google.sites, anywhere: true, room: () => 2 ** 40 }), kept: `${root}/.library/fonts` };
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
	assert.deepEqual((await readdir(`${kept}/market-pen`)).sort(), ["UFL.txt", "about.json", "about.json.copy", "market-pen-400.ttf", "market-pen-700.ttf"]);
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
	assert.deepEqual(await fonts.getUnasked(wanted), ["Pen", "Ink"].map((family) => ({ family, ok: false, why: "Google Fonts can't be reached now. Try again later." })));
	assert.equal(google.asked.length, 1);
	google.close();
	await assert.rejects(fonts.get("Pen", []), { kind: "offline" });
});

test("a take-over that names more fonts than a person would gets some of them, and a full disk none", async (t) => {
	const names = Array.from({ length: 30 }, (_, i) => `Pen ${i}`);
	const { root, google, fonts } = await start(t, Object.fromEntries(names.map((name) => [name, { files: { "Pen-Regular.ttf": fontNamed(name) } }])));
	await fonts.get("Pen 29", []);
	const wanted = ["Pen 29", ...names].map((family) => ({ family, faces: [NORMAL] }));
	const got = await fonts.getUnasked(wanted);
	assert.deepEqual(got.filter(({ ok }) => ok).map(({ family }) => family), ["Pen 29", ...names.slice(0, 20), "Pen 29"], "what is here already counts for nothing");
	assert.equal(got.find(({ ok }) => !ok).why, "So many fonts are not fetched at once.");
	assert.equal(fonts.fonts().length, 21);
	// Not one is asked for that is not fetched either.
	assert.equal(google.asked.filter((one) => one.startsWith("/download")).length, 21);
	const full = new OwnFonts({ root, sites: google.sites, anywhere: true, room: () => 2 ** 31 - 1 });
	assert.deepEqual(await full.getUnasked([{ family: "Pen 25", faces: [] }]), [{ family: "Pen 25", ok: false, why: "The disk is nearly full." }]);
	// A person who presses gets it.
	await full.get("Pen 25", []);
	assert.ok(full.has("Pen 25"));
	const off = new OwnFonts({ root, sites: google.sites, anywhere: true, off: true });
	google.asked.length = 0;
	await assert.rejects(off.get("Pen 26", []), { kind: "offline" });
	assert.deepEqual(google.asked, []);
});

test("all fonts of a take-over together are 200 MB at most", async (t) => {
	const large = Buffer.concat([fontNamed("Large"), Buffer.alloc(50 << 20)]);
	const names = ["Large A", "Large B", "Large C", "Large D", "Large E"];
	const { google, fonts } = await start(t, Object.fromEntries(names.map((name) => [name, { files: { "Large-Regular.ttf": large } }])));
	const got = await fonts.getUnasked(names.map((family) => ({ family, faces: [] })));
	assert.deepEqual(got.map(({ ok }) => ok), [true, true, true, false, false]);
	assert.equal(google.asked.length, 6);
});

test("what came for a family that is not kept counts too, and one file that fails does not stop the others", async (t) => {
	const large = Buffer.concat([fontNamed("Large"), Buffer.alloc(50 << 20)]);
	const broken = { files: { "Any-Regular.ttf": Buffer.alloc(50 << 20) } };
	const names = ["A", "B", "C", "D"];
	const { google, fonts } = await start(t, { A: broken, B: broken, C: { files: { "C-Regular.ttf": large } }, D: { files: { "D-Regular.ttf": large } } });
	assert.deepEqual((await fonts.getUnasked(names.map((family) => ({ family, faces: [] })))).map(({ ok }) => ok), [false, false, true, false]);
	google.families.Pen = single("Pen", "Pen");
	google.families.Ink = single("Ink", "Ink");
	google.answers = (request, response) => request.url.startsWith("/s/Pen") && (response.writeHead(503).end(), true);
	assert.deepEqual((await fonts.getUnasked(["Pen", "Ink"].map((family) => ({ family, faces: [] })))).map(({ ok, why }) => [ok, why]), [[false, 'A file of "Pen" did not come. Try again later.'], [true, undefined]]);
});

test("a file that is not whole any more is fetched again", async (t) => {
	const { fonts, kept } = await start(t, { Ink: single("Ink", "Ink") });
	await fonts.get("Ink", []);
	const whole = await readFile(`${kept}/ink/ink-400.ttf`);
	for (const left of [whole.subarray(0, 100), Buffer.alloc(0)]) {
		await writeFile(`${kept}/ink/ink-400.ttf`, left);
		assert.equal(fonts.has("Ink", [NORMAL]), false);
		await fonts.get("Ink", []);
		assert.deepEqual(await readFile(`${kept}/ink/ink-400.ttf`), whole);
	}
});

test("a family comes with its bold, and with both leaning when a text leans", async (t) => {
	const { fonts } = await start(t, { Ink: { files: Object.fromEntries([[400, false, "Regular"], [700, false, "Bold"], [400, true, "Italic"], [700, true, "BoldItalic"]].map(([weight, italic, name]) => [`Ink-${name}.ttf`, fontNamed("Ink", { weight, italic })])) } });
	const faces = () => fonts.fonts().map(({ weight, italic }) => `${weight}${italic ? "i" : ""}`).join();
	await fonts.get("Ink", [NORMAL]);
	assert.equal(faces(), "400,700");
	await fonts.get("Ink", [LEANING]);
	assert.equal(faces(), "400,700,400i,700i");
});

test("only the weight of a variable font is left for the browser to set", async (t) => {
	const given = fontOfSizes("Block");
	const made = onlyWeight(given);
	const axes = (bytes) => [16, 36].map((at) => tablesOf(bytes)("fvar").toString("latin1", at, at + 4)).join();
	assert.deepEqual([axes(given), axes(made)], ["opsz,wght", "OPSZ,wght"]);
	assert.deepEqual(fontOf(made), { family: "Block", weight: [100, 900], italic: false });
	// The sums follow: that of the table, and that of the file, which the two changes in it moved by as much.
	const sum = (bytes) => Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readUInt32BE(i * 4)).reduce((a, b) => (a + b) >>> 0, 0);
	assert.equal(sum(made), sum(given));
	assert.equal(onlyWeight(fontNamed("Plain")).compare(fontNamed("Plain")), 0);
	const { root, fonts } = await start(t, { Block: { files: { "Block-VariableFont_opsz,wght.ttf": given } } });
	await fonts.get("Block", []);
	assert.deepEqual(await readFile(`${root}/.library/fonts/block/block-variable.ttf`), made);
});

test("a name in small letters is found too", async (t) => {
	const { google, fonts } = await start(t, { "Market Pen": single("Market Pen", "MarketPen") });
	await fonts.get("market pen", []);
	assert.ok(fonts.has("Market Pen"));
	await assert.rejects(fonts.get("lost pen", []), { kind: "none", message: 'Google Fonts has no "lost pen".' });
	assert.deepEqual(google.asked.filter((one) => one.startsWith("/download")), ["market pen", "Market Pen", "lost pen", "Lost Pen", "Lost PEN"].map((family) => `/download/list?family=${family}`));
	for (const family of ["Noto Sans JP", "Press Start 2P", "IBM Plex Sans", "JetBrains Mono", "VT323", "M PLUS Rounded 1c", "Edu VIC WA NT Beginner", "Dawning of a New Day"]) {
		google.families[family] = { files: { "Any-Regular.ttf": fontNamed(family) } };
		await fonts.get(family.toLowerCase(), []);
		assert.ok(fonts.has(family), family);
	}
});

const text = (id, fontFamily, more = {}) => clip(id, id, TEXT, 0, 1000, { trimStart: 0, trimEnd: 0, params: { content: id, fontFamily, ...more } });
/** A project whose texts are these, each on its own track. */
const film = (id, ...texts) => {
	const made = simple([], texts.map((one) => track(`t-${one.id}`, "Text", "text", [one])));
	return { ...made, metadata: { id, name: id } };
};

test("a project that comes over has its fonts, and says which one nobody has", TIME, async (t) => {
	const { root: data, google } = await start(t, { "Market Pen": single("Market Pen", "MarketPen"), Roboto: single("Roboto", "Roboto"), Poppins: single("Poppins", "Poppins") });
	const from = await tempRoot();
	for (const [id, ...texts] of [["one", text("a", "Market Pen", { fontWeight: "bold" }), text("b", "Lost Pen"), text("c", "Roboto"), text("d", "Georgia"), text("e", "Anton", { fontWeight: "bold" }), text("f", "../Up"), text("g", "Poppins", { fontWeight: "normal" }), text("h", "Montserrat", { fontWeight: "bold" })], ["two", text("a", "market pen")]]) {
		await mkdir(`${from}/projects/${id}`, { recursive: true });
		await writeFile(`${from}/projects/${id}/project.json`, JSON.stringify(film(id, ...texts)));
	}
	const root = `${data}/projects`;
	const own = new OwnFonts({ root, sites: google.sites, anywhere: true, room: () => 2 ** 40 });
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
	assert.match(said, /FONT: "Poppins" came from Google Fonts/, "only its bold comes with the editor");
	assert.match(said, /FONT NOT HERE: "Lost Pen"\. Google Fonts has no "Lost Pen"\. Its texts are drawn in another one/);
	assert.match(said, /FONT NOT HERE: "\.\.\/Up"/);
	assert.deepEqual(google.asked.filter((one) => one.startsWith("/download")).sort(), ["Lost Pen", "Market Pen", "Poppins", "Roboto"].map((family) => `/download/list?family=${family}`), "each family once");
	assert.deepEqual(own.fonts().map(({ family, weight }) => [family, weight]), [["Market Pen", 400], ["Market Pen", 700], ["Poppins", 400], ["Poppins", 700], ["Roboto", 400], ["Roboto", 700]]);
	assert.deepEqual((await readdir(root)).filter((one) => !one.startsWith(".")).sort(), ["one", "two"]);
	// The thin Poppins is for the project that had it, and for none that was bold here all the time.
	const bin = async (id) => JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8").catch(() => "{}"));
	assert.deepEqual([(await bin("one")).weights, (await bin("two")).weights], [true, undefined]);
	await mkdir(`${root}/bold`);
	await makeProject(`${root}/bold`, Buffer.from(JSON.stringify(film("bold", text("a", "Poppins")))));
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, fonts: own });
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(async () => {
		await web.close();
		await agents.close();
		await rooms.close();
	});
	const familiesOf = async (id) => new Set((await (await fetch(`${web.at}/media/${id}`)).json()).fonts.map(({ family }) => family));
	assert.deepEqual([(await familiesOf("one")).has("Poppins"), (await familiesOf("two")).has("Poppins"), (await familiesOf("bold")).has("Poppins")], [true, false, false]);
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

test("an old project that is opened from a file gets its fonts by itself, and the page hears which came", TIME, async (t) => {
	const { root, google, fonts } = await start(t, { "Market Pen": single("Market Pen", "MarketPen") });
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, fonts });
	const web = await serve(rooms, { also: [mediaHandler(agents), projectsHandler(agents)] });
	t.after(async () => {
		await web.close();
		await agents.close();
		await rooms.close();
	});
	const open = async (id, ...texts) => {
		const folder = `${await tempRoot()}/${id}`.replaceAll("\\", "/");
		await mkdir(folder);
		await writeFile(`${folder}/project.json`, JSON.stringify(film(id, ...texts)));
		return (await fetch(`${web.at}/projects/file`, { method: "PUT", body: await savedBefore(folder, id) })).json();
	};
	const came = async (id) => (await (await fetch(`${web.at}/media/${id}`, { method: "POST", body: '{"do":"fonts"}' })).json()).fonts;
	const made = await open("old", text("a", "Market Pen"), text("b", "Lost Pen"));
	assert.deepEqual([made.ok, made.id, made.fonts], [true, "old", true], made.why);
	assert.deepEqual(await came("old"), ["Market Pen"]);
	assert.deepEqual([await came("old"), fonts.has("Market Pen")], [[], true], "it is said once");
	google.asked.length = 0;
	assert.equal((await open("next", text("a", "Market Pen"))).fonts, undefined);
	assert.deepEqual([await came("next"), google.asked], [[], []]);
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
