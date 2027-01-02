// Made-up films whose true ways are known, drawn by arithmetic: each point is the mean of what falls into it, so a
// thing that goes a tenth of a point goes a tenth of a point. Light only, as `{ width, height, data }`.

/** Numbers that look random and are the same each time. */
const mixed = (n) => {
	let x = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
	x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
	return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
};
const cell = (x, y, seed) => mixed(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(seed, 83492791));
/** Hills of light with soft slopes, `size` points apart, from 0 to 1. They come again after `many` hills. */
function hills(x, y, size, seed, many) {
	const [u, v] = [x / size, y / size];
	const [i, j] = [Math.floor(u), Math.floor(v)];
	const [f, g] = [u - i, v - j].map((t) => t * t * (3 - 2 * t));
	const at = (c, r) => cell(c % many, r % many, seed);
	const top = at(i, j) * (1 - f) + at(i + 1, j) * f;
	const low = at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f;
	return top * (1 - g) + low * g;
}
const TILE = 1024;
const tiles = new Map();
/**
 * The look of a wall, a sign, a ground: large, middling and small hills, the smallest `fine` times 8 points apart. It is
 * worked out once for whole points and goes straight from one to the next, so between them it is as exact.
 */
export function pattern(seed, fine = 1) {
	const key = `${seed}/${fine}`;
	if (!tiles.has(key)) {
		const tile = new Float32Array(TILE * TILE);
		const parts = [[0.4, 24], [0.35, 64], [0.25, 128]].map(([share, many]) => [share, Math.round(many / fine)]);
		for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) tile[y * TILE + x] = 25 + 205 * parts.reduce((sum, [share, many], k) => sum + share * hills(x, y, TILE / many, seed + k, many), 0);
		tiles.set(key, tile);
	}
	const tile = tiles.get(key);
	return (x, y) => {
		const [ix, iy] = [Math.floor(x), Math.floor(y)];
		const [fx, fy] = [x - ix, y - iy];
		const [c, r, d, b] = [ix & (TILE - 1), (iy & (TILE - 1)) * TILE, (ix + 1) & (TILE - 1), ((iy + 1) & (TILE - 1)) * TILE];
		const top = tile[r + c] + (tile[r + d] - tile[r + c]) * fx;
		return top + (tile[b + c] + (tile[b + d] - tile[b + c]) * fx - top) * fy;
	};
}

/**
 * A picture of `width` by `height` of a function of the place, 0 at its middle. Four looks for each point, so edges
 * are soft. `noise`: how far a point is off by chance.
 */
export function painted(width, height, light, { noise = 0, seed = 1 } = {}) {
	const data = new Uint8Array(width * height);
	for (let y = 0, i = 0; y < height; y++)
		for (let x = 0; x < width; x++, i++) {
			let sum = 0;
			for (const v of [0.25, 0.75]) for (const u of [0.25, 0.75]) sum += light(x + u - width / 2, y + v - height / 2);
			const off = noise ? noise * 1.7 * (cell(x, y, seed) + cell(y, x, seed + 7) - 1) * 2 : 0;
			data[i] = Math.max(0, Math.min(255, Math.round(sum / 4 + off)));
		}
	return { width, height, data };
}

/** A sign of `w` by `h` with a look of its own, at `x`, `y` from the middle, `size` times as large and turned: its light at a place, or null beside it. */
export function sign(look, w, h, { x, y, size = 1, turn = 0 }) {
	const [cos, sin] = [Math.cos((turn * Math.PI) / 180) / size, Math.sin((turn * Math.PI) / 180) / size];
	return (px, py) => {
		const [dx, dy] = [px - x, py - y];
		const [u, v] = [dx * cos + dy * sin, dy * cos - dx * sin];
		return Math.abs(u) <= w / 2 && Math.abs(v) <= h / 2 ? look(u, v) : null;
	};
}

