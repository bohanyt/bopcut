import { expect, test } from "bun:test";
import { cleanPlate, momentsFor, pictureBytes, plateStretches, readMomentsArgs, withSurroundings } from "./clean-plate";

const picture = { width: 320, height: 180 };
const area = { x: 100, y: 40, width: 80, height: 60 };
const part = withSurroundings(area, picture);

/** A moment of the part: `of` gives the brightness at a place of the whole picture; its colours are 128 but for `blue`. */
const moment = (of: (x: number, y: number) => number, blue = 128, from = part) => {
	const bytes = new Uint8Array(pictureBytes(from)).fill(128);
	for (let y = 0; y < from.height; y++) for (let x = 0; x < from.width; x++) bytes[y * from.width + x] = of(from.x + x, from.y + y);
	bytes.fill(blue, from.width * from.height, from.width * from.height * 1.25);
	return bytes;
};
const wall = (x: number, y: number) => 60 + (x % 50) + (y % 30);
/** Nine moments in which something dark, 30 pixels wide, walks to the right through the area. */
const walk = Array.from({ length: 9 }, (_, i) => moment((x, y) => (x >= 90 + i * 10 && x < 120 + i * 10 && y > 50 && y < 90 ? 10 : wall(x, y))));
const brightness = (plate: Uint8Array, x: number, y: number) => plate[(y - area.y) * area.width + x - area.x];
const opacity = (plate: Uint8Array, x: number, y: number) => plate[pictureBytes(area) + (y - area.y) * area.width + x - area.x];
const every = (count: number) => Array.from({ length: count }, () => true);

test("what walks through the area is gone, and the colours come with it", async () => {
	const { plate, steady, used } = await cleanPlate({ pictures: walk, inside: every(9), part, area, picture });
	expect([steady, used, plate.length]).toEqual([true, 9, 80 * 60 * 2.5]);
	for (let y = area.y; y < area.y + area.height; y++) for (let x = area.x; x < area.x + area.width; x++) {
		if (brightness(plate, x, y) !== wall(x, y)) throw new Error(`${x},${y}: ${brightness(plate, x, y)}, not ${wall(x, y)}`);
	}
	const coloured = await cleanPlate({ pictures: walk.map((_, i) => moment(wall, i < 3 ? 200 : 90)), inside: every(9), part, area, picture });
	expect([coloured.plate[80 * 60], coloured.plate[80 * 60 * 1.25]]).toEqual([90, 128]);
});

test("the grain of the recording goes, without what passed pulling the brightness its way", async () => {
	// Brighter and darker by 6 in turns, and at three of the eleven moments something dark stands there.
	const pictures = Array.from({ length: 11 }, (_, i) => moment((x, y) => (i < 3 && x > 120 && x < 160 ? 12 : 100 + (i % 2 ? 6 : -6) * ((x + y) % 2 ? 1 : -1))));
	const { plate, steady } = await cleanPlate({ pictures, inside: every(11), part, area, picture });
	expect(steady).toBe(true);
	for (const x of [110, 111, 140, 141]) expect(Math.abs(brightness(plate, x, 70) - 100)).toBeLessThanOrEqual(1);
});

test("its edges are soft, but not where the picture ends", async () => {
	const { plate } = await cleanPlate({ pictures: walk, inside: every(9), part, area, picture });
	const left = [0, 1, 2, 3, 4].map((x) => opacity(plate, area.x + x, 70));
	expect(left).toEqual([64, 128, 191, 255, 255]);
	expect([opacity(plate, 140, 40), opacity(plate, 140, 70), opacity(plate, 179, 70), opacity(plate, 140, 99)]).toEqual([64, 255, 64, 64]);
	const corner = { x: 0, y: 120, width: 80, height: 60 }, around = withSurroundings(corner, picture);
	const ends = await cleanPlate({ pictures: every(5).map(() => moment(wall, 128, around)), inside: every(5), part: around, area: corner, picture });
	const at = (x: number, y: number) => ends.plate[pictureBytes(corner) + y * corner.width + x];
	expect([at(0, 30), at(0, 59), at(79, 30), at(30, 0)]).toEqual([255, 255, 64, 64]);
});

