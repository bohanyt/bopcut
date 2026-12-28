import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas, type Canvas, loadImage, type SKRSContext2D } from "@napi-rs/canvas";
import { takeOrientation, uprightTransform } from "@/media/exif-turn";
import { lookAtMedia, parseLook } from "./look-media-server";
import { drawSheet, guideLines, layoutSheet, seeThrough, shortened } from "./media-sheet";


let root = "", files = "", workspace = "";
const picture = (width: number, height: number, draw: (ctx: SKRSContext2D) => void) => {
	const canvas = createCanvas(width, height);
	draw(canvas.getContext("2d"));
	return canvas;
};
const fill = (color: string) => (ctx: SKRSContext2D) => { ctx.fillStyle = color; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); };
const save = (name: string, canvas: Canvas, type: "png" | "jpeg" = "png") => fs.writeFile(path.join(files, name), type === "png" ? canvas.toBuffer("image/png") : canvas.toBuffer("image/jpeg", 95));
const look = (args: Record<string, unknown>) => lookAtMedia({ input: parseLook(args), filesRoot: files, workspace, signal: new AbortController().signal });
/** The color of a place in the sheet that was written. */
const sheet = async (file: string) => {
	const image = await loadImage(await fs.readFile(path.join(workspace, file)));
	const canvas = createCanvas(image.width, image.height), ctx = canvas.getContext("2d");
	ctx.drawImage(image, 0, 0);
	return { width: image.width, height: image.height, at: (x: number, y: number) => [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)] };
};
const near = (color: number[], expected: number[]) => expect(Math.max(...color.map((value, index) => Math.abs(value - expected[index])))).toBeLessThan(24);

/** The JPEG with a note that it is turned, as a phone writes it. */
const turned = (jpeg: Buffer, orientation: number) => {
	const notes = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
	const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), notes]);
	return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body, jpeg.subarray(2)]);
};

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "look-media-"));
	files = path.join(root, "files");
	workspace = path.join(root, "workspace");
	await fs.mkdir(path.join(files, "art"), { recursive: true });
	await save("red.png", picture(400, 200, fill("#ff0000")));
	await save("art/tall.jpg", picture(300, 600, fill("#0000ff")), "jpeg");
	await save("white.png", picture(200, 100, (ctx) => { ctx.fillStyle = "#fff"; ctx.fillRect(50, 25, 100, 50); }));
	await save("black.png", picture(200, 100, (ctx) => { ctx.fillStyle = "#000"; ctx.fillRect(50, 25, 100, 50); }));
	await save("empty.png", picture(50, 50, () => {}));
	await save("tiny.png", picture(4, 2, fill("#00ff00")));
	// Red on its left half, seen turned a quarter to the right: red above.
	await fs.writeFile(path.join(files, "phone.jpg"), turned(picture(400, 200, (ctx) => { fill("#0000ff")(ctx); ctx.fillStyle = "#ff0000"; ctx.fillRect(0, 0, 200, 200); }).toBuffer("image/jpeg", 95), 6));
	await fs.writeFile(path.join(files, "broken.png"), "not a picture");
	await fs.writeFile(path.join(files, "song.mp3"), "sound");
	await fs.writeFile(path.join(files, "chair.glb"), "model");
	await fs.writeFile(path.join(root, "secret.png"), "outside");
});
afterAll(() => fs.rm(root, { recursive: true, force: true }));

test("the arguments: names, seconds for videos only, and what is wrong with others", () => {
	expect(parseLook({ files: "a.jpg" })).toEqual({ files: [{ file: "a.jpg" }], grid: false });
	expect(parseLook({ files: ["a.jpg", { file: "b.mp4", at: [1, 2.5] }], grid: true }).files).toEqual([{ file: "a.jpg" }, { file: "b.mp4", at: 1 }, { file: "b.mp4", at: 2.5 }]);
	expect(parseLook({ files: ["a.jpg", "b.mp4"], at: 3 }).files).toEqual([{ file: "a.jpg" }, { file: "b.mp4", at: 3 }]);
	expect(() => parseLook({})).toThrow('such as {"files": ["photo.jpg"');
	expect(() => parseLook({ files: [{ path: "a.jpg" }] })).toThrow("Pass files");
	expect(() => parseLook({ files: [{ file: "b.mp4", at: "1s" }] })).toThrow("at is a second of the video");
	expect(() => parseLook({ files: Array(13).fill("a.jpg") })).toThrow("At most 12 pictures at a time (each second of a video is one); you asked for 13");
	expect(() => parseLook({ files: ["a.jpg"], area: [10, 10, 50, 50] })).toThrow("shares of the picture from 0 to 1");
	expect(() => parseLook({ files: ["a.jpg", "b.jpg"], area: [0, 0, 0.5, 0.5] })).toThrow("area is for one file");
});