/** What a camera sees of a still world: it is moved by `x`, `y`, turned clockwise and nearer by `size`. The picture moves so about its middle. */
export function seenFrom(world, { x = 0, y = 0, size = 1, turn = 0 }) {
	const [cos, sin] = [Math.cos((turn * Math.PI) / 180) / size, Math.sin((turn * Math.PI) / 180) / size];
	return (px, py) => {
		const [dx, dy] = [px - x, py - y];
		return world(dx * cos + dy * sin, dy * cos - dx * sin);
	};
}

export const W = 640;
export const H = 360;
export const FPS = 30;

/** The first of some lights that is there. */
const over = (...all) => (x, y) => {
	for (const one of all) {
		const light = one(x, y);
		if (light !== null) return light;
	}
	return 0;
};
const wall = pattern(11, 1.4);
const board = pattern(5, 0.9);

/**
 * Films in which something is followed: `at(i)` is the picture, `way(i)` where the middle of the thing is (from the
 * middle of the picture), its size and turn, and whether it can be seen. `pick`: at which picture, and the box or none.
 */
export const followed = {
	"a sign that goes, grows and turns": {
		count: 90,
		pick: { i: 30, box: [70, 50] },
		way: (i) => ({ x: 170 * Math.sin(i / 22), y: 70 * Math.sin(i / 13 + 1), size: 1 + 0.5 * Math.sin(i / 40), turn: 24 * Math.sin(i / 25), seen: true }),
		scene(i, at) {
			return over(sign(board, 70, 50, at), wall);
		},
		noise: 3,
	},
	"a point on a wall, the camera held by hand": {
		count: 90,
		pick: { i: 0, box: null },
		way: (i) => ({ x: 40 + 90 * Math.sin(i / 30) + 3 * Math.sin(i * 1.3), y: -30 + 40 * Math.sin(i / 19) + 2.5 * Math.cos(i * 1.7), size: 1, turn: 0, seen: true }),
		scene(i, { x, y }) {
			return (px, py) => wall(px - x + 300, py - y + 120);
		},
		noise: 5,
	},
	"it gets darker and paler, with much noise": {
		count: 90,
		pick: { i: 45, box: [60, 60] },
		way: (i) => ({ x: -120 + 2.6 * i, y: 30 * Math.sin(i / 9), size: 1, turn: 0, seen: true }),
		scene(i, at) {
			const light = over(sign(board, 60, 60, at), wall);
			const [times, add] = [0.7 + 0.25 * Math.cos((i - 45) / 14), 30 - 30 * Math.cos((i - 45) / 14)];
			return (x, y) => light(x, y) * times + add;
		},
		noise: 6,
	},
	"behind a post for a second, and it goes on there": {
		count: 120,
		pick: { i: 5, box: [50, 50] },
		way: (i) => ({ x: -230 + 3.9 * i, y: 20 * Math.sin(i / 12), size: 1, turn: 0, seen: Math.abs(-230 + 3.9 * i) > 50 + 25, hidden: Math.abs(-230 + 3.9 * i) < 30 }),
		scene(i, at) {
			return over((x) => (Math.abs(x) < 50 ? 90 : null), sign(board, 50, 50, at), wall);
		},
		noise: 3,
	},
	"out of the picture and in again elsewhere": {
		count: 110,
		pick: { i: 0, box: [60, 44] },
		way(i) {
			const x = i < 50 ? 60 + 6 * i : i < 75 ? 420 : -380 + 5 * (i - 75);
			const y = i < 60 ? 40 : -60;
			return { x, y, size: 1, turn: 0, seen: Math.abs(x) < 320 - 32, hidden: Math.abs(x) > 320 + 5 };
		},
		scene(i, at) {
			return over(sign(board, 60, 44, at), wall);
		},
		noise: 3,
	},
	"another sign of the kind passes in front": {
		count: 90,
		pick: { i: 0, box: [64, 48] },
		way: (i) => ({ x: -60 + 1.2 * i, y: 20 * Math.sin(i / 20), size: 1, turn: 0, seen: Math.abs(-60 + 1.2 * i - (230 - 5 * i)) > 70, hidden: false, isPartly: true }),
		scene(i, at) {
			return over(sign(pattern(77, 0.9), 64, 48, { x: 230 - 5 * i, y: 4 }), sign(board, 64, 48, at), wall);
		},
		noise: 3,
	},
	"a thing whose look changes": {
		count: 120,
		pick: { i: 0, box: [70, 70] },
		way: (i) => ({ x: 130 * Math.sin(i / 25), y: 50 * Math.cos(i / 21) - 50, size: 1, turn: 0, seen: true }),
		scene(i, at) {
			const [one, other] = [pattern(5, 0.9), pattern(31, 0.9)];
			const share = Math.min(1, i / 100);
			return over(sign((u, v) => one(u, v) * (1 - share) + other(u, v) * share, 70, 70, at), wall);
		},
		noise: 3,
	},
};

