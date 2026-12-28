// What the follower remembers, and what becomes of its shapes, without the model: node --test check/cutout
import assert from "node:assert/strict";
import { test } from "node:test";
import { around, asSeen, boxOf, cellsFirst, isDrawn, momentsOf, onlyFollowed, packed, pick, planesFirst, remembered, SEEN, SHAPE, shapeAt, shareOf, spread, Way } from "../../web/cutout/follow.js";
import { AGES, NOTHING_YET } from "../../web/cutout/numbers.js";

const ROWS = 512 * 64;
const look = (n) => ({ rows: new Float32Array(ROWS).fill(n), places: new Float32Array(ROWS).fill(100 * n), pointer: new Float32Array(256).fill(-n) });

test("the tables are as long as the model needs them", () => {
	assert.equal(AGES.length, 7 * 64);
	assert.equal(NOTHING_YET.length, 256);
	assert.ok(Math.abs(AGES[0] + 0.0584) < 0.001 && AGES.every((v) => Math.abs(v) < 0.62));
});

test("it remembers the pick first, then the last six looks from old to new, each with its age", () => {
	const { rows, places, pointers } = remembered(look(1), [2, 3, 4, 5, 6, 7, 8, 9].map(look));
	assert.deepEqual([...Array(rows.length / ROWS)].map((_, i) => rows[i * ROWS]), [1, 4, 5, 6, 7, 8, 9]);
	const added = (n) => places[n * ROWS] - 100 * rows[n * ROWS];
	const close = (a, b) => Math.abs(a - b) < 1e-3;
	// The pick takes the last row, the oldest of the six the one before it, the newest the first.
	assert.ok(close(added(0), AGES[6 * 64]) && close(added(1), AGES[5 * 64]) && close(added(6), AGES[0]));
	// The pointers: the pick, then the newest first.
	assert.deepEqual([...Array(pointers.length / 256)].map((_, i) => -pointers[i * 256]), [1, 9, 8, 7, 6, 5, 4, 3, 2]);
	const early = remembered(look(1), [look(2)]);
	assert.equal(early.rows.length, 2 * ROWS);
	assert.ok(close(early.places[ROWS] - 200, AGES[0]));
	assert.equal(remembered(look(1), Array(40).fill(look(2))).pointers.length, 16 * 256);
});

test("the numbers of a cell go together and apart again", () => {
	const planes = Float32Array.from({ length: 256 * 64 * 64 }, (_, i) => i);
	const cells = cellsFirst(planes);
	assert.equal(cells[1], 4096);
	assert.equal(cells[256], 1);
	assert.deepEqual(planesFirst(cells), planes);
	const seen = asSeen(new Uint8ClampedArray(SEEN * SEEN * 4).fill(255));
	assert.ok(Math.abs(seen[0] - (1 - 0.485) / 0.229) < 1e-5 && Math.abs(seen[2 * SEEN * SEEN] - (1 - 0.406) / 0.225) < 1e-5);
});

test("a box is two points of their own kinds, the looks after it have none, and nothing stays on the card", async () => {
	const asked = [];
	let open = 0;
	const graphs = {
		async see() {
			open++;
			return { deep: new Float32Array(256 * 64 * 64), close: () => open-- };
		},
		async decide(_seen, deep, points) {
			asked.push({ points, first: deep[0] });
			return { scores: new Float32Array(SHAPE * SHAPE).fill(3), sure: 5, large: null, pointer: new Float32Array(256) };
		},
		recall: async (_seen, past) => {
			asked.push({ looks: past.rows.length / ROWS });
			return new Float32Array(256 * 64 * 64).fill(7);
		},
		remember: async (_seen, _large, isPicked) => (asked.push({ isPicked }), look(1)),
	};
	const colours = new Uint8ClampedArray(SEEN * SEEN * 4);
	const picked = await pick(graphs, colours, { left: 0.25, top: 0.5, width: 0.5, height: 0.25 });
	assert.deepEqual(asked, [{ points: [[256, 512, 2], [768, 768, 3]], first: NOTHING_YET[0] }, { isPicked: true }]);
	assert.equal(picked.shape[0], 24);
	const way = new Way(graphs, picked);
	await way.next(colours);
	await way.next(colours);
	assert.deepEqual(asked.slice(2), [{ looks: 1 }, { points: [[0, 0, -1]], first: 7 }, { isPicked: false }, { looks: 2 }, { points: [[0, 0, -1]], first: 7 }, { isPicked: false }]);
	assert.equal(open, 0);
});

