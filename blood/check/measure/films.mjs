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

/** The picture of a film, `times` as large as the world is drawn for. */
export function frameOf(film, i, times = 1) {
	const light = film.scene(i, (film.way ?? film.at)?.(i));
	return painted(W * times, H * times, times === 1 ? light : (x, y) => light(x / times, y / times), { noise: film.noise, seed: i + 1 });
}