/** From 0 beside an oval to 1 inside of it, over a soft edge. */
const oval = (x, y, wide, high, soft = 0.12) => Math.max(0, Math.min(1, (1 + soft - far(x / wide, y / high)) / (2 * soft)));
/** `Math.hypot`, which is many times slower and is asked for every point here. */
const far = (x, y) => Math.sqrt(x * x + y * y);
/**
 * Somebody who looks into the camera, with the nose at 0: `size` 1 is a head 120 points wide. `aside` is how far the head is
 * turned, -1 to 1: the nose goes further than the rest then. `open` is the mouth. `who` gives every face its own look.
 */
export function head({ x, y, size = 1, turn = 0, aside = 0, open = 0, who = 0 }) {
	const [cos, sin] = [Math.cos((turn * Math.PI) / 180) / size, Math.sin((turn * Math.PI) / 180) / size];
	const [skin, hair, apart, wide, long] = [
		[178, 45, 23, 58, 78],
		[128, 205, 29, 66, 70],
	][who];
	const cloth = pattern(61 + who, 1.2);
	return (px, py) => {
		const [dx, dy] = [px - x, py - y];
		const [u, v] = [dx * cos + dy * sin, dy * cos - dx * sin];
		// The rest of the face stays a little behind the nose.
		const [a, b] = [u + 9 * aside, v];
		if (far(a / (wide + 10), (b + 14) / (long + 12)) > 1 && !(b > 60 && Math.abs(a) < 34 + (b > 84 ? 90 : 0))) return null;
		if (b > 84) return 0.55 * cloth(a, b);
		let light = b > 60 ? skin - 45 : hair;
		const mix = (other, share) => (light += (other - light) * share);
		mix(skin + 0.35 * a - 0.12 * b, oval(a, b + (who ? 2 : 0), wide - 6, long - 12) * (b > -42 + 0.012 * a * a * (who ? -1 : 1) ? 1 : 0));
		for (const side of [-1, 1]) {
			const eye = a - 4 * aside - side * apart;
			mix(hair, oval(eye, b + 33, 13, who ? 5 : 3));
			mix(235, oval(eye, b + 21, 11, 6));
			mix(25, oval(eye - 3 * aside, b + 21, 4.5, 5));
		}
		// The nose: a ridge with its shadow, and what is under it.
		mix(skin + 40, 0.8 * oval(u, v + 6, 5, 14, 0.4));
		mix(skin - 60, 0.8 * oval(u - 7, v + 2, 4, 9, 0.5));
		for (const side of [-1, 1]) mix(40, oval(u - side * 6, v + 7 - 1, 3, 2.2, 0.4));
		mix(95, oval(a, b - 30, 20 - 4 * open, 4 + 9 * open));
		mix(30, oval(a, b - 30, 15 - 4 * open, 0.5 + 7 * open) * (open > 0.05 ? 1 : 0));
		if (who) mix(60, oval(a, b - 17, 17, 4, 0.3));
		return light;
	};
}
/** A mouth that says something, five times a second at most. */
const talks = (i) => Math.max(0, 0.45 + 0.35 * Math.sin(i * 1.05) + 0.3 * Math.sin(i * 0.43 + 1));
const talking = (i, at) => head({ ...at, open: talks(i) });
const room = pattern(17, 2.2);
const calm = (x, y) => 60 + 0.35 * room(x, y);

/**
 * Films in which a face is followed by its nose: `way(i)` is where the nose is. With `area` it is only in that part of the
 * picture, `[left, top, width, height]` in shares, as the camera of who plays over the game.
 */
