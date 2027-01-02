// What the server keeps beside the projects is written again and again, often twice within one moment. On Windows a file that is
// open gives nobody its name, so nothing may still have it open when the next one comes.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { put } from "../outside.js";

test("a file that is written many times, at once and a moment later, always has the last text", async () => {
	const folder = mkdtempSync(join(tmpdir(), "written-"));
	try {
		const file = join(folder, "list.json");
		for (let n = 0; n < 200; n += 1) {
			// Two in a row, then the next ones while the disk may still have those.
			for (const which of ["first", "second"]) {
				put(file, `${which} ${n}`);
				assert.equal(readFileSync(file, "utf8"), `${which} ${n}`);
			}
			await new Promise((done) => (n % 2 ? setImmediate(done) : setTimeout(done, n % 5)));
		}
		await new Promise((done) => setTimeout(done, 100));
		assert.deepEqual(readdirSync(folder), ["list.json"]);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});
