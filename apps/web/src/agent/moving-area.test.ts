import { expect, test } from "bun:test";
import type { GraySource } from "@/reframe/track-through";
import type { RemoveFill } from "@/editing/remove-area-fill";
import { followArea, type MovingArea, movingFilter, wayExpression } from "./moving-area";

const picture = { width: 320, height: 180 };
const size = { width: 40, height: 30 };
/** A video of a patterned sign whose top left corner is at `corner(time)`, before a softly shaded wall. */
const video = (corner: (time: number) => { x: number; y: number }, { width, height } = size): GraySource => ({
	async *frames(times) {
		for (const time of times) {
			const { x: left, y: top } = corner(time), data = new Uint8Array(picture.width * picture.height);
			for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) {
				const u = Math.floor(x - left), v = Math.floor(y - top);
				const sign = u >= 0 && u < width && v >= 0 && v < height;
				data[y * picture.width + x] = sign ? ((u * 7 + v * 13 + ((u >> 2) * (v >> 2) * 29)) % 200) + 30 : 90 + Math.round(x / 8 + y / 12);
			}
			yield { time, ...picture, data };
		}
	},
	close() {},
});
const follow = (corner: (time: number) => { x: number; y: number }, { at = 1, start = 0, end = 2, fill = "delogo" as RemoveFill, area = size } = {}) => {
	const { x, y } = corner(at);
	return followArea({ file: "sign.mp4", picture, area: { x, y, ...area }, fill, at, start, end, signal: new AbortController().signal, source: video(corner, area) });
};
/** What FFmpeg works out for an expression at `t`. */
const worth = (expression: string, t: number): number => new Function("t", "iff", "lt", "gte", "not", "clip", "round", `return ${expression.replaceAll("if(", "iff(")}`)(
	t, (when: number, a: number, b: number) => (when ? a : b), (a: number, b: number) => +(a < b), (a: number, b: number) => +(a >= b), (a: number) => +!a,
	(value: number, least: number, most: number) => Math.min(most, Math.max(least, value)), Math.round);

test("the cover goes along with what is in the area, before and after the moment it was drawn", async () => {
	const corner = (time: number) => ({ x: 60 + 70 * time, y: 70 + 20 * Math.sin(time * 3) });
	const found = (await follow(corner))!;
	expect(found).toMatchObject({ away: [], lost: 0 });
	const [x, y] = (["x", "y"] as const).map((side) => wayExpression(found.way, side, 0, picture[side === "x" ? "width" : "height"]));
	for (let time = 0; time < 2; time += 1 / 30) {
		const sign = corner(time), left = worth(x, time), top = worth(y, time);
		expect(left % 2).toBe(0);
		// All of the sign is under the cover, and little else.
		expect(left).toBeLessThanOrEqual(sign.x + 1);
		expect(left + found.width).toBeGreaterThanOrEqual(sign.x + size.width - 1);
		expect(top).toBeLessThanOrEqual(sign.y + 1);
		expect(top + found.height).toBeGreaterThanOrEqual(sign.y + size.height - 1);
	}
	expect(found.width).toBeLessThanOrEqual(size.width + 10);
}, 30_000);

test("what slides out of the picture is covered until all of it is out, and nothing after that", async () => {
	const found = (await follow((time) => ({ x: 150 + 120 * time, y: 60 }), { at: 0 }))!;
	// Out at (320 - 150) / 120 = 1.42 s.
	expect(found.away).toHaveLength(1);
	expect(found.away[0].from).toBeGreaterThan(1.33);
	expect(found.away[0].from).toBeLessThan(1.55);
	expect(found.away[0].to).toBe(Number.POSITIVE_INFINITY);
	expect(found.lost).toBe(0);
	// While part of it is out, delogo has nothing to fill from on that side: it is blurred there.
	const filter = movingFilter(found, "delogo");
	expect(filter).toMatch(/^delogo=.*:enable='not\(.*\)',split\[whole\]\[part\].*gblur=.*:enable='\(.*\)\*not\(.*\)'$/);
	const [line, blur] = [...filter.matchAll(/:enable='([^']+)'/g)].map((match) => match[1]);
	expect([0.5, 1.3, 1.7, 2].map((time) => [worth(line, time), worth(blur, time)])).toEqual([[1, 0], [0, 1], [0, 0], [0, 0]]);
	expect(movingFilter(found, "pixelate")).not.toContain("delogo");
	const enable = /:enable='([^']+)'$/.exec(movingFilter(found, "blur"))![1];
	// Also on a last frame a little after the end of the range.
	expect([0.5, 1.2, 1.7, 2, 2.01].map((time) => worth(enable, time))).toEqual([1, 1, 0, 0, 0]);
}, 30_000);

/** Where the cover is at `time`, and whether it is on. */
const coverAt = (found: MovingArea, time: number) => {
	const on = /:enable='([^']+)'$/.exec(movingFilter(found, "blur"))?.[1];
	return { x: worth(wayExpression(found.way, "x", 0, picture.width - found.width), time), on: on ? worth(on, time) === 1 : true };
};

