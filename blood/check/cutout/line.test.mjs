// The masks of a film in the order of time: node --test check/cutout
import assert from "node:assert/strict";
import { test } from "node:test";
import { asIn, Line } from "../../web/cutout/line.js";

const view = { left: 0, top: 0, width: 640, height: 640 };
const block = (left, value = 255) => {
	const data = new Uint8Array(64 * 64);
	for (let y = 10; y < 50; y++) for (let x = left; x < left + 20; x++) data[y * 64 + x] = value;
	return { data, width: 64, height: 64, view };
};
const run = async (film) => {
	const out = [];
	const line = new Line(async (one, mask) => out.push([one.time, mask.data[30 * 64 + 30], mask]));
	for (const [time, mask] of film) await line.add({ time, seconds: 0.1 }, mask);
	await line.end();
	return out;
};

test("every picture gets a mask, in the order of time, whether it was looked at or not", async () => {
	const out = await run([[0, block(20)], [1, null], [2, block(20)], [3, null], [4, block(40)], [5, null], [6, null]]);
	assert.deepEqual(out.map(([time]) => time), [0, 1, 2, 3, 4, 5, 6]);
	// Halfway between a look that has it and one that has not.
	assert.deepEqual(out.map(([, value]) => value), [255, 255, 255, 128, 0, 0, 0]);
});

test("a look that alone lost everything is put right, and the pictures beside it too", async () => {
	const out = await run([[0, block(20)], [1, null], [2, block(20, 0)], [3, null], [4, block(20)]]);
	assert.deepEqual(out.map(([, value]) => value), [255, 255, 255, 255, 255]);
});

test("one picture, two pictures and none at all", async () => {
	assert.equal((await run([[0, block(20)]])).length, 1);
	assert.equal((await run([[0, block(20)], [1, block(20)]])).length, 2);
	assert.equal((await run([[0, block(20)], [1, null], [2, null]])).length, 3);
	assert.equal((await run([])).length, 0);
});

test("times that are not even, as in a film whose frame rate changes, share by the time and not by the count", async () => {
	const out = await run([[0, block(20)], [0.25, null], [1, block(28)]]);
	const row = out[1][2].data.subarray(30 * 64, 31 * 64);
	// It went 8 pixels in all, so 2 of them by then, and its edge is as sharp as before.
	assert.deepEqual([row[21], row[22], row[41], row[42]], [0, 255, 255, 0]);
});

test("two looks of two views are compared at one place of the picture", async () => {
	const close = { ...block(0, 0), view: { left: 0, top: 0, width: 320, height: 320 } };
	const there = asIn(block(20), close);
	// Pixels 20 to 40 of the wide view are 40 to 80 of the close one.
	assert.ok(there.data[40 * 64 + 45] === 255 && there.data[40 * 64 + 35] === 0 && there.view === close.view);
});
