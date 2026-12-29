// A project as one file (bundle.js), also there and back through the installed version:
//   CORE_WASM=path/to/core-check.wasm node --test blood/web/alone/tests/bundle.test.mjs
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { test } from "node:test";
import { packed, unpacked } from "../../../server/bundle.js";
import { Files } from "../../../server/files.js";
import { Outside } from "../../../server/outside.js";
import { emptyProject } from "../../../server/agents.js";
import { makeHost, REAL, tempRoot } from "../../../server/tests/setup.mjs";
import { pack, unpack } from "../bundle.js";
import { Sum } from "../sum.js";

const text = (name = "Größe: 1/2") => new TextEncoder().encode(emptyProject({ id: "new", name, width: 1080, height: 1920, now: "2026-01-01T00:00:00.000Z" }));
const bytes = async (blob) => Buffer.from(await blob.arrayBuffer());
const film = new Blob([randomBytes(5_000_003)], { type: "video/mp4" });
const FILES = [
	{ id: "film", name: "take 1.mp4", what: "video", seconds: 3.5, width: 1920, height: 1080, silent: true, sounds: 0, type: "video/mp4", bytes: film.size, blob: film },
	{ id: "voice", name: "spoken", what: "sound", seconds: 2, silent: false, type: "audio/wav", bytes: 5, blob: new Blob(["voice"], { type: "audio/wav" }) },
	{ id: "logo", name: "logo.svg", what: "image", seconds: 3, width: 10, height: 10, type: "image/svg+xml", bytes: 6, blob: new Blob(["<svg/>"]) },
	{ id: "letters", name: "letters.ttf", what: "font", font: { family: "Letters", weight: 700, italic: true }, bytes: 7, blob: new Blob(["letters"]), more: { origin: "a shop" } },
	{ id: "lost", name: "lost.mp4", what: "video", seconds: 1, bytes: 99, blob: null },
];

test("a sum in pieces is that of the whole", () => {
	for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100_003]) {
		const all = randomBytes(size);
		for (const piece of [1, 7, 64, 100, 4096]) {
			const sum = new Sum();
			for (let at = 0; at < size; at += piece) sum.add(all.subarray(at, at + piece));
			assert.equal(sum.done(), createHash("sha256").update(all).digest("hex"), `${size} bytes, ${piece} at a time`);
			if (size > 5000) break;
		}
	}
});

test("a project goes into a file and comes out of it as it was", async () => {
	const beside = [{ path: "project/words/film.json", blob: new Blob(['[["hello",1,2]]']) }];
	const told = [];
	const { blob, name, missing } = await pack({ text: text(), files: FILES, beside }, (many) => told.push(many));
	assert.deepEqual([name, missing], ["Größe: 1/2", ["lost.mp4"]]);
	assert.ok(told.at(-1) > film.size && told.length > 2);
	const tar = spawnSync("tar", ["-tf", "-"], { input: await bytes(blob), windowsHide: true });
	if (tar.status === 0) assert.match(String(tar.stdout).replaceAll("\r", ""), /^project\/project\.json\nproject\/words\/film\.json\nproject\/media\/1\.mp4\nproject\/media\/2\.wav\nproject\/media\/3\.svg\nproject\/media\/4\.ttf\nproject\/kept\/media\.json\nbopcut-project\.json\n$/);
	const again = await unpack(blob);
	assert.deepEqual(Buffer.from(again.text), Buffer.from(text()));
	assert.equal(await again.beside[0].blob.text(), '[["hello",1,2]]');
	assert.deepEqual(again.files.map(({ name }) => name), ["take 1.mp4", "spoken.wav", "logo.svg", "letters.ttf", "lost.mp4"]);
	for (const [i, one] of again.files.entries()) {
		if (!FILES[i].blob) {
			assert.equal(one.blob, null);
			continue;
		}
		assert.deepEqual(await bytes(one.blob), await bytes(FILES[i].blob), one.name);
	}
	const [first, voice, logo, letters] = again.files;
	assert.deepEqual([first.seconds, first.width, first.silent, first.blob.type], [3.5, 1920, true, "video/mp4"]);
	assert.deepEqual([voice.what, voice.silent, voice.blob.type], ["sound", false, "audio/wav"]);
	assert.equal(logo.blob.type, "image/svg+xml");
	assert.deepEqual([letters.font, letters.more], [{ family: "Letters", weight: 700, italic: true }, { origin: "a shop" }]);
	const twice = await pack({ ...again });
	assert.equal(twice.blob.size, blob.size);
});

test("a file that is cut off, changed or from elsewhere is refused", async () => {
	const all = await bytes((await pack({ text: text(), files: FILES })).blob);
	const refused = (body, kind) => assert.rejects(unpack(new Blob([body])), { kind });
	for (const size of [0, 100, 512, 5000, 3_000_000, all.length - 1024, all.length - 1025]) await refused(all.subarray(0, size), "damage");
	const other = Buffer.from(all);
	other[4_000_000] ^= 1;
	await refused(other, "damage");
	await refused("this is no project".repeat(100), "damage");
	const before = Buffer.from(all.toString("latin1").replace('"bopcut-steps-project"', '"bopcut-project"      '), "latin1");
	await refused(before, "before");
});

test("the installed version opens it, and its own files open here", { skip: REAL ? false : "needs the real module: set CORE_WASM", timeout: 60000 }, async (t) => {
	const root = (await tempRoot(t)).replaceAll("\\", "/");
	const { blob } = await pack({ text: text(), files: FILES });
	const made = await unpacked(Readable.from([await bytes(blob)]), { root, makeHost });
	assert.deepEqual([made.name, made.media, made.missing], ["Größe: 1/2", 4, ["lost.mp4"]]);
	assert.deepEqual(await readFile(`${root}/${made.id}/media/take 1.mp4`), await bytes(film));
	const outside = new Outside({ root });
	assert.deepEqual(outside.kept(made.id, "media").files.map(({ id, kind, copied }) => [id, kind, copied]), [["film", "video", true], ["voice", "audio", true], ["logo", "image", true], ["letters", "font", true], ["lost", "video", undefined]]);
	const back = await packed(made.id, text(), { outside, files: new Files({ root, outside }) });
	const parts = [];
	for await (const part of back.stream()) parts.push(part);
	const here = await unpack(new Blob(parts));
	assert.deepEqual(here.files.map(({ id, blob }) => [id, blob?.size ?? null]), FILES.map(({ id, blob }) => [id, blob?.size ?? null]));
	assert.deepEqual(here.files[3].font, { family: "Letters", weight: 700, italic: true });
});