test("something small is covered up to the edge of the picture, and again when it comes back in", async () => {
	// Out at 1.17 s, back in from 2.17 s on.
	const corner = (time: number) => ({ x: time < 1.67 ? 180 + 120 * time : 580.8 - 120 * time, y: 60 });
	const small = { width: 16, height: 14 };
	const found = (await follow(corner, { at: 0, end: 3.5, fill: "blur", area: small }))!;
	expect([found.lost, found.away.length]).toEqual([0, 1]);
	for (let time = 0; time < 3.5; time += 1 / 30) {
		const { x } = corner(time), cover = coverAt(found, time);
		if (x > picture.width + 4) { expect(cover.on).toBe(false); continue; }
		if (x > picture.width - 4) continue;
		expect(cover.on).toBe(true);
		expect(cover.x).toBeLessThanOrEqual(x + 2);
		expect(Math.min(picture.width, cover.x + found.width)).toBeGreaterThanOrEqual(Math.min(picture.width, x + small.width) - 2);
	}
}, 30_000);

test("what comes back in and stands still at once is covered again", async () => {
	const corner = (time: number) => ({ x: time < 1.17 ? 180 + 120 * time : time < 1.6 ? 330 : 286, y: 60 });
	const found = (await follow(corner, { at: 0, end: 2.5, fill: "blur", area: { width: 24, height: 20 } }))!;
	for (const time of [1.65, 2, 2.4]) {
		expect(coverAt(found, time).on).toBe(true);
		expect(Math.abs(coverAt(found, time).x + found.width / 2 - 298)).toBeLessThan(4);
	}
}, 30_000);

test("drawn on the last picture of the range, just as it comes in, it is covered there", async () => {
	const found = (await follow((time) => ({ x: time < 1.99 ? -60 : 100, y: 60 }), { at: 2, fill: "blur" }))!;
	expect(found.away.every(({ to }) => to <= 2)).toBe(true);
	expect(coverAt(found, 2).on).toBe(true);
}, 30_000);

test("before the file's first picture there is nothing to miss", async () => {
	const at = { file: "sign.mp4", picture, fill: "blur" as const, at: 1.5, start: 0, end: 2, area: { x: 60, y: 70, ...size }, signal: new AbortController().signal };
	const late = (): GraySource => { const all = video(() => ({ x: 60, y: 70 })); return { ...all, async *frames(times) { for await (const frame of all.frames(times)) yield frame.time < 1 ? { ...frame, data: new Uint8Array(frame.data.length) } : frame; } }; };
	expect((await followArea({ ...at, begins: 1, source: late() }))!.lost).toBe(0);
	expect((await followArea({ ...at, source: late() }))!.lost).toBe(1);
}, 30_000);

test("what stops at the edge of the picture stays covered", async () => {
	const corner = (time: number) => ({ x: Math.min(286, 180 + 120 * time), y: 60 });
	const found = (await follow(corner, { at: 0, fill: "blur" }))!;
	expect(found).toMatchObject({ away: [], lost: 0 });
	expect(coverAt(found, 1.9).x + found.width).toBe(picture.width);
}, 30_000);

test("a cover over the whole width of the picture keeps it; only delogo needs pixels beside it", async () => {
	const across = { x: 0, y: 60, width: 320, height: 40 };
	const widths = await Promise.all((["blur", "delogo"] as const).map(async (fill) =>
		(await followArea({ file: "sign.mp4", picture, area: across, fill, at: 0, start: 0, end: 0.2, signal: new AbortController().signal, source: video(() => ({ x: 140, y: 65 })) }))!.width));
	expect(widths).toEqual([320, 316]);
}, 30_000);

test("the longest way, in and out of the picture all the time, fits in a Windows command line", async () => {
	const corner = (time: number) => ({ x: 292 + 36 * Math.sin(time * 5), y: 60 + 40 * Math.sin(time * 7.3) });
	const found = (await follow(corner, { at: 0, end: 60 }))!;
	expect(found.way.length).toBeLessThanOrEqual(80);
	expect(found.over.length).toBeLessThanOrEqual(20);
	expect(movingFilter(found, "delogo").length).toBeLessThan(27_000);
}, 60_000);

test("an area with nothing in it to know it by cannot be followed", async () => {
	const wall = { x: 20, y: 20, width: 60, height: 40 };
	expect(await followArea({ file: "wall.mp4", picture, area: wall, fill: "blur", at: 0, start: 0, end: 1, signal: new AbortController().signal, source: video(() => ({ x: 240, y: 120 })) })).toBeNull();
}, 30_000);

test("a way of a hundred turns stays a short expression that is quick to work out", () => {
	const way = Array.from({ length: 100 }, (_, index) => ({ time: index / 10, x: (index * 37) % 200, y: 0 }));
	const expression = wayExpression(way, "x", 0, 300);
	expect(expression.length).toBeLessThan(5000);
	for (const { time, x } of way) expect(Math.abs(worth(expression, time) - x)).toBeLessThanOrEqual(1);
});