test("a sheet has every file with its number, name and real size, and leaves out what has no picture", async () => {
	const { value, picture: data } = await look({ files: ["red.png", "art/tall.jpg", "tiny.png", "phone.jpg", "broken.png", "song.mp3", "chair.glb", "gone.png", "../secret.png", { file: "red.png", at: 1 }] });
	expect(value.cells).toEqual([
		{ number: 1, file: "red.png", width: 400, height: 200 },
		{ number: 2, file: "art/tall.jpg", width: 300, height: 600 },
		{ number: 3, file: "tiny.png", width: 4, height: 2 },
		{ number: 4, file: "phone.jpg", width: 200, height: 400 },
	]);
	const why = Object.fromEntries(value.skipped!.map((each) => [each.file, each.why]));
	expect(why["broken.png"]).toContain("cannot be read as a picture");
	expect(why["song.mp3"]).toContain("It is a sound");
	expect(why["chair.glb"]).toContain("It is a 3D model");
	expect(why["gone.png"]).toContain("No such file under AGENT_FILES_ROOT");
	expect(why["../secret.png"]).toMatch(/outside AGENT_FILES_ROOT|No such file/);
	expect(why["red.png"]).toContain("leave at out");
	expect(value.file).toMatch(/^views\/look-[\w-]+\.jpg$/);
	expect(Buffer.from(data, "base64")).toEqual(await fs.readFile(path.join(workspace, value.file)));
	const layout = layoutSheet({ sizes: value.cells, grid: false }), shown = await sheet(value.file);
	expect({ width: shown.width, height: shown.height }).toEqual({ width: layout.width, height: layout.height });
	expect(Math.max(shown.width, shown.height)).toBeLessThanOrEqual(1200);
	const middle = (index: number, y = 0.5) => { const box = layout.cells[index].picture; return shown.at(box.x + box.width / 2, box.y + box.height * y); };
	near(middle(0), [255, 0, 0]);
	near(middle(1), [0, 0, 255]);
	near(middle(2), [0, 255, 0]);
	// The phone's photo stands upright: what was left is above.
	near(middle(3, 0.2), [255, 0, 0]);
	near(middle(3, 0.8), [0, 0, 255]);
	// The number's yellow badge, left of the name.
	near(shown.at(layout.cells[0].left + 3, layout.cells[0].top + 6), [255, 216, 77]);
	await expect(look({ files: ["song.mp3"] })).rejects.toThrow("song.mp3: It is a sound: it has no picture.");
	await expect(look({ files: ["song.mp3", "gone.png"] })).rejects.toThrow("None of the files can be shown.");
});

test("a see-through file lies on a ground it stands out from, and says which part of it is filled", async () => {
	const { value } = await look({ files: ["white.png", "black.png", "empty.png"] });
	expect(value.cells.map(({ drawn }) => drawn)).toEqual([[0.25, 0.25, 0.5, 0.5], [0.25, 0.25, 0.5, 0.5], [0, 0, 0, 0]]);
	expect(value.cells[2].note).toContain("empty");
	const layout = layoutSheet({ sizes: value.cells, grid: false }), shown = await sheet(value.file);
	const bright = (index: number, x: number, y: number) => { const box = layout.cells[index].picture; return Math.max(...shown.at(box.x + box.width * x, box.y + box.height * y)); };
	expect(bright(0, 0.5, 0.5) - bright(0, 0.1, 0.1)).toBeGreaterThan(150);
	expect(bright(1, 0.1, 0.1) - bright(1, 0.5, 0.5)).toBeGreaterThan(150);
	expect(seeThrough(picture(20, 20, fill("#123456")))).toBeUndefined();
	// A gray one on neither gray: the green.
	expect(seeThrough(picture(200, 200, (ctx) => { for (const [color, x] of [["#e0e0e0", 20], ["#222", 100]] as const) { ctx.fillStyle = color; ctx.fillRect(x, 20, 60, 160); } }))?.ground).toBe("#2f9e58");
});

test("guide lines: tenths with every second one numbered, fewer on a small picture, finer in a part of it", () => {
	const lines = (from: number, share: number, pixels: number) => guideLines({ from, share, pixels });
	expect(lines(0, 1, 900)).toHaveLength(11);
	expect(lines(0, 1, 900).flatMap(({ label }) => label ?? [])).toEqual(["0", "0.2", "0.4", "0.6", "0.8", "1"]);
	expect(lines(0, 1, 220).map(({ label }) => label)).toEqual(["0", "0.2", "0.4", "0.6", "0.8", "1"]);
	expect(lines(0, 1, 60).map(({ label }) => label)).toEqual(["0", "0.5", "1"]);
	const part = lines(0.55, 0.2, 900);
	expect(part.map(({ at }) => Math.round(at * 100))).toEqual([56, 58, 60, 62, 64, 66, 68, 70, 72, 74]);
	expect(part.flatMap(({ label }) => label ?? [])).toEqual(["0.56", "0.60", "0.64", "0.68", "0.72"]);
	for (const share of [1, 0.6, 0.33, 0.1, 0.02]) for (const pixels of [40, 300, 960]) expect(lines(0.1, share, pixels).length).toBeLessThanOrEqual(11);
});

