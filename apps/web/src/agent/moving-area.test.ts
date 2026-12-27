import { expect, test } from "bun:test";
import type { GraySource } from "@/reframe/track-through";
import { followArea, movingFilter, wayExpression } from "./moving-area";

const picture = { width: 320, height: 180 };
const size = { width: 40, height: 30 };
/** A video of a patterned sign whose top left corner is at `corner(time)`, before a softly shaded wall. */
const video = (corner: (time: number) => { x: number; y: number }): GraySource => ({
	async *frames(times) {
		for (const time of times) {
			const { x: left, y: top } = corner(time), data = new Uint8Array(picture.width * picture.height);
			for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) {
				const u = Math.floor(x - left), v = Math.floor(y - top);
				const sign = u >= 0 && u < size.width && v >= 0 && v < size.height;
				data[y * picture.width + x] = sign ? ((u * 7 + v * 13 + ((u >> 2) * (v >> 2) * 29)) % 200) + 30 : 90 + Math.round(x / 8 + y / 12);
			}
			yield { time, ...picture, data };
		}
	},
	close() {},
});
const follow = (corner: (time: number) => { x: number; y: number }, { at = 1, start = 0, end = 2 } = {}) => {
	const { x, y } = corner(at);
	return followArea({ file: "sign.mp4", picture, area: { x, y, ...size }, at, start, end, signal: new AbortController().signal, source: video(corner) });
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
	expect(found.away[0].to).toBe(2);
	expect(found.lost).toBe(0);
	// While part of it is out, delogo has nothing to fill from on that side: it is blurred there.
	const filter = movingFilter(found, "delogo");
	expect(filter).toMatch(/^delogo=.*:enable='not\(.*\)',split\[whole\]\[part\].*gblur=.*:enable='\(.*\)\*not\(.*\)'$/);
	expect(movingFilter(found, "pixelate")).not.toContain("delogo");
	const enable = /:enable='([^']+)'$/.exec(movingFilter(found, "blur"))![1];
	expect([0.5, 1.2, 1.7].map((time) => worth(enable, time))).toEqual([1, 1, 0]);
}, 30_000);

test("an area with nothing in it to know it by cannot be followed", async () => {
	const wall = { x: 20, y: 20, width: 60, height: 40 };
	expect(await followArea({ file: "wall.mp4", picture, area: wall, at: 0, start: 0, end: 1, signal: new AbortController().signal, source: video(() => ({ x: 240, y: 120 })) })).toBeNull();
}, 30_000);

test("a way of a hundred turns stays a short expression that is quick to work out", () => {
	const way = Array.from({ length: 100 }, (_, index) => ({ time: index / 10, x: (index * 37) % 200, y: 0 }));
	const expression = wayExpression(way, "x", 0, 300);
	expect(expression.length).toBeLessThan(5000);
	for (const { time, x } of way) expect(Math.abs(worth(expression, time) - x)).toBeLessThanOrEqual(1);
});
