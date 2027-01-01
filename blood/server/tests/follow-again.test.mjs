// A thing that is picked again after it was lost: by how it looked before, near the click, its size and turn going on.

import assert from "node:assert/strict";
import { test } from "node:test";
import { followed, FPS, frameOf, H, W } from "../../check/measure/films.mjs";
import { measure } from "../../web/measure/jobs.js";

const going = followed["a sign that goes, grows and turns"];

/** The film as a page or the server reads it, without a file. */
const film = {
	first: 0,
	end: going.count / FPS,
	async *frames(from, to) {
		for (let i = Math.max(0, Math.floor(from * FPS + 1e-6)); i < going.count && i / FPS <= to + 1e-6; i++) yield { time: i / FPS, picture: frameOf(going, i) };
	},
};
const at = (i, [x, y] = [0, 0]) => ({ at: i / FPS, x: (going.way(i).x + x) / W + 0.5, y: (going.way(i).y + y) / H + 0.5 });
const follow = (wishes) => measure("follow", film, { from: 70 / FPS, to: 80 / FPS, ...wishes }, () => {});

test("picked again a few points beside it, it is the same thing, as large and as turned as it is against before", async () => {
	const { points, lost } = await follow({ ...at(75, [7, -6]), width: 70 / W, height: 50 / H, known: at(40) });
	assert.deepEqual(lost, []);
	assert.equal(points.length, 11);
	for (const { time, x, y, size, turn } of points) {
		const [now, then] = [going.way(Math.round(time * FPS)), going.way(40)];
		assert.ok(Math.hypot((x - 0.5) * W - now.x, (y - 0.5) * H - now.y) < 1, `the place at ${time}`);
		assert.ok(Math.abs(size / (now.size / then.size) - 1) < 0.03, `the size at ${time}: ${size}`);
		assert.ok(Math.abs(turn - (now.turn - then.turn)) < 2, `the turn at ${time}: ${turn}`);
	}
});

test("when something else is clicked, the click stands alone", async () => {
	const { points } = await follow({ at: 75 / FPS, x: 0.15, y: 0.15, known: at(40) });
	const picked = points.find(({ time }) => Math.abs(time - 75 / FPS) < 1e-6);
	assert.ok(Math.abs(picked.x - 0.15) < 1e-6 && Math.abs(picked.y - 0.15) < 1e-6 && picked.size === 1 && picked.turn === 0);
});
