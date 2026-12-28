// The arithmetic of the masks, on made-up ones: node --test check/cutout
import assert from "node:assert/strict";
import { test } from "node:test";
import { onColours } from "../../web/cutout/edge.js";
import { areaOf, between, boxesIn, clean, isCutOff, laidOver, moved, onlyIn, partsOf, steady, viewOf, wholeView } from "../../web/cutout/shape.js";

const make = (width, height, value) => {
	const data = new Uint8Array(width * height);
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = value(x, y);
	return { data, width, height };
};
const box = (l, t, w, h) => (x, y) => (x >= l && x < l + w && y >= t && y < t + h ? 255 : 0);
const at = (mask, x, y) => mask.data[y * mask.width + x];

test("a cleaned mask is firm inside, soft at the edge, and has no dust and no pinholes", () => {
	const ramp = clean(make(400, 100, (x) => Math.min(255, x)));
	assert.equal(at(ramp, 20, 50), 0);
	assert.ok(Math.abs(at(ramp, 115, 50) - 128) < 3);
	assert.equal(at(ramp, 200, 50), 255);
	const body = box(200, 200, 500, 700);
	const dusty = clean(make(1024, 1024, (x, y) => {
		if (box(300, 300, 3, 3)(x, y) || box(400, 400, 6, 6)(x, y)) return 0;
		return body(x, y) || box(50, 50, 3, 3)(x, y) || box(800, 100, 40, 40)(x, y);
	}));
	assert.equal(at(dusty, 301, 301), 255, "a pinhole is closed");
	assert.equal(at(dusty, 403, 403), 0, "a gap between arm and body stays");
	assert.equal(at(dusty, 51, 51), 0, "dust goes");
	assert.equal(at(dusty, 810, 110), 255, "a hair ornament on its own stays");
	assert.equal(partsOf(dusty, (v) => v > 0).parts.length, 2);
	// What the picture's side cuts off is no hole.
	assert.equal(at(clean(make(200, 200, (x, y) => (x < 1 && y < 1 ? 0 : 255))), 0, 0), 0);
});

test("one frame that loses a part or shows a piece of the background is put right, and what moves is left alone", () => {
	const still = make(256, 256, box(80, 60, 90, 180));
	const gone = make(256, 256, () => 0);
	assert.ok(steady(still, gone, still));
	assert.equal(areaOf(gone), areaOf(still));
	const headless = make(256, 256, box(80, 120, 90, 120));
	assert.ok(steady(still, headless, still));
	assert.equal(areaOf(headless), areaOf(still));
	const flash = make(256, 256, (x, y) => box(80, 60, 90, 180)(x, y) || box(10, 10, 40, 40)(x, y));
	assert.ok(steady(still, flash, still));
	assert.equal(at(flash, 20, 20), 0);
	assert.equal(areaOf(flash), areaOf(still));
	// A ball thrown so fast that no two looks have it at one place, a hand that goes by, an edge that moves on.
	const thrown = [40, 120, 200].map((x) => make(256, 256, box(x, 100, 20, 20)));
	assert.equal(steady(...thrown), false);
	assert.equal(areaOf(thrown[1]), 400);
	const wave = [60, 90, 60].map((x) => make(256, 256, (px, py) => box(100, 60, 60, 180)(px, py) || box(x, 20, 20, 60)(px, py)));
	const own = areaOf(wave[1]);
	assert.equal(steady(...wave), false);
	assert.equal(areaOf(wave[1]), own);
	// Who leaves isn't put back, and who comes isn't taken away.
	const left = make(256, 256, () => 0);
	assert.equal(steady(still, left, make(256, 256, () => 0)), false);
	assert.equal(areaOf(left), 0);
	const came = make(256, 256, box(80, 60, 90, 180));
	assert.equal(steady(make(256, 256, () => 0), came, still), false);
});

test("a soft edge comes back with a part that was put right", () => {
	const soft = (x) => Math.max(0, Math.min(255, Math.round((100 - Math.hypot(x - 128, 0)) * 60)));
	const whole = make(256, 64, (x) => soft(x));
	const gone = make(256, 64, () => 0);
	steady(whole, gone, whole);
	assert.ok(at(gone, 128, 30) === 255 && at(gone, 227, 30) === at(whole, 227, 30) && at(whole, 227, 30) === 60);
});

const share = (left, top, width, height) => ({ left, top, width, height });

