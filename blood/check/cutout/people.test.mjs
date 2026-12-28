// How often a second the person's own program sees the film: its matte has to begin its pictures where the film does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { matteFrom, rateOf } from "../../web/cutout/people.js";

const at = (count, fps, digits = 9) => Array.from({ length: count }, (_, i) => Number((5 + i / fps).toFixed(digits)));

test("the program gets as many pictures a second as the film has, also when its times are rounded", () => {
	for (const fps of [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60]) {
		assert.equal(rateOf(at(200, fps)), fps);
		assert.ok(Math.abs(rateOf(at(3000, fps, 3)) - fps) < 0.004 * fps, `${fps} in thousandths`);
	}
	assert.ok(Math.abs(rateOf(at(50, 12)) - 12) < 1e-6);
});

test("with gaps that differ, and when it is very fast, it gets 60", () => {
	assert.equal(rateOf([5, 5.02, 5.05, 5.1, 5.21, 5.23, 5.3]), 60);
	assert.equal(rateOf(at(200, 120)), 60);
	assert.equal(rateOf([5]), 30);
});

test("it asks again for as long as the program works, and a refusal is told as it is", async () => {
	const said = [202, 202, 200];
	const asked = [];
	const ask = async (address, { body }) => (asked.push([address, body]), new Response(said.length === 1 ? "matte" : "{}", { status: said.shift() }));
	assert.equal(await (await matteFrom("/matte/p/take", { kind: "image" }, ask)).text(), "matte");
	assert.deepEqual([asked.length, asked[0]], [3, ["/matte/p/take", '{"kind":"image"}']]);
	await assert.rejects(matteFrom("/", {}, async () => new Response('{"why":"No."}', { status: 422 })), /^Error: No\.$/);
});
