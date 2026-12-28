// The way of a thing through made-up pictures (web/way.js): it moves, grows, turns, gets darker, goes behind something
// and leaves the picture. Runs in Node: node check/way.mjs
import { Follower } from "../web/way.js";

const [WIDTH, HEIGHT] = [480, 270];
const SIDE = 40;
let failed = 0;
const check = (name, isRight, said) => {
	if (!isRight) failed++;
	console.log(`  ${isRight ? "ok   " : "FAIL "} ${name}  (${said})`);
};

/** Smooth noise, the same each time. */
function noise(seed, size) {
	const spots = new Map();
	const spot = (i, j) => {
		const key = i * 4096 + j;
		if (!spots.has(key)) {
			const x = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
			spots.set(key, x - Math.floor(x));
		}
		return spots.get(key);
	};
	return (x, y) => {
		const [i, j] = [Math.floor(x / size), Math.floor(y / size)];
		const [u, v] = [x / size - i, y / size - j].map((f) => f * f * (3 - 2 * f));
		return (spot(i, j) * (1 - u) + spot(i + 1, j) * u) * (1 - v) + (spot(i, j + 1) * (1 - u) + spot(i + 1, j + 1) * u) * v;
	};
}
const behind = noise(1, 14);
const thing = noise(7, 7);
const wall = noise(3, 9);

/** The thing at a place, of a size, turned by degrees, under this much light, with a wall in front from `hidden` on. */
function picture({ x, y, size = 1, turn = 0, light = 1, hidden = Infinity }, seed = 0) {
	const data = new Uint8Array(WIDTH * HEIGHT);
	const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
	for (let py = 0; py < HEIGHT; py++)
		for (let px = 0; px < WIDTH; px++) {
			const [dx, dy] = [px + 0.5 - x, py + 0.5 - y];
			const [u, v] = [(dx * cos + dy * sin) / size, (dy * cos - dx * sin) / size];
			let value = 60 + 90 * behind(px, py);
			if (Math.abs(u) < SIDE / 2 && Math.abs(v) < SIDE / 2) value = 30 + 200 * thing(u + 100, v + 100);
			if (px > hidden && px < hidden + 90) value = 80 + 60 * wall(px, py);
			const grain = ((Math.sin(px * 12.9898 + py * 78.233 + seed * 37.7) * 43758.5453) % 1) * 5;
			data[py * WIDTH + px] = Math.max(0, Math.min(255, value * light + grain));
		}
	return { data, width: WIDTH, height: HEIGHT };
}

/** Follows it through the places, and answers how far off each place is. */
function follow(places) {
	const [first] = places;
	const follower = new Follower(picture(first), [first.x, first.y, SIDE, SIDE]);
	const began = performance.now();
	const seen = places.slice(1).map((place, i) => {
		const now = picture(place, i + 1);
		const at = performance.now();
		const got = follower.next(now);
		return { place, got, ms: performance.now() - at };
	});
	const took = seen.reduce((sum, { ms }) => sum + ms, 0) / seen.length;
	return { seen, took, all: performance.now() - began };
}
const off = (list) => Math.max(...list.map(({ place, got }) => (got ? Math.hypot(got.x - place.x, got.y - place.y) : Infinity)));
const steps = (count, at) => Array.from({ length: count }, (_, i) => at(i));

{
	const { seen, took } = follow(steps(90, (i) => ({ x: 120 + 2.6 * i, y: 130 + 60 * Math.sin(i / 9), light: 1 - i / 200 })));
	check("it moves and gets darker", off(seen) < 0.6, `at most ${off(seen).toFixed(2)} pixels off, ${took.toFixed(1)} ms a picture`);
}
{
	const { seen } = follow(steps(90, (i) => ({ x: 240 + 30 * Math.sin(i / 14), y: 135, size: 1 + i / 100, turn: i * 0.7 })));
	const last = seen.at(-1);
	const isRight = off(seen) < 0.8 && last.got && Math.abs(last.got.size / last.place.size - 1) < 0.03 && Math.abs(last.got.turn - last.place.turn) < 1.5;
	check("it grows and turns", isRight, `at most ${off(seen).toFixed(2)} pixels off, at the end ${last.got?.size.toFixed(2)} of ${last.place.size} and ${last.got?.turn.toFixed(1)}° of ${last.place.turn.toFixed(1)}°`);
}
{
	const { seen } = follow(steps(110, (i) => ({ x: 90 + 3 * i, y: 135, hidden: 200 })));
	const covered = seen.filter(({ place }) => place.x - 20 > 201 && place.x + 20 < 289);
	const after = seen.filter(({ place }) => place.x - 20 > 300);
	const wrong = seen.filter(({ place, got }) => got && Math.hypot(got.x - place.x, got.y - place.y) > 3);
	check("it goes behind a wall, and is found again", covered.every(({ got }) => !got) && after.length > 10 && off(after) < 0.8 && !wrong.length, `${covered.filter(({ got }) => got).length} of ${covered.length} seen through it, ${after.filter(({ got }) => !got).length} of ${after.length} missed after it, ${wrong.length} wrong`);
}
{
	const { seen } = follow(steps(80, (i) => ({ x: 380 + 90 * Math.sin(i / 12) + (i > 10 && i < 45 ? 60 : 0) * Math.sin((i - 10) / 11), y: 100 })));
	const out = seen.filter(({ place }) => place.x > WIDTH + 5);
	const wrong = seen.filter(({ place, got }) => got && Math.hypot(got.x - place.x, got.y - place.y) > 3);
	const back = seen.slice(-15);
	check("it leaves the picture and comes back", out.length > 5 && out.every(({ got }) => !got) && !wrong.length && off(back) < 0.8, `${out.length} pictures without it, ${wrong.length} wrong, ${off(back).toFixed(2)} pixels off at the end`);
}
{
	let why = "";
	try {
		new Follower({ data: new Uint8Array(WIDTH * HEIGHT).fill(90), width: WIDTH, height: HEIGHT }, [100, 100, SIDE, SIDE]);
	} catch (error) {
		why = error.message;
	}
	check("an empty wall says so", why !== "", why);
}
console.log(failed ? `${failed} failed` : "the way is right");
process.exitCode = failed ? 1 : 0;