test("with grid the lines lie at their fractions of the whole picture, on light and on dark, also in a part of it", () => {
	for (const [color, area] of [["#ffffff", [0, 0, 1, 1]], ["#000000", [0, 0, 1, 1]], ["#ffffff", [0.5, 0.2, 0.4, 0.4]]] as const) {
		const size = { width: 1000 * area[2], height: 1000 * area[3] };
		const canvas = drawSheet({ grid: true, cells: [{ number: 1, name: "a", detail: "", picture: picture(100, 100, fill(color)), size, area }] });
		const { picture: box } = layoutSheet({ sizes: [size], grid: true }).cells[0], ctx = canvas.getContext("2d");
		const value = (x: number, y: number) => ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[0];
		// Beside the lines that go across, along a row between two of them.
		const row = box.y + box.height * 0.13, ground = color === "#ffffff" ? 255 : 0;
		const across = (fraction: number) => box.x + ((fraction - area[0]) / area[2]) * box.width;
		const differs = (x: number) => Math.max(...[-1, 0, 1].map((off) => Math.abs(value(x + off, row) - ground)));
		expect(differs(across(0.6))).toBeGreaterThan(80);
		expect(differs(across(0.8))).toBeGreaterThan(80);
		expect(differs(across(0.63))).toBe(0);
	}
});

test("pictures are laid out as large as they fit, tiny ones enlarged, and a long name loses its middle", () => {
	const tall = Array(6).fill({ width: 1080, height: 1920 });
	expect(new Set(layoutSheet({ sizes: tall, grid: false }).cells.map(({ top }) => top)).size).toBe(2);
	expect(layoutSheet({ sizes: [{ width: 24, height: 16 }], grid: false }).cells[0].picture).toMatchObject({ width: 288, height: 192 });
	expect(layoutSheet({ sizes: [{ width: 9000, height: 6000 }], grid: false }).cells[0].picture).toMatchObject({ width: 960, height: 640 });
	for (const count of [1, 5, 12]) for (const size of [{ width: 100, height: 4000 }, { width: 4000, height: 100 }, { width: 640, height: 640 }]) {
		const { width, height } = layoutSheet({ sizes: Array(count).fill(size), grid: true });
		expect(Math.max(width, height)).toBeLessThanOrEqual(count === 1 ? 1100 : 1210);
	}
	expect(shortened("holiday at the beach (final).jpg", (text) => text.length <= 15)).toBe("holiday…al).jpg");
	expect(shortened("写真の猫と犬👨‍👩‍👧.png", (text) => [...new Intl.Segmenter().segment(text)].length <= 8)).toBe("写真の猫…png");
});

test("a turned photo: every orientation puts its first corner where it is seen", () => {
	const jpeg = picture(8, 4, fill("#fff")).toBuffer("image/jpeg");
	const corners: Record<number, [number, number]> = { 1: [0, 0], 2: [8, 0], 3: [8, 4], 4: [0, 4], 5: [0, 0], 6: [4, 0], 7: [4, 8], 8: [0, 8] };
	for (let orientation = 1; orientation <= 8; orientation++) {
		const taken = takeOrientation(turned(jpeg, orientation));
		expect(taken.orientation).toBe(orientation);
		expect(takeOrientation(taken.bytes).orientation).toBe(1);
		const { width, height, matrix } = uprightTransform({ orientation, width: 8, height: 4 });
		expect({ width, height }).toEqual(orientation >= 5 ? { width: 4, height: 8 } : { width: 8, height: 4 });
		expect([matrix[4], matrix[5]]).toEqual(corners[orientation]);
	}
	expect(takeOrientation(jpeg)).toEqual({ orientation: 1, bytes: jpeg });
	expect(takeOrientation(new Uint8Array(40)).orientation).toBe(1);
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("a video shows the seconds asked for, its middle without one, and says when it is shorter", async () => {
	// Red for a second, then green, then blue.
	const color = (name: string) => ["-f", "lavfi", "-i", `color=${name}:s=160x90:r=10:d=1`];
	const made = Bun.spawnSync(["ffmpeg", "-v", "error", ...color("red"), ...color("green"), ...color("blue"), "-filter_complex", "concat=n=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(files, "clip.mp4")]);
	expect(made.exitCode).toBe(0);
	const { value } = await look({ files: [{ file: "clip.mp4", at: [0.5, 2.5, 3] }, "clip.mp4", { file: "clip.mp4", at: 9 }] });
	expect(value.cells).toEqual([0.5, 2.5, 3, 1.5].map((at, index) => ({ number: index + 1, file: "clip.mp4", width: 160, height: 90, at, seconds: 3 })));
	expect(value.skipped).toEqual([{ file: "clip.mp4", why: "It is 3 s long: second 9 is past its end." }]);
	const layout = layoutSheet({ sizes: value.cells, grid: false }), shown = await sheet(value.file);
	const strongest = (index: number) => { const { x, y, width, height } = layout.cells[index].picture, color = shown.at(x + width / 2, y + height / 2); return color.indexOf(Math.max(...color)); };
	expect([0, 1, 2, 3].map(strongest)).toEqual([0, 2, 2, 1]);
}, 60_000);
