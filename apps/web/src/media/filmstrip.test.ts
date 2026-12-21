import { describe, expect, test } from "bun:test";
import { Filmstrips, roundMoment, type Stretch } from "./filmstrip";
import { momentToRead } from "./filmstrip-read";

const image = () => {
	const picture = { closed: false, close() { picture.closed = true; } };
	return picture as unknown as ImageBitmap & { closed: boolean };
};

/** The tiles in view, `count` of them, `span` seconds of the recording each, from `from` seconds on. */
const tiles = (from: number, count: number, span: number): Stretch[] =>
	Array.from({ length: count }, (_, index) => ({ from: from + index * span, to: from + (index + 1) * span }));

/** Reads what is not there yet, as the timeline does, and counts it. */
function decoder(strips: Filmstrips, file: object) {
	const read: number[] = [];
	return {
		read,
		show(stretches: Stretch[]) {
			for (const stretch of stretches) {
				if (strips.find(file, stretch)) continue;
				const moment = roundMoment(stretch);
				read.push(moment);
				strips.add(file, { from: moment, to: moment + 1 / 30, image: image() });
			}
		},
	};
}

describe("the round moment of a stretch", () => {
	test("is inside it, and is the same for a wider stretch around it", () => {
		expect(roundMoment({ from: 0, to: 3 })).toBe(0);
		expect(roundMoment({ from: 63.3, to: 67.3 })).toBe(64);
		expect(roundMoment({ from: 62, to: 70 })).toBe(64);
		expect(roundMoment({ from: 64.1, to: 64.6 })).toBe(64.5);
		expect(roundMoment({ from: 3599.98, to: 3600.01 })).toBe(3600);
		for (const stretch of tiles(12.34, 200, 0.37)) {
			const moment = roundMoment(stretch);
			expect(moment).toBeGreaterThanOrEqual(stretch.from);
			expect(moment).toBeLessThan(stretch.to);
		}
	});

	test("of an empty stretch is where it begins", () => {
		expect(roundMoment({ from: 5.3, to: 5.3 })).toBe(5.3);
	});
});

describe("the pictures of a recording", () => {
	test("ten pieces of a ten-minute recording begin with ten different pictures", () => {
		const strips = new Filmstrips();
		const file = {};
		const pieces = tiles(0, 10, 60).map(({ from }) => ({ from, to: from + 4 }));
		decoder(strips, file).show(pieces);
		expect(new Set(pieces.map((stretch) => strips.find(file, stretch)?.image)).size).toBe(10);
	});

	test("an hour scrolled through and back is read once", () => {
		const strips = new Filmstrips();
		const file = {};
		const view = decoder(strips, file);
		const places = Array.from({ length: 120 }, (_, index) => index * 30);
		for (const from of places) view.show(tiles(from, 25, 6));
		const once = view.read.length;
		expect(once).toBeGreaterThanOrEqual(600);
		expect(new Set(view.read).size).toBe(once);
		for (const from of places.toReversed()) view.show(tiles(from, 25, 6));
		expect(view.read.length).toBe(once);
	});

	test("zooming out reads nothing new where a tile holds one that was read", () => {
		const strips = new Filmstrips();
		const file = {};
		const view = decoder(strips, file);
		view.show(tiles(0, 25, 3));
		const near = view.read.length;
		view.show(tiles(0, 12, 6));
		expect(view.read.length).toBe(near);
	});

	test("a cut on a frame's end does not show the frame before it", () => {
		const strips = new Filmstrips();
		const file = {};
		strips.add(file, { from: 9.96, to: 10, image: image() });
		expect(strips.find(file, { from: 10, to: 12 })).toBeUndefined();
		// A frame the recording still shows at the cut is the clip's own.
		strips.add(file, { from: 9.98, to: 10.5, image: image() });
		expect(strips.find(file, { from: 10, to: 12 })?.from).toBe(9.98);
	});

	test("a stretch that cannot be read is not asked for again, and shows a picture near it", () => {
		const strips = new Filmstrips();
		const file = {};
		const near = image();
		strips.add(file, { from: 100, to: 104, image: null });
		strips.add(file, { from: 96, to: 96.03, image: near });
		expect(strips.find(file, { from: 100, to: 104 })?.image).toBeNull();
		expect(strips.near(file, { from: 100, to: 104 })).toBe(near);
		expect(strips.near(file, { from: 300, to: 304 })).toBeNull();
		// One read inside it later is taken before the empty one.
		const inside = image();
		strips.add(file, { from: 102, to: 102.03, image: inside });
		expect(strips.find(file, { from: 100, to: 104 })?.image).toBe(inside);
	});

	test("the ones not shown for longest make room, and those in view stay", () => {
		const strips = new Filmstrips(30);
		const file = {};
		const view = decoder(strips, file);
		const first = tiles(0, 10, 4);
		view.show(first);
		const [kept] = first.map((stretch) => strips.find(file, stretch)?.image as ReturnType<typeof image>);
		view.show(tiles(100, 10, 4));
		const gone = tiles(100, 10, 4).map((stretch) => strips.find(file, stretch)?.image as ReturnType<typeof image>);
		view.show(first);
		view.show(tiles(200, 12, 4));
		expect(kept.closed).toBe(false);
		expect(gone.filter(({ closed }) => closed)).toHaveLength(2);
		const before = view.read.length;
		view.show(first);
		expect(view.read.length).toBe(before);
	});

	test("each file has its own, and its clips hear of a new one", () => {
		const strips = new Filmstrips();
		const [one, other] = [{}, {}];
		let heard = 0;
		const stop = strips.watch(one, () => heard++);
		strips.add(one, { from: 1, to: 2, image: image() });
		strips.add(other, { from: 5, to: 6, image: image() });
		expect(heard).toBe(1);
		expect(strips.find(one, { from: 5, to: 6 })).toBeUndefined();
		stop();
		strips.add(one, { from: 3, to: 4, image: image() });
		expect(heard).toBe(1);
	});
});

describe("the moment read from a recording", () => {
	const keysEvery = (seconds: number, start = 0) => ({
		getKeyPacket: async (time: number) => time < start ? null : { timestamp: start + Math.floor((time - start) / seconds) * seconds },
	});

	test("is a key frame's when the stretch has one", async () => {
		expect(await momentToRead(keysEvery(5), { from: 61, to: 75 })).toBe(70);
		expect(await momentToRead(keysEvery(5, 0.4), { from: 0, to: 4 })).toBe(0.4);
	});

	test("is the round one, decoded up to, when the stretch lies between two key frames", async () => {
		expect(await momentToRead(keysEvery(5), { from: 61, to: 63 })).toBe(62);
	});

	test("is none when the last key frame is too long ago", async () => {
		expect(await momentToRead(keysEvery(600), { from: 61, to: 63 })).toBeNull();
	});
});