const shape = (is) => packed(Float32Array.from({ length: SHAPE * SHAPE }, (_, i) => (is(i % SHAPE, Math.floor(i / SHAPE)) ? 6 : -6)));

test("between two looks the shape goes straight from one to the other, and past the ends it stays", () => {
	const looks = [
		{ time: 1, shape: shape((x) => x < 100) },
		{ time: 2, shape: shape((x) => x < 120) },
		{ time: 4, shape: shape(() => false) },
	];
	assert.deepEqual(around(looks, 1.25).slice(2), [0.25]);
	assert.equal(around(looks, 3)[0], looks[1]);
	assert.equal(around(looks, 9)[0], looks[2]);
	const quarter = shapeAt(looks, 1.25);
	assert.equal(quarter[50], 6);
	assert.equal(quarter[110], -3);
	assert.equal(shapeAt(looks, 0)[110], -6);
	assert.deepEqual(boxOf(looks[0].shape), { left: 0, top: 0, width: 100 / 256, height: 1 });
	assert.equal(boxOf(looks[2].shape), null);
});

test("the shape lies on the picture at the same place in every view", () => {
	const picture = { width: 1920, height: 1080 };
	const scores = Float32Array.from({ length: SHAPE * SHAPE }, (_, i) => (i % SHAPE >= 128 ? 6 : -6));
	const whole = spread(scores, { left: 0, top: 0, width: 1920, height: 1080 }, picture, 192, 108);
	assert.ok(whole[95 + 192 * 50] < 128 && whole[96 + 192 * 50] > 127);
	// Around the middle of the picture, and with nothing above and below it.
	const close = spread(scores, { left: 860, top: 440, width: 200, height: 200 }, picture, 100, 100);
	assert.ok(close[45 + 5000] < 10 && close[55 + 5000] > 245);
	const square = spread(scores, { left: 0, top: -420, width: 1920, height: 1920 }, picture, 100, 100);
	assert.ok(square[80 + 100 * 5] === 0 && square[80 + 100 * 50] === 255);
});

test("of all the characters only the followed one stays, with the hair that reaches a little out of its shape", () => {
	const picture = { width: 256, height: 256 };
	const view = { left: 0, top: 0, width: 256, height: 256 };
	// The score falls by one from pixel to pixel outside of a square.
	const scores = Float32Array.from({ length: SHAPE * SHAPE }, (_, i) => 100 - Math.max(100, Math.abs((i % 256) - 128) + 40, Math.abs(Math.floor(i / 256) - 128) + 40));
	const mask = { data: new Uint8Array(65536), width: 256, height: 256 };
	for (let y = 60; y < 200; y++) for (let x = 60; x < 256; x++) mask.data[y * 256 + x] = 255;
	onlyFollowed(mask, scores, view, picture);
	const row = (x) => mask.data[128 * 256 + x];
	assert.ok(row(128) === 255 && row(188) === 255 && row(189) > 100 && row(195) === 0 && row(240) === 0);
});

test("a thing is a drawn character when the fine model has it at every moment it is there", () => {
	assert.equal(isDrawn([0.95, 0.9, null, 0.71]), true);
	assert.equal(isDrawn([0.95, 0.4, 0.9]), false);
	assert.equal(isDrawn([null, 0.9]), false);
	const picture = { width: 256, height: 256 };
	const view = { left: 0, top: 0, width: 256, height: 256 };
	const scores = Float32Array.from({ length: SHAPE * SHAPE }, (_, i) => (i % 256 < 100 ? 6 : -6));
	const mask = { data: Uint8Array.from({ length: 65536 }, (_, i) => (i % 256 < 50 ? 255 : 0)), width: 256, height: 256 };
	assert.ok(Math.abs(shareOf(mask, scores, view, picture) - 0.5) < 0.01);
	assert.equal(shareOf(mask, new Float32Array(65536).fill(-6), view, picture), null);
	const moments = momentsOf(10, 20);
	assert.equal(moments.length, 10);
	assert.ok(moments[0] > 10 && moments.at(-1) < 20);
});