test("who is laid over a game is meant, and the characters of the game are not", () => {
	const corner = (i) => share(0.72 + 0.005 * (i % 3), 0.5, 0.28 - 0.005 * (i % 3), 0.5);
	const game = (i) => share(0.1 + 0.05 * i, 0.3, 0.1, 0.3);
	const looks = [...Array(8)].map((_, i) => (i % 2 ? [corner(i), game(i)] : [corner(i), game(i), share(0.4, 0.1, 0.05 + 0.01 * i, 0.1)]));
	const places = laidOver(looks);
	assert.equal(places.length, 1);
	assert.ok(places[0].left < 0.7 && places[0].left > 0.6 && places[0].top < 0.5 && places[0].top + places[0].height === 1);
	// A guest beside them, who came later.
	const guest = share(0, 0.6, 0.2, 0.4);
	assert.equal(laidOver(looks.map((boxes, i) => (i > 4 ? [...boxes, guest] : boxes))).length, 2);
	// Nobody else in the picture, nobody at its side, somebody who fills it, or one look only: everybody stays.
	assert.equal(laidOver(looks.map(([one]) => [one])), null);
	assert.equal(laidOver(looks.map((_, i) => [game(i), share(0.4, 0.2, 0.2, 0.5)])), null);
	assert.equal(laidOver(looks.map((_, i) => [share(0.1, 0, 0.8, 1), game(i)])), null);
	assert.equal(laidOver([looks[0]]), null);
	assert.equal(laidOver([[], [], []]), null);
});

test("only what lies in the places stays, also where a character of the game touches it", () => {
	const picture = { width: 200, height: 100 };
	const view = { left: 0, top: 0, width: 200, height: 100 };
	const mask = make(200, 100, (x, y) => box(140, 40, 60, 60)(x, y) || box(20, 20, 30, 30)(x, y) || box(100, 70, 40, 5)(x, y));
	onlyIn(mask, view, picture, [share(0.65, 0.3, 0.35, 0.7)]);
	assert.ok(at(mask, 150, 50) === 255 && at(mask, 30, 30) === 0 && at(mask, 110, 72) === 0);
});

test("the model looks closely at a small character, and at the whole picture for a large one", () => {
	const picture = { width: 1920, height: 1080 };
	assert.deepEqual(wholeView(picture), { left: 0, top: -420, width: 1920, height: 1920 });
	const close = viewOf([share(0.8, 0.6, 0.2, 0.4)], picture);
	assert.equal(close.width, Math.ceil(1.36 * 432));
	// In the corner it stays in the picture, and holds all of the box.
	assert.ok(close.left + close.width === 1920 && close.top + close.height === 1080 && close.left <= 0.8 * 1920 && close.top <= 0.6 * 1080);
	assert.deepEqual(viewOf([share(0.1, 0, 0.7, 1)], picture), wholeView(picture));
	assert.equal(viewOf([], picture), null);
	const tall = viewOf([share(0.3, 0.3, 0.4, 0.4)], { width: 1080, height: 1920 });
	assert.ok(tall.width > 1000 && tall.top > 0);
});

test("a view that cuts somebody off is known, but not where the picture itself ends", () => {
	const picture = { width: 1920, height: 1080 };
	const view = { left: 1300, top: 460, width: 620, height: 620 };
	assert.equal(isCutOff(make(1024, 1024, box(200, 300, 500, 724)), view, picture), false);
	assert.equal(isCutOff(make(1024, 1024, box(0, 300, 500, 100)), view, picture), true);
	assert.equal(isCutOff(make(1024, 1024, box(400, 300, 624, 724)), view, picture), false);
});

test("boxes in a view are shares of the whole picture", () => {
	const picture = { width: 1000, height: 500 };
	const [one, ...more] = boxesIn(make(100, 100, (x, y) => box(50, 50, 50, 40)(x, y) || box(3, 3, 2, 2)(x, y)), { left: 500, top: 0, width: 500, height: 500 }, picture);
	assert.deepEqual([one.left, one.top, one.width, one.height].map((v) => Math.round(v * 1000)), [750, 500, 250, 400]);
	assert.equal(more.length, 0);
});

test("a mask in another view lies at the same place of the picture", () => {
	const from = { left: 100, top: 100, width: 400, height: 400 };
	const to = { left: 200, top: 150, width: 200, height: 200 };
	const mask = make(200, 200, box(100, 50, 40, 60));
	const there = moved(mask, from, to);
	// Pixels 100 to 140 of the first are 300 to 380 of the picture: 100 to 180 of the second.
	assert.ok(at(there, 104, 60) === 255 && at(there, 174, 60) === 255 && at(there, 96, 60) === 0 && at(there, 184, 60) === 0);
	assert.ok(at(there, 140, 54) === 255 && at(there, 140, 46) === 0);
});

