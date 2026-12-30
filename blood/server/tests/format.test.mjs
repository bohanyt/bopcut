// The format of projects has one number for all that is written into a project's folder (server/format.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FORMAT } from "../format.js";

/** What each number stands for. A new line belongs here whenever one of these numbers changes, and FORMAT goes up. */
const STANDS_FOR = { 1: { "project/project.blood MULTICAM_VERSION": 32, "project/project.blood VERSION": 31, "project/wire.blood STEP_FORMAT": 1, "project/keep.blood HISTORY_FORMAT": 1, "server/store.js LOG_FORMAT": 1 } };

test("the number of the format goes up with each of its parts", () => {
	const said = STANDS_FOR[FORMAT];
	assert.ok(said, `there is no line here for format ${FORMAT}`);
	for (const [where, value] of Object.entries(said)) {
		const [file, name] = where.split(" ");
		const text = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
		const found = new RegExp(`\\b${name}(?:: \\w+)? = (\\d+)`).exec(text);
		assert.equal(Number(found?.[1]), value, `${where} is another now: FORMAT goes up by one, and gets a line here`);
	}
});
