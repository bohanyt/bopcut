// The files of a project's bin over HTTP: the list a page gets, whole files and parts of them, a
// file that changed, and what is never served (media-http.js):
//   node --test blood/server/tests/media-http.test.mjs
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Files } from "../files.js";
import { serve } from "../http.js";
import { mediaHandler, partOf } from "../media-http.js";
import { Outside } from "../outside.js";
import { makeRooms, tempRoot } from "./setup.mjs";

/** The file of the checks: larger than what is read at once, and every place has its own bytes. */
const BYTES = Buffer.alloc(700001);
for (let i = 0; i + 4 <= BYTES.length; i += 4) BYTES.writeUInt32LE(i, i);

function ask(url, { method = "GET", headers = {} } = {}) {
	return new Promise((resolve, reject) => {
		const sent = request(url, { method, headers, agent: false }, (response) => {
			const parts = [];
			response.on("data", (part) => parts.push(part));
			response.on("error", reject);
			response.on("end", () => {
				const body = Buffer.concat(parts);
				const json = response.headers["content-type"]?.startsWith("application/json") && body.length ? JSON.parse(body) : null;
				resolve({ status: response.statusCode, headers: response.headers, body, json });
			});
		});
		sent.on("error", reject);
		sent.end();
	});
}

async function start(t) {
	const root = await tempRoot(t);
	const base = (await realpath(await mkdtemp(join(tmpdir(), "bytes-")))).replaceAll("\\", "/");
	t.after(() => rm(base, { recursive: true, force: true }));
	for (const name of ["footage", "closed"]) await mkdir(`${base}/${name}`);
	await writeFile(`${base}/footage/take 1.mp4`, BYTES);
	await writeFile(`${base}/footage/empty.wav`, "");
	await writeFile(`${base}/footage/logo.svg`, "<svg/>");
	await writeFile(`${base}/closed/secret.mp4`, "not for anybody");
	const outside = new Outside({ root });
	outside.setKept("p", "media", {
		files: [
			{ id: "take-1", name: "take 1.mp4", path: `${base}/footage/take 1.mp4`, kind: "video", duration: 62.5, width: 1920, height: 1080, fps: 30, audio: 2 },
			{ id: "empty", name: "empty.wav", path: `${base}/footage/empty.wav`, kind: "audio" },
			{ id: "logo", name: "logo.svg", path: `${base}/footage/logo.svg`, kind: "image" },
			{ id: "lost", name: "lost.mp4", path: `${base}/footage/lost.mp4`, kind: "video" },
			{ id: "secret", name: "secret.mp4", path: `${base}/closed/secret.mp4`, kind: "video" },
		],
	});
	const files = new Files({ root, outside, folders: [`${base}/footage`] });
	const rooms = makeRooms(root);
	const web = await serve(rooms, { also: [mediaHandler({ files })] });
	t.after(async () => {
		await web.close();
		await rooms.close();
	});
	return { base, outside, web, at: `${web.at}/media/p` };
}

test("which part of a file a Range header asks for", () => {
	assert.deepEqual(partOf("bytes=0-99", 1000), { first: 0, last: 99 });
	assert.deepEqual(partOf("bytes=900-", 1000), { first: 900, last: 999 });
	assert.deepEqual(partOf("bytes=900-5000", 1000), { first: 900, last: 999 });
	assert.deepEqual(partOf("bytes=-100", 1000), { first: 900, last: 999 });
	assert.deepEqual(partOf("bytes=-5000", 1000), { first: 0, last: 999 });
	for (const past of ["bytes=1000-", "bytes=1000-1001", "bytes=-0"]) assert.equal(partOf(past, 1000), "past", past);
	assert.equal(partOf("bytes=0-", 0), "past");
	assert.equal(partOf("bytes=-5", 0), "past");
	// No part, or one that makes no sense, or several: the whole file.
	for (const whole of [undefined, "", "bytes=-", "bytes=9-3", "bytes=0-1,5-6", "items=0-5", "bytes=a-b"]) assert.equal(partOf(whole, 1000), null, String(whole));
});

test("a page gets the list of a project's files, without where they lie", async (t) => {
	const { base, at, web } = await start(t);
	const list = await ask(at);
	assert.equal(list.status, 200);
	assert.deepEqual(list.json.files[0], { id: "take-1", name: "take 1.mp4", kind: "video", duration: 62.5, width: 1920, height: 1080, fps: 30, audio: 2 });
	assert.deepEqual(list.json.files.filter((file) => file.missing).map((file) => file.id), ["lost"]);
	assert.ok(!list.body.toString().includes(base), "no path goes out");
	assert.deepEqual((await ask(`${web.at}/media/other`)).json, { ok: true, files: [] });
});