/** A disc of one colour before stripes, and its rough shape from blocks. */
function disc({ size = 480, radius = 150, block = 12, blur = 0, back = (x) => (Math.floor(x / 14) % 2 ? [40, 60, 90] : [230, 220, 90]) } = {}) {
	const front = [200, 40, 50];
	const colours = new Uint8ClampedArray(size * size * 4);
	const cover = (x, y) => {
		const off = radius - Math.hypot(x - size / 2, y - size / 2);
		return Math.max(0, Math.min(1, blur ? 0.5 + off / blur : off + 0.5));
	};
	const truth = new Uint8Array(size * size);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			const share = cover(x, y);
			truth[y * size + x] = Math.round(255 * share);
			const behind = back(x, y);
			for (let k = 0; k < 3; k++) colours[4 * (y * size + x) + k] = front[k] * share + behind[k] * (1 - share);
		}
	// Between the middles of the blocks it is even, as a mask the model gives and that is made larger.
	const cells = Math.ceil(size / block);
	const cell = (cx, cy) => {
		const [a, b] = [Math.max(0, Math.min(cells - 1, cx)), Math.max(0, Math.min(cells - 1, cy))];
		return cover((a + 0.5) * block, (b + 0.5) * block) > 0.5 ? 1 : 0;
	};
	const rough = make(size, size, (x, y) => {
		const [u, v] = [(x + 0.5) / block - 0.5, (y + 0.5) / block - 0.5];
		const [l, t] = [Math.floor(u), Math.floor(v)];
		const [p, q] = [u - l, v - t];
		return Math.round(255 * ((cell(l, t) * (1 - p) + cell(l + 1, t) * p) * (1 - q) + (cell(l, t + 1) * (1 - p) + cell(l + 1, t + 1) * p) * q));
	});
	return { colours, truth: { data: truth, width: size, height: size }, rough };
}

const wrong = (mask, truth) => {
	let sum = 0;
	for (let i = 0; i < mask.data.length; i++) sum += Math.abs(mask.data[i] - truth.data[i]) / 255;
	return sum;
};

test("a rough edge goes to where the colours change: under a third of a pixel off, all around", () => {
	const { colours, truth, rough } = disc();
	const around = 2 * Math.PI * 150;
	const fine = onColours(rough, colours, 18);
	assert.ok(wrong(rough, truth) / around > 1.5, `rough: ${wrong(rough, truth) / around}`);
	assert.ok(wrong(fine, truth) / around < 0.34, `fine: ${wrong(fine, truth) / around}`);
	assert.ok(at(fine, 240, 240) === 255 && at(fine, 5, 5) === 0);
});

test("where nothing changes its colour the rough edge stays about where it was", () => {
	const { truth, rough } = disc();
	const plain = new Uint8ClampedArray(480 * 480 * 4).fill(120);
	assert.ok(wrong(onColours(rough, plain, 18), truth) < 1.4 * wrong(rough, truth));
});

test("the edge of a blurred picture stays soft", () => {
	const soft = [1, 8, 16, 24].map((blur) => {
		const fine = onColours(disc({ blur, back: () => [40, 60, 90] }).rough, disc({ blur, back: () => [40, 60, 90] }).colours, 18);
		return [...Array(60)].map((_, i) => at(fine, 360 + i, 240)).filter((v) => v > 5 && v < 250);
	});
	assert.ok(soft[0].length <= 3 && soft[1].length >= 2 && soft[2].length > soft[1].length && soft[3].length > soft[2].length, soft.join(" | "));
});

test("between two looks an edge is where it would be, and a soft edge that stays is soft", () => {
	const soft = (left) => make(128, 128, (x, y) => (y < 20 || y > 100 ? 0 : Math.max(0, Math.min(255, 255 * Math.min((x - left) / 4, (left + 60 - x) / 4)))));
	const width = (mask, row = 60) => mask.data.subarray(row * 128, (row + 1) * 128).reduce((sum, v) => sum + v, 0) / 255;
	const middle = (mask, row = 60) => mask.data.subarray(row * 128, (row + 1) * 128).reduce((sum, v, x) => sum + v * x, 0) / 255 / width(mask, row);
	const rim = (mask, row = 60) => mask.data.subarray(row * 128, (row + 1) * 128).filter((v) => v > 20 && v < 235).length;
	for (const by of [0, 1, 3, 9, 24]) {
		const mask = between(soft(20), soft(20 + by), 0.5);
		assert.ok(Math.abs(middle(mask) - middle(soft(20)) - by / 2) < 0.1, `${by} further: ${middle(mask)}`);
		assert.ok(Math.abs(width(mask) - width(soft(20))) < 1, `${by} further: ${width(mask)} wide`);
		assert.ok(rim(mask) <= rim(soft(20)) + 4, `${by} further: a rim of ${rim(mask)}`);
	}
	assert.deepEqual(between(soft(20), soft(20), 0.5).data, soft(20).data);
	// One that is not there at all in the other look.
	assert.ok(between(soft(20), make(128, 128, () => 0), 0.5).data.every((v) => v <= 128));
});
