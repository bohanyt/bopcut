// The speech models: fetched once and in parts, from a small site on this computer that breaks off,
// sends a wrong byte or knows no parts (models.js), and given to the pages (models-http.js).
//   node --test blood/server/tests/models.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { modelsHandler } from "../models-http.js";
import { CUTOUT, Models, SPEECH } from "../models.js";
import { tempRoot } from "./setup.mjs";

const sum = (bytes) => createHash("sha256").update(bytes).digest("hex");
const LARGE = Buffer.alloc(300_000, 0);
for (let i = 0; i + 4 <= LARGE.length; i += 4) LARGE.writeUInt32LE(i, i);
const SMALL = Buffer.from('{"model":"whatever"}');

/** A site with two files. `plan` has what goes wrong, an entry for each request for the large one: `cut` after so many bytes, `wrong` byte, `whole` instead of the rest, `status`. */
async function site(t, plan = []) {
	const asked = [];
	/** How much the one who fetches has kept, when a test says so: the site cuts only after more of it has arrived, however slow the machine is. */
	const kept = { here: null };
	const server = createServer(async (request, response) => {
		const { pathname } = new URL(request.url, "http://site");
		if (pathname.startsWith("/moved/")) return response.writeHead(302, { location: pathname.replace("/moved", "/files") }).end();
		const bytes = { "/files/onnx/model.bin": LARGE, "/files/config.json": SMALL }[pathname];
		if (!bytes) return response.writeHead(404).end();
		const { range } = request.headers;
		if (bytes !== LARGE) return response.writeHead(200, { "content-length": bytes.length }).end(bytes);
		const turn = plan[asked.length] ?? {};
		asked.push(range ?? "");
		if (turn.status) return response.writeHead(turn.status).end();
		const from = range && !turn.whole ? Number(/^bytes=(\d+)-$/.exec(range)[1]) : 0;
		assert.ok(!range || request.headers["if-range"] === '"one"', "it asks for the rest of the same file");
		let rest = Buffer.from(bytes.subarray(from));
		if (turn.wrong !== undefined) rest[turn.wrong] ^= 1;
		response.writeHead(from ? 206 : 200, { "content-length": rest.length, etag: '"one"', ...(from && { "content-range": `bytes ${from}-${bytes.length - 1}/${bytes.length}` }) });
		if (turn.cut === undefined) return response.end(rest);
		const had = kept.here ? await kept.here() : 0;
		response.write(rest.subarray(0, turn.cut));
		for (let i = 0; i < (kept.here ? 1000 : 4); i++) {
			await new Promise((done) => setTimeout(done, 5));
			if (kept.here && (await kept.here()) > had) break;
		}
		response.destroy();
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const files = [{ name: "config.json", bytes: SMALL.length, sha256: sum(SMALL) }, { name: "onnx/model.bin", bytes: LARGE.length, sha256: sum(LARGE) }];
	return { asked, kept, models: { small: { from: `http://127.0.0.1:${server.address().port}/moved/`, files } } };
}

const store = (root, models, more) => new Models({ root, models, anywhere: true, pause: 1, ...more });
const whole = async (models) => {
	await models.fetch("small");
	await models.whole("small");
	return models.state("small");
};

test("a model is fetched once, and both who ask get the same download", async (t) => {
	const root = await tempRoot(t);
	const { asked, models } = await site(t);
	const one = store(root, models);
	const [a, b] = await Promise.all([one.fetch("small"), one.fetch("small")]);
	assert.ok(a.fetching && b.fetching && a.fetching.of === LARGE.length + SMALL.length);
	await one.whole("small");
	const { ready, files } = await one.state("small");
	assert.ok(ready);
	assert.deepEqual(files, ["config.json", "onnx/model.bin"]);
	assert.deepEqual(asked, [""]);
	// Another server on the same folder has it without asking.
	assert.ok((await whole(store(root, models))).ready);
	assert.equal(asked.length, 1);
	assert.deepEqual(await readdir(join(root, ".models", "speech", sum(LARGE))), ["model.bin"], "nothing else is left");
});

test("a download that breaks off goes on where it stopped, also after a new start", async (t) => {
	const root = await tempRoot(t);
	const { asked, kept, models } = await site(t, [{ cut: 100_000 }, { cut: 50_000 }]);
	const one = store(root, models);
	kept.here = async () => (await one.state("small")).here;
	assert.ok((await whole(one)).ready);
	assert.equal(asked.length, 3);
	const starts = asked.map((range) => Number(/\d+/.exec(range)?.[0] ?? 0));
	assert.ok(starts[1] > 0 && starts[1] <= 100_000 && starts[2] > starts[1], `it went on from ${starts}`);

	const again = await tempRoot(t);
	const other = await site(t, [{ cut: 100_000 }, { status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }, { status: 503 }]);
	const first = store(again, other.models);
	other.kept.here = async () => (await first.state("small")).here;
	await first.fetch("small");
	await assert.rejects(first.whole("small"), /can't be fetched: .* answered 503\. What came is kept/);
	const { here, ready } = await first.state("small");
	assert.ok(!ready && here > SMALL.length);
	assert.ok((await whole(store(again, other.models))).ready);
	assert.match(other.asked.at(-1), /^bytes=\d+-$/);
});

test("a site that knows no parts begins again, and a wrong byte is not kept", async (t) => {
	const root = await tempRoot(t);
	const parts = await site(t, [{ cut: 100_000 }, { whole: true }]);
	const one = store(root, parts.models);
	assert.ok((await whole(one)).ready);
	assert.equal((await stat((await one.file("small", "onnx/model.bin")).path)).size, LARGE.length);

	const other = await tempRoot(t);
	const wrong = await site(t, [{ wrong: 5 }]);
	assert.ok((await whole(store(other, wrong.models))).ready);
	assert.deepEqual(wrong.asked, ["", ""], "all of it came again");

	const third = await tempRoot(t);
	const always = await site(t, [{ wrong: 5 }, { wrong: 6 }]);
	const two = store(third, always.models);
	await two.fetch("small");
	await assert.rejects(two.whole("small"), /came damaged twice/);
	assert.equal(await two.file("small", "onnx/model.bin"), null);
});

test("a rest without the site's tag is fetched again, and one that is larger is refused", async (t) => {
	const root = await tempRoot(t);
	const { asked, models } = await site(t);
	const folder = join(root, ".models", "speech", sum(LARGE));
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, "model.bin.part"), Buffer.alloc(5000, 7));
	assert.ok((await whole(store(root, models))).ready);
	assert.deepEqual(asked, [""]);

	const other = await tempRoot(t);
	const short = structuredClone(models);
	short.small.files[1].bytes = 1000;
	const one = store(other, short);
	await one.fetch("small");
	await assert.rejects(one.whole("small"), /another onnx\/model\.bin/);
});

test("a stop keeps what came; too little room, no internet and this computer are refused", async (t) => {
	const root = await tempRoot(t);
	const { models } = await site(t, [{ cut: 100_000 }]);
	const slow = store(root, models, { pause: 60_000 });
	await slow.fetch("small");
	while ((await slow.state("small")).here < 100_000) await new Promise((done) => setTimeout(done, 5));
	await slow.stop("small");
	const now = await slow.state("small");
	assert.ok(!now.fetching && now.here >= 100_000);

	const full = store(await tempRoot(t), models, { room: async () => ({ bavail: 10, bsize: 4096 }) });
	await assert.rejects(full.fetch("small"), /too little room/);
	const inside = new Models({ root: await tempRoot(t), models, pause: 1 });
	await inside.fetch("small");
	await assert.rejects(inside.whole("small"), /no public address/);
	const away = new Models({ root: await tempRoot(t), models: { small: { ...models.small, from: "http://model.example/" } }, pause: 1, lookup: (_host, _options, done) => done(Object.assign(Error("no"), { code: "ENOTFOUND" })) });
	await away.fetch("small");
	await assert.rejects(away.whole("small"), /there is no internet/);
	await assert.rejects(away.fetch("huge"), /There is no speech model "huge"/);
	await assert.rejects(away.fetch("constructor"), /There is no speech model/);
});

test("the pages: how far it is, its files when all is here, and nobody else", async (t) => {
	const root = await tempRoot(t);
	const { models } = await site(t, [{ cut: 100_000 }]);
	const handle = modelsHandler({ root, models: store(root, models) });
	const server = createServer(async (request, response) => {
		if (!(await handle(request, response))) response.writeHead(418).end();
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(async () => {
		await handle.close();
		server.close();
	});
	const ask = (method, path, body, headers = {}) =>
		new Promise((done, fail) => {
			const sent = request({ port: server.address().port, host: "127.0.0.1", method, path, headers, agent: false }, (response) => {
				const parts = [];
				response.on("data", (part) => parts.push(part));
				response.on("end", () => done({ status: response.statusCode, body: Buffer.concat(parts) }));
			});
			sent.on("error", fail);
			sent.end(body && JSON.stringify(body));
		});
	assert.equal((await ask("GET", "/models/speech/small/onnx/model.bin")).status, 404);
	const list = JSON.parse((await ask("GET", "/models/speech")).body);
	assert.deepEqual(list.models, [{ id: "small", bytes: LARGE.length + SMALL.length, here: 0, ready: false, offered: true, site: "127.0.0.1" }]);
	let answer = await ask("POST", "/models/speech/small", {});
	assert.equal(answer.status, 202);
	assert.ok(JSON.parse(answer.body).fetching.part <= 1);
	for (let i = 0; i < 400 && answer.status === 202; i += 1) {
		await new Promise((done) => setTimeout(done, 5));
		answer = await ask("POST", "/models/speech/small", {});
	}
	assert.deepEqual(JSON.parse(answer.body), { ok: true, files: ["config.json", "onnx/model.bin"] });
	assert.ok((await ask("GET", "/models/speech/small/onnx/model.bin")).body.equals(LARGE));
	for (const path of ["/models/speech/small/..%2F..%2Fx", "/models/speech/small/onnx/model.bin.part", "/models/speech/small/a/b/c", "/models/speech/small/model.bin"]) assert.equal((await ask("GET", path)).status, 404, path);
	assert.equal((await ask("POST", "/models/speech/small", {}, { origin: "https://elsewhere.example" })).status, 403);
	assert.equal((await ask("GET", "/models/speech/small/onnx/model.bin", null, { "sec-fetch-site": "cross-site" })).status, 403);
	assert.equal((await ask("DELETE", "/models/speech/small")).status, 405);
	assert.equal((await ask("GET", "/elsewhere")).status, 418);
});

test("what the editor offers has the address of one commit or one published version, a length and a sum for each file, or no address yet", () => {
	for (const [id, { from, files }] of [...Object.entries(SPEECH), ...Object.entries(CUTOUT)]) {
		if (from === null) continue;
		assert.match(from, /^https:\/\/.+(\/[0-9a-f]{40}\/|@[\w.-]+\/dist\/)$/, id);
		assert.ok(files.length > 0, id);
		for (const { name, bytes, sha256 } of files) assert.ok(/^([\w.-]+\/)?[\w.-]+$/.test(name) && bytes > 0 && /^[0-9a-f]{64}$/.test(sha256), `${id} ${name}`);
	}
});

test("the models of the cutouts are a list of their own, in a folder of their own, and say what they are", async (t) => {
	const root = await tempRoot(t);
	const handle = modelsHandler({ root });
	t.after(() => handle.close());
	const site = createServer(async (request, response) => (await handle(request, response)) || response.writeHead(418).end()).listen(0, "127.0.0.1");
	t.after(() => site.close());
	await new Promise((done) => site.on("listening", done));
	const at = `http://127.0.0.1:${site.address().port}/models`;
	const known = async (kind) => (await (await fetch(`${at}/${kind}`)).json()).models.map(({ id, bytes, ready }) => [id, bytes, ready]);
	assert.deepEqual(await known("cutout"), [["library", 26981377, false], ["characters", 176069933, false], ["follow", 65234304, false]]);
	assert.deepEqual((await known("speech")).map(([id]) => id), ["small", "base"]);
	const refused = await fetch(`${at}/cutout/other`, { method: "POST", body: "{}" });
	assert.equal(refused.status, 404);
	assert.match((await refused.json()).why, /^There is no cutout model "other"/);
	assert.match(new Models({ root, kind: "cutout" }).folder, /cutout$/);
});