test("a file is read whole and in parts, and the parts are the file", async (t) => {
	const { at } = await start(t);
	const whole = await ask(`${at}/take-1`);
	assert.equal(whole.status, 200);
	assert.equal(whole.headers["content-type"], "video/mp4");
	assert.equal(whole.headers["accept-ranges"], "bytes");
	assert.equal(whole.headers["content-length"], String(BYTES.length));
	assert.ok(whole.body.equals(BYTES));

	const head = await ask(`${at}/take-1`, { method: "HEAD" });
	assert.deepEqual([head.status, head.headers["content-length"], head.headers.etag, head.body.length], [200, String(BYTES.length), whole.headers.etag, 0]);

	const part = (range, headers) => ask(`${at}/take-1`, { headers: { range, ...headers } });
	const tail = await part("bytes=-1000");
	assert.equal(tail.status, 206);
	assert.equal(tail.headers["content-range"], `bytes ${BYTES.length - 1000}-${BYTES.length - 1}/${BYTES.length}`);
	assert.ok(tail.body.equals(BYTES.subarray(-1000)));
	// In parts, several at once and one across what is read at a time.
	const size = 300000;
	const parts = await Promise.all([0, 1, 2].map((i) => part(`bytes=${i * size}-${(i + 1) * size - 1}`, { "if-match": whole.headers.etag })));
	assert.deepEqual(parts.map((one) => one.status), [206, 206, 206]);
	assert.ok(Buffer.concat(parts.map((one) => one.body)).equals(BYTES));

	const past = await part(`bytes=${BYTES.length}-`);
	assert.deepEqual([past.status, past.headers["content-range"]], [416, `bytes */${BYTES.length}`]);
	assert.deepEqual([(await ask(`${at}/empty`)).status, (await ask(`${at}/empty`, { headers: { range: "bytes=0-" } })).status], [200, 416]);
});

test("a reader in the middle of a file hears that it changed", async (t) => {
	const { base, at } = await start(t);
	const url = `${at}/take-1`;
	const { etag } = (await ask(url, { method: "HEAD" })).headers;
	const range = "bytes=0-9";
	assert.equal((await ask(url, { headers: { range, "if-range": etag } })).status, 206);
	assert.equal((await ask(url, { headers: { "if-none-match": etag } })).status, 304);
	await writeFile(`${base}/footage/take 1.mp4`, "another take");
	const stopped = await ask(url, { headers: { range, "if-match": etag } });
	assert.deepEqual([stopped.status, stopped.json.kind], [412, "changed"]);
	const anew = await ask(url, { headers: { range, "if-range": etag } });
	assert.deepEqual([anew.status, anew.body.toString()], [200, "another take"]);
	assert.notEqual(anew.headers.etag, etag);
	assert.equal((await ask(url, { headers: { "if-none-match": etag } })).status, 200);
});

test("only files of the bin in an opened folder are served, only to this server's own pages", async (t) => {
	const { base, outside, web, at } = await start(t);
	const told = async (url, options) => {
		const got = await ask(url, options);
		assert.ok(!got.body.toString().includes(base), "no path goes out");
		return [got.status, got.json?.kind];
	};
	assert.deepEqual(await told(`${at}/lost`), [404, "missing"]);
	assert.deepEqual(await told(`${at}/secret`), [403, "closed"]);
	assert.deepEqual(await told(`${at}/nobody`), [404, "gone"]);
	assert.deepEqual(await told(`${web.at}/media`), [404, "gone"]);
	assert.deepEqual(await told(`${at}/`), [404, "gone"]);
	assert.deepEqual(await told(`${at}/%`), [400, "call"]);
	for (const path of [`${base}/footage/logo.svg`, "../kept/media.json", "take 1.mp4"]) assert.deepEqual(await told(`${at}/${encodeURIComponent(path)}`), [404, "gone"], path);
	assert.deepEqual(await told(`${web.at}/media/${encodeURIComponent("../p")}/take-1`), [404, "gone"]);
	assert.deepEqual(await told(`${at}/take-1`, { method: "POST" }), [405, "call"]);
	for (const headers of [{ origin: "https://example.com" }, { "sec-fetch-site": "cross-site" }, { host: "example.com" }]) assert.deepEqual(await told(`${at}/take-1`, { headers }), [403, "call"], JSON.stringify(headers));
	// A picture that could hold a script does not run as a page of the editor.
	const logo = await ask(`${at}/logo`);
	assert.match(logo.headers["content-security-policy"], /default-src 'none'.*sandbox/);
	assert.equal(logo.headers["cross-origin-resource-policy"], "same-origin");

	// A link inside an opened folder that leads out of it.
	try {
		await symlink(`${base}/closed`, `${base}/footage/way`, "junction");
	} catch {
		return;
	}
	outside.setKept("p", "media", { files: [{ id: "way", name: "secret.mp4", path: `${base}/footage/way/secret.mp4`, kind: "video" }] });
	assert.deepEqual(await told(`${at}/way`), [403, "closed"]);
});

test("a page that leaves in the middle of a file leaves nothing open", async (t) => {
	const { base, at } = await start(t);
	for (let i = 0; i < 5; i += 1) {
		await new Promise((resolve, reject) => {
			const sent = request(`${at}/take-1`, { agent: false }, (response) => {
				response.once("data", () => {
					response.destroy();
					resolve();
				});
				response.on("error", () => {});
			});
			sent.on("error", reject);
			sent.end();
		});
	}
	assert.equal((await ask(`${at}/take-1`)).status, 200);
	// Where an open file can't be taken away, this would fail.
	await rm(`${base}/footage/take 1.mp4`);
	assert.deepEqual((await ask(`${at}/take-1`)).json.kind, "missing");
});