export const faces = {
	"somebody talks and moves the head": {
		count: 150,
		pick: { i: 45 },
		way: (i) => ({ x: 70 * Math.sin(i / 24) + 9 * Math.sin(i / 5), y: 12 * Math.sin(i / 11) + 5 * Math.sin(i / 4), size: 1 + 0.08 * Math.sin(i / 31), turn: 6 * Math.sin(i / 17), aside: 0.8 * Math.sin(i / 21), seen: true }),
		scene: (i, at) => over(talking(i, at), calm),
		noise: 4,
	},
	"behind something, and elsewhere after it": {
		count: 180,
		pick: { i: 10 },
		way(i) {
			const x = i < 60 ? -150 + 0.3 * i : i < 105 ? -132 + 6.4 * (i - 60) : 156;
			return { x, y: 10 * Math.sin(i / 13), size: 1, turn: 0, aside: 0.4 * Math.sin(i / 15), seen: i < 48 || i > 132, hidden: i >= 60 && i <= 114 };
		},
		// A board comes from below, stands before all of it, and goes again.
		scene: (i, at) => over((x, y) => (y > 200 - 400 * eased(i, 45, 60) + 400 * eased(i, 115, 135) ? 40 + 0.5 * wall(x + 90, y) : null), talking(i, at), calm),
		noise: 4,
	},
	"a cut to a place without them, and back elsewhere": {
		count: 150,
		pick: { i: 0 },
		way: (i) => ({ ...(i < 95 ? { x: -110 + 0.2 * i, y: 0, size: 1 } : { x: 120, y: -20 + 0.2 * (i - 95), size: 1.18 }), turn: 0, aside: 0.3 * Math.sin(i / 14), seen: i < 50 || i >= 95, hidden: i >= 50 && i < 95 }),
		scene: (i, at) => (i >= 50 && i < 95 ? worlds[2] : over(talking(i, at), calm)),
		noise: 4,
	},
	"a cut, and they are elsewhere at once": {
		count: 120,
		pick: { i: 100 },
		way: (i) => ({ x: i < 60 ? -140 : 130, y: i < 60 ? 24 : -30, size: 1, turn: 0, aside: 0.4 * Math.sin(i / 12), seen: true }),
		scene: (i, at) => over(talking(i, at), i < 60 ? calm : (x, y) => calm(x + 400, y + 90)),
		noise: 4,
	},
	"somebody else beside them, who stays when they go": {
		count: 150,
		pick: { i: 5 },
		way: (i) => ({ x: -120 - 9 * Math.max(0, i - 60), y: 8 * Math.sin(i / 9), size: 1, turn: 0, aside: 0, seen: i < 64, hidden: i > 85 }),
		scene: (i, at) => over(talking(i, at), head({ x: 130 + 10 * Math.sin(i / 14), y: 6, open: talks(i + 9), who: 1 }), calm),
		noise: 4,
	},
	"the small camera of who plays, over a game": {
		count: 150,
		pick: { i: 60 },
		area: [0.75, 0.6, 0.25, 0.4],
		way: (i) => ({ x: 236 + 17 * Math.sin(i / 19), y: 112 + 7 * Math.sin(i / 11), size: 0.42, turn: 3 * Math.sin(i / 15), aside: 0.5 * Math.sin(i / 17), seen: true }),
		scene(i, at) {
			const camera = over(talking(i, at), calm);
			const game = over(head({ x: 40 * Math.sin(i / 8), y: 0, open: talks(i) }), seenFrom(wall, { x: 5 * i }));
			return (x, y) => (x >= 160 && y >= 36 ? camera(x, y) : game(x, y));
		},
		noise: 3,
	},
};

/** Light as in another place: brighter or darker, softer or harder. */
const lit = (light, times, add) => (x, y) => add + times * light(x, y);