test("moments of another shot around the range do not count", async () => {
	const other = Array.from({ length: 12 }, () => moment((x, y) => 250 - wall(x, y)));
	const { plate, used } = await cleanPlate({ pictures: [...other, ...walk], inside: [...other.map(() => false), ...every(9)], part, area, picture });
	expect(used).toBe(9);
	expect(brightness(plate, 140, 70)).toBe(wall(140, 70));
});

test("a picture that moves around the area means the camera does; grain does not", async () => {
	const steady = async (pictures: Uint8Array[]) => (await cleanPlate({ pictures, inside: every(pictures.length), part, area, picture })).steady;
	const edges = (x: number, y: number) => ((x >> 4) + (y >> 4)) % 2 ? 180 : 60;
	expect(await steady(Array.from({ length: 9 }, (_, i) => moment((x, y) => edges(x + i * 7, y))))).toBe(false);
	expect(await steady(Array.from({ length: 9 }, (_, i) => moment((x, y) => edges(x, y) + ((x * 7 + y * 13 + i * 5) % 9) - 4)))).toBe(true);
});

test("the surroundings stay inside the picture, at even places", () => {
	expect(part).toEqual({ x: 84, y: 24, width: 112, height: 92 });
	expect(withSurroundings({ x: 0, y: 100, width: 320, height: 80 }, picture)).toEqual({ x: 0, y: 84, width: 320, height: 96 });
});

test("a large area is looked at with fewer moments, always an odd number", () => {
	expect(momentsFor({ width: 400, height: 400 })).toBe(25);
	expect(momentsFor({ width: 3840, height: 2160 })).toBe(15);
	expect(momentsFor({ width: 7680, height: 4320 })).toBe(7);
});

test("a short range is also looked at before and after it, a long one or an unknown length only inside", () => {
	expect(plateStretches({ start: 20, end: 22, length: 60, count: 25 })).toEqual([
		{ from: 8, to: 20, count: 8, inside: false }, { from: 20, to: 22, count: 9, inside: true }, { from: 22, to: 34, count: 8, inside: false },
	]);
	expect(plateStretches({ start: 0, end: 30, length: 30, count: 25 })).toEqual([{ from: 0, to: 30, count: 25, inside: true }]);
	expect(plateStretches({ start: 5, end: 8, length: null, count: 25 })).toEqual([{ from: 5, to: 8, count: 25, inside: true }]);
	const long = plateStretches({ start: 100, end: 400, length: 1000, count: 25 });
	expect(long.find(({ inside }) => inside)!.count).toBeGreaterThan(20);
	expect(long.reduce((sum, { count }) => sum + count, 0)).toBe(25);
});

test("moments near each other are read in one go, those far apart each at its nearest key frame", () => {
	const args = readMomentsArgs({
		file: "a.mp4", filter: "crop=4:4:0:0", out: (index) => `out-${index}`,
		stretches: [{ from: 1, to: 3, count: 10, inside: true }, { from: 3, to: 103, count: 2, inside: false }],
	});
	expect(args.join(" ")).toBe("-ss 1.000 -t 2.000 -i a.mp4 -noaccurate_seek -threads 1 -ss 28.000 -i a.mp4 -noaccurate_seek -threads 1 -ss 78.000 -i a.mp4 -filter_complex " +
		"[0:v:0]fps=5.00000,crop=4:4:0:0[s0];[1:v:0]trim=end_frame=1,setpts=PTS-STARTPTS,crop=4:4:0:0[m1_0];[2:v:0]trim=end_frame=1,setpts=PTS-STARTPTS,crop=4:4:0:0[m1_1];[m1_0][m1_1]concat=n=2:v=1:a=0[s1] " +
		"-map [s0] -fps_mode passthrough -f rawvideo -y out-0 -map [s1] -fps_mode passthrough -f rawvideo -y out-1");
});
