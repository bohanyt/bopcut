// Free pictures from Wikimedia Commons (pictures.js, `media.find`, `media.add` with "ref"), with a site made up here:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/pictures.test.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { isWikimedia, licenceOf, Pictures, titleOf } from "../pictures.js";
import { smallPng } from "./pictures.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };

test("only the sites of Wikimedia are asked", () => {
	for (const host of ["commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org", "id.wikipedia.org", "zh-min-nan.wikipedia.org"]) assert.equal(isWikimedia(host), true, host);
	for (const host of ["wikimedia.org", "evil.test", "commons.wikimedia.org.evil.test", "a.b.wikipedia.org", "wikipedia.org", "xwikipedia.org", "127.0.0.1"]) assert.equal(isWikimedia(host), false, host);
});

test("the names of licences, and which are good for a video", () => {
	const names = { "Public domain": "pdm", "PD-old": "pdm", CC0: "cc0", "CC BY 4.0": "by", "CC BY-SA 3.0 de": "by-sa", "CC-BY-2.5": "by", "CC BY-NC 4.0": null, "CC BY-NC-SA 2.0": null, "CC BY-ND 2.0": null, GFDL: null, "": null };
	for (const [name, is] of Object.entries(names)) assert.equal(licenceOf(name), is, name);
	assert.equal(licenceOf(undefined), null);
});

test("what names a file on Commons, and what can't", () => {
	assert.equal(titleOf("File:Red Panda.JPG"), "File:Red Panda.JPG");
	assert.equal(titleOf("Red_Panda.JPG"), "File:Red Panda.JPG");
	for (const ref of ["", "File:", "https://evil.test/x.jpg", "../x.jpg", "a|File:b.jpg", 7, null]) assert.throws(() => titleOf(ref), /no picture on Commons/, String(ref));
});

/** What the made-up site knows. `at` is where it is. */
const FILES = {
	"File:Panda.jpg": { by: '<a href="//x.test/u">Ana &amp;&#32;Bo</a>', licence: "CC BY 4.0", more: { LicenseUrl: { value: "https://licences.test/by/4.0/" } } },
	"File:Old map.png": { licence: "Public domain" },
	"File:Drawing.svg": { licence: "CC0", mime: "image/svg+xml" },
	"File:Blocked.jpg": { licence: "CC BY-NC 4.0" },
	"File:Unsaid.jpg": {},
	"File:Away.jpg": { licence: "CC0", url: "/away" },
	"File:Page.jpg": { licence: "CC0", url: "/page" },
};
const about = (title, at) => {
	const { by, licence, more, mime = "image/png", url = `/whole/${encodeURIComponent(title)}` } = FILES[title];
	const imageinfo = [{ width: 800, height: 600, mime, url: `${at}${url}`, thumburl: `${at}/small/${encodeURIComponent(title)}?from=here`, descriptionurl: `https://commons.test/${encodeURIComponent(title)}`, extmetadata: { ...(licence && { LicenseShortName: { value: licence } }), ...(by && { Artist: { value: by } }), ...more } }];
	return { title, imageinfo };
};

async function start(t) {
	const root = await tempRoot(t);
	const asked = [];
	let busy = 0;
	const site = http.createServer((request, response) => {
		const url = new URL(request.url, "http://x");
		const say = (query) => response.end(JSON.stringify({ query }));
		const [at, get] = [`http://${request.headers.host}`, (name) => url.searchParams.get(name)];
		asked.push(url);
		if (url.pathname === "/away") return response.writeHead(302, { location: at.replace("127.0.0.1", "localhost") }).end();
		if (url.pathname === "/page") return response.end("<html>");
		if (url.pathname.startsWith("/whole/")) return response.end(smallPng(80, 60));
		if (url.pathname.startsWith("/small/")) return response.end(smallPng(32, 24));
		if (busy > 0) {
			busy -= 1;
			return busy % 2 ? response.writeHead(429).end() : response.end(JSON.stringify({ error: { code: "ratelimited" } }));
		}
		if (get("titles")) return say({ pages: get("titles").split("|").map((title) => (FILES[title] ? about(title, at) : { title, missing: true })) });
		if (get("gsrsearch").startsWith("none")) return response.end("{}");
		if (get("gsrnamespace") === "0") return say({ pages: [{ title: "Bears", index: 2, pageimage: "Old_map.png" }, { title: "Red panda", index: 1, pageimage: "Panda.jpg" }, { title: "Bare", index: 3 }, { title: "Film", index: 4, pageimage: "Not_free.jpg" }] });
		// Not in the order in which they were found.
		say({ pages: Object.keys(FILES).map((title, i) => ({ ...about(title, at), index: i + 1 })).reverse() });
	});
	await new Promise((done) => site.listen(0, "127.0.0.1", done));
	t.after(() => site.close());
	const at = `http://127.0.0.1:${site.address().port}`;
	const pictures = new Pictures({ links: { anywhere: true }, sites: { commons: at, wikipedia: (language) => `${at}/${language}` } });
	const outside = new Outside({ root });
	const files = new Files({ root, outside, probe: async () => ({ kind: "image", width: 32, height: 24 }) });
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files, pictures, patience: 30000 });
	agents.links.anywhere = true;
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = (...ops) => agents.tool("do", { ops }).then((got) => got.text ?? got.why);
	await ask({ do: "new", name: "Film", shape: "wide" });
	return { pictures, asked, ask, makeBusy: (times) => (busy = times), bin: () => outside.kept("film", "media")?.files ?? [] };
}