/** The camera of the films that shake: a hand's slow way with a tremble on it. */
const held = (i, much = 1) => ({
	x: much * (14 * Math.sin(i / 11) + 4 * Math.sin(i * 0.9 + 1) + 1.5 * Math.sin(i * 2.1)),
	y: much * (9 * Math.sin(i / 8 + 2) + 3 * Math.cos(i * 1.1) + 1.2 * Math.sin(i * 1.9 + 2)),
	turn: much * (1.2 * Math.sin(i / 13) + 0.35 * Math.sin(i * 0.8)),
	size: 1 + 0.02 * Math.sin(i / 17) + 0.003 * Math.sin(i * 0.7),
});

/** Films whose camera shakes: `at(i)` is where the still world lies in the picture, about its middle. */
export const shaken = {
	"held by hand": { count: 90, at: (i) => held(i), scene: (i, at) => seenFrom(wall, at), noise: 4 },
	"held by hand, and somebody goes by who fills a quarter": {
		count: 90,
		at: (i) => held(i),
		scene: (i, at) => over(sign(board, 230, 280, { x: -330 + 7 * i, y: 40, turn: 3 * Math.sin(i / 4) }), seenFrom(wall, at)),
		noise: 4,
	},
	"it swings fast, turns and comes nearer": { count: 60, at: (i) => ({ x: 14 * i - 400, y: 60 * Math.sin(i / 15), turn: 0.5 * i, size: 1 + i / 150 }), scene: (i, at) => seenFrom(wall, at), noise: 4 },
	"a camera that stands still": { count: 45, at: () => ({ x: 0, y: 0, turn: 0, size: 1 }), scene: (i, at) => seenFrom(wall, at), noise: 6 },
	"a dark room": { count: 45, at: (i) => held(i, 0.6), scene: (i, at) => lit(seenFrom(wall, at), 0.25, 12), noise: 1.5 },
	"nothing but grey and noise": { count: 20, isPlain: true, at: () => ({ x: 0, y: 0, turn: 0, size: 1 }), scene: () => () => 60, noise: 2 },
};

/** Goes from 0 to 1 between two pictures, slowly at both ends. */
const eased = (i, from, to) => {
	const t = Math.max(0, Math.min(1, (i - from) / (to - from)));
	return t * t * (3 - 2 * t);
};
const still = () => ({ x: 0, y: 0, turn: 0, size: 1 });
/** A way that was wanted, and hands on it. */
const onto = (way, hand) => ({ x: way.x + hand.x, y: way.y + hand.y, turn: way.turn + hand.turn, size: way.size * hand.size });

/** Films to be kept steady: `wanted(i)` is the way the person meant to go, `at(i)` the way it went. It `turns` where that way itself gets faster and slower. */
export const steadied = {
	"held by hand": { count: 180, wanted: still, at: (i) => held(i) },
	walking: {
		count: 180,
		wanted: (i) => ({ x: 0, y: 0, turn: 0, size: 1 + i / 900 }),
		at: (i) => {
			// Two steps a second: down with each, aside and leaning with every other one.
			const step = (Math.PI * 2 * i) / 15;
			return onto({ x: 0, y: 0, turn: 0, size: 1 + i / 900 }, onto(held(i, 0.6), { x: 13 * Math.sin(step / 2), y: 9 * Math.cos(step) + 3 * Math.cos(2 * step + 1), turn: 0.8 * Math.sin(step / 2 + 0.4), size: 1 }));
		},
	},
	"a swing of 800 points in 2.5 seconds": {
		count: 210,
		turns: true,
		wanted: (i) => ({ ...still(), x: 400 - 800 * eased(i, 65, 140) }),
		at: (i) => onto({ ...still(), x: 400 - 800 * eased(i, 65, 140) }, held(i)),
	},
	"a camera that stands still": { count: 90, wanted: still, at: still },
};
for (const film of Object.values(steadied)) Object.assign(film, { scene: (i, at) => seenFrom(wall, at), noise: 4 });

/** Films in which somebody goes by before a wall, and `behind`, the wall alone. In the second one the hand trembles. */
const walks = (i) => sign(board, 150, 230, { x: -420 + 7 * i, y: 50, turn: 4 * Math.sin(i / 5) });
export const passed = {
	"somebody goes by before a camera that stands still": { count: 120, isSteady: true, at: still, scene: (i, at) => over(walks(i), seenFrom(wall, at)), noise: 4 },
	"somebody goes by before a camera held by hand": { count: 120, isSteady: false, at: (i) => held(i), scene: (i, at) => over(walks(i), seenFrom(wall, at)), noise: 4 },
};
export const behind = () => painted(W, H, wall);

