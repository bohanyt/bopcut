// Pictures from the internet (web-picture.js, `media.add` with "url"):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/webpicture.test.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Links } from "../links.js";
import { Outside } from "../outside.js";
import { endingOf } from "../web-picture.js";
import { smallPng } from "./pictures.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const PNG = smallPng(16, 16);

test("a picture is told by its first bytes, and a page is none", () => {
	const of = (text) => endingOf(Buffer.from(text, "latin1"));
	assert.equal(endingOf(PNG), ".png");
	assert.equal(of("\xff\xd8\xff\xe0"), ".jpg");
	assert.equal(of("GIF89a"), ".gif");
	assert.equal(of("RIFF\0\0\0\0WEBPVP8 "), ".webp");
	assert.equal(of("\0\0\0\x20ftypavif"), ".avif");
	assert.equal(of('<?xml version="1.0"?>\n<!-- made by hand -->\n<svg xmlns="http://www.w3.org/2000/svg"/>'), ".svg");
	for (const none of ["", "<!doctype html><svg></svg>", "<html><img src=x></html>", "\0\0\0\x20ftypisom", "RIFF\0\0\0\0WAVE"]) assert.equal(of(none), null, none);
});

test("a picture from an address comes into the bin, and nothing else does", TIME, async (t) => {
	const root = await tempRoot(t);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, probe: async () => ({ kind: "image", width: 16, height: 16 }) });
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files, links: new Links({ root, anywhere: true }) });
	const closed = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	const site = http.createServer(({ url }, response) => {
		if (url === "/away") return response.writeHead(302, { location: "/My%20logo.png?size=9" }).end();
		if (url === "/huge.png") return response.end(Buffer.alloc(33 << 20));
		if (url === "/page.png") return response.end("<!doctype html><title>A page</title>");
		if (url === "/gone.png") return response.writeHead(404).end();
		response.end(PNG);
	});
	await new Promise((done) => site.listen(0, "127.0.0.1", done));
	t.after(async () => {
		site.close();
		await agents.close();
		await closed.close();
		await rooms.close();
	});
	const at = `http://127.0.0.1:${site.address().port}`;
	const add = (path, by = agents) => by.tool("do", { project: "film", ops: [{ do: "media.add", url: `${at}${path}` }] }).then((got) => got.text ?? got.why);
	await agents.tool("do", { ops: [{ do: "new", name: "Film" }] });
	const bin = () => outside.kept("film", "media")?.files ?? [];

	assert.match(await add("/away"), /ok media=my-logo name="?My logo\.png"? kind=image/);
	assert.equal(bin()[0].link, `${at}/My%20logo.png?size=9`);
	assert.ok(bin()[0].copied);
	// The same one, by both of its addresses.
	assert.match(await add("/away"), /already="in the project"/);
	assert.match(await add("/My%20logo.png?size=9"), /already="in the project"/);
	// An address without a name in it. What the site calls it does not count.
	assert.match(await add("/thumb?q=1"), /name=picture\.png/);
	assert.match(await add("/page.png"), /There is a web page at this address/);
	assert.match(await add("/huge.png"), /more than 32 MB/);
	assert.match(await add("/gone.png"), /answered 404/);
	assert.match(await add("/away", closed), /is no public address/);
	assert.equal(bin().length, 2);
	assert.equal((await files.copies("film")).length, 2, "nothing is left behind of what was refused");
});