test("a search lists what a video may use, the best first, and says what needs a credit", TIME, async (t) => {
	const { ask, asked, pictures } = await start(t);
	assert.match(await ask({ do: "media.find", query: "panda" }), /found=4\n"Panda" 800x600, CC BY 4\.0: needs a credit \{"ref":"File:Panda\.jpg"\}\n"Old map" 800x600, public domain \{"ref":"File:Old map\.png"\}/);
	assert.equal(asked[0].searchParams.get("gsrsearch"), "panda filetype:bitmap");
	assert.equal((await pictures.find("panda", { limit: 1 })).results.length, 1);
	assert.match(await ask({ do: "media.find", query: "panda", limit: 90 }), /"limit" is how many/);
	assert.match(await ask({ do: "media.find", query: "none" }), /Nothing by this name/);
});

test("the lead pictures of articles, in their order, only free ones", TIME, async (t) => {
	const { ask, asked } = await start(t);
	assert.match(await ask({ do: "media.find", query: "panda", from: "wikipedia", lang: "id" }), /found=2\n"Panda" .*\n"Old map" /);
	assert.equal(asked[0].pathname, "/id/w/api.php");
	assert.equal(asked.length, 2, "all files are asked for at once");
	assert.match(await ask({ do: "media.find", query: "panda", from: "wikipedia", lang: "id.evil" }), /"lang" is the language/);
	assert.match(await ask({ do: "media.find", query: "panda", from: "maps" }), /"from" is "commons" or "wikipedia"/);
});

test("a busy site is asked once more, and then told", TIME, async (t) => {
	const { pictures, makeBusy } = await start(t);
	makeBusy(1);
	assert.equal((await pictures.find("panda")).results.length, 4);
	makeBusy(2);
	await assert.rejects(pictures.find("panda"), /is busy\. Try again/);
});

test("one comes in as a picture of the web does, with whom to name, and only once", TIME, async (t) => {
	const { ask, asked, bin } = await start(t);
	assert.match(await ask({ do: "media.add", ref: "File:Panda.jpg", width: 400 }), /ok media=panda .*credit="Panda" by Ana & Bo, https:\/\/commons\.test\/File%3APanda\.jpg, CC BY 4\.0 https:\/\/licences\.test\/by\/4\.0\//);
	assert.equal(asked.at(-1).pathname, "/small/File%3APanda.jpg");
	const [file] = bin();
	assert.deepEqual([file.name, file.origin, file.credit.by, file.copied, file.link.includes("?")], ["Panda.png", "commons File:Panda.jpg", "Ana & Bo", true, false]);
	assert.match(await ask({ do: "media.add", ref: "Panda.jpg", width: 400 }), /media=panda already="in the project"/);
	assert.match(await ask({ do: "media.add", ref: "File:Old map.png" }), /ok media=old-map(?!.*credit)/);
	assert.equal(asked.at(-1).pathname, "/whole/File%3AOld%20map.png");
	assert.equal(bin().length, 2);
	assert.doesNotMatch(await ask({ do: "export.credits" }), /Ana/, "one that is not in the film");
	await ask({ do: "place", media: "panda", duration: 3 });
	assert.match(await ask({ do: "export.credits" }), /"Panda" by Ana & Bo/);
});

test("what can't be brought in, and why", TIME, async (t) => {
	const { ask, bin } = await start(t);
	const why = { "File:Gone.jpg": /no picture on Commons/, "File:Blocked.jpg": /licence of this picture \(CC BY-NC 4\.0\)/, "File:Unsaid.jpg": /licence of this picture \(none\)/, "File:Away.jpg": /leads to "localhost", where nothing is fetched/, "File:Page.jpg": /a web page at this address/, "https://evil.test/x.jpg": /no picture on Commons/ };
	for (const [ref, says] of Object.entries(why)) assert.match(await ask({ do: "media.add", ref }), says, ref);
	assert.match(await ask({ do: "media.add", ref: "File:Panda.jpg", width: 5000 }), /"width" is how wide/);
	assert.equal(bin().length, 0);
});