/** How a picture with the world at `b` moved since the one with it at `a`, about its middle, in points, degrees and times. */
export function between(a, b) {
	const size = b.size / a.size;
	const turn = b.turn - a.turn;
	const [cos, sin] = [Math.cos((turn * Math.PI) / 180) * size, Math.sin((turn * Math.PI) / 180) * size];
	return { x: b.x - (a.x * cos - a.y * sin), y: b.y - (a.x * sin + a.y * cos), turn, scale: size };
}

const worlds = [21, 52, 83, 94, 135].map((seed, i) => pattern(seed, [1.4, 0.8, 2.2, 1, 1.7][i]));
const share = (i, from, to) => Math.max(0, Math.min(1, (i - from) / (to - from)));

/** One film with everything that happens in films. `cuts` and `slow` are the pictures at which another scene begins, or is half there. */
export const scenes = {
	count: 460,
	cuts: [40, 150, 215, 232],
	slow: [{ at: 285, lasts: 24 }, { at: 400, lasts: 30 }],
	what: [
		[0, "the camera swings"],
		[40, "cut"],
		[70, "two pictures of a flash"],
		[100, "a lamp goes on"],
		[120, "somebody large runs through"],
		[150, "cut to a darker place"],
		[180, "it trembles"],
		[215, "cut, and another one half a second later"],
		[273, "one scene becomes another in 0.8 seconds"],
		[330, "the camera turns and comes nearer"],
		[385, "through black in a second"],
	],
	scene(i) {
		if (i < 40) return seenFrom(worlds[0], { x: 16 * i, y: 0 });
		if (i < 150) {
			const here = lit(worlds[1], i < 100 ? 0.6 : 0.95, 10);
			if (i === 70 || i === 71) return () => 250;
			return i >= 120 && i < 140 ? over(sign(board, 200, 300, { x: -420 + 42 * (i - 120), y: 20 }), here) : here;
		}
		if (i < 215) return seenFrom(lit(worlds[2], 0.45, 8), i < 180 ? {} : held(i, 1.5));
		if (i < 232) return worlds[3];
		const [first, second] = [seenFrom(worlds[4], { x: 0.5 * i }), seenFrom(worlds[0], { x: 300 + 0.4 * i, y: 0, turn: i < 330 ? 0 : 0.6 * Math.min(40, i - 330), size: i < 330 ? 1 : 1 + Math.min(40, i - 330) / 120 })];
		if (i < 273) return first;
		if (i < 297) {
			const s = share(i, 273, 297);
			return (x, y) => first(x, y) * (1 - s) + second(x, y) * s;
		}
		if (i < 385) return second;
		if (i < 400) return lit(second, 1 - share(i, 385, 400), 0);
		return lit(worlds[2], share(i, 400, 415), 0);
	},
	noise: 4,
};

/** A dark room, a camera held by hand in it, a flash and a lamp that flickers; then the day outside, shaken harder, which fades to white. */
export const dim = {
	count: 260,
	cuts: [130],
	slow: [{ at: 235, lasts: 40 }],
	scene(i) {
		if (i === 60 || i === 61) return () => 240;
		if (i < 130) return seenFrom(lit(worlds[2], 0.2 + (i > 90 && i % 4 < 2 ? 0.05 : 0), 10), held(i, 0.8));
		const day = seenFrom(lit(worlds[1], 0.8, 20), held(i, 2));
		return i < 215 ? day : lit(day, 1 - share(i, 215, 255), 235 * share(i, 215, 255));
	},
	noise: 3,
};

/** The picture of a film, `times` as large as the world is drawn for. */
export function frameOf(film, i, times = 1) {
	const light = film.scene(i, (film.way ?? film.at)?.(i));
	return painted(W * times, H * times, times === 1 ? light : (x, y) => light(x / times, y / times), { noise: film.noise, seed: i + 1 });
}
