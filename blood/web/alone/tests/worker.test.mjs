// What the page asks of the worker reaches the store as it was meant:
//   node --test blood/web/alone/tests/worker.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Disk, Locks } from "./disk.mjs";

test("a file goes among the files, is there when the project opens, and tells how far it is", async (t) => {
	const path = mkdtempSync(join(tmpdir(), "alone-"));
	t.after(() => rmSync(path, { recursive: true, force: true }));
	const disk = new Disk(path);
	const told = [];
	const waiting = new Map();
	globalThis.self = {
		postMessage({ id, bytes, ok, value, why }) {
			if (bytes !== undefined) return told.push(bytes);
			if (ok) waiting.get(id).resolve(value);
			else waiting.get(id).reject(Error(why));
		},
	};
	Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: new Locks(), storage: { getDirectory: async () => disk.root, estimate: async () => ({ quota: 1 << 30, usage: 0 }) } } });
	await import("../worker.js");
	let id = 0;
	const ask = (what, ...args) =>
		new Promise((resolve, reject) => {
			waiting.set(++id, { resolve, reject });
			self.onmessage({ data: { id, what, args } });
		});
	assert.equal(await ask("take", "a"), true);
	await ask("putFile", "a", "film", new Blob(["film"]));
	await ask("putFile", "a", "words", new Blob(["[]"]), "beside");
	await assert.rejects(ask("putFile", "a", "film", new Blob(["film"]), "elsewhere"), /no place/);
	await ask("save", "a", { text: new TextEncoder().encode('{"metadata":{"name":"One"}}'), files: [{ id: "film", name: "film.mp4", bytes: 4 }] });
	const { files } = await ask("open", "a");
	assert.equal(await files[0].blob.text(), "film");
	assert.deepEqual(told, [4, 2]);
	assert.deepEqual(readdirSync(join(path, "projects", "a", "beside")), ["words"]);
});
