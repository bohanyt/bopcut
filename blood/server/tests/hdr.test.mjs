// A photo with real light (`.hdr`) as the picture the 3D scenes read.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { lightOfPhoto } from "../../web/space/photo.js";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { headOfHdr, hdrPicture, photoOfHdr, pngOf } from "../hdr.js";
import { Outside } from "../outside.js";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

/** A photo of points as the file keeps them: three numbers and how often they are doubled. */
const photo = (width, height, points, head = "#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n") => Buffer.concat([Buffer.from(`${head}\n-Y ${height} +X ${width}\n`, "latin1"), Buffer.from(points.flat())]);
/** Lamp (600, 300, 152), half grey, black, white. */
const FOUR = [[150, 75, 38, 138], [128, 128, 128, 128], [0, 0, 0, 0], [128, 128, 128, 129]];

/** What a half float of a graphics card is worth. */
const worth = (half) => 2 ** (((half >> 10) & 31) - 15) * (1 + (half & 1023) / 1024);

test("a photo with light: what is brighter than white is kept, and comes back as it was", () => {
	const made = photoOfHdr(photo(2, 2, FOUR));
	assert.deepEqual([made.width, made.height], [2, 4]);
	assert.deepEqual([...made.data], [254, 186, 137, 188, 188, 188, 0, 0, 0, 255, 255, 255, 131, 131, 131, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	// As a scene reads it, with the rows from the bottom up.
	const rgba = new Uint8ClampedArray(2 * 4 * 4).fill(255);
	for (let i = 0; i < 8; i++) rgba.set(made.data.subarray(i * 3, i * 3 + 3), i * 4);
	const { data } = lightOfPhoto({ data: rgba, width: 2, height: 4, isBright: true }, 4096, 60000);
	for (const [i, light] of [600, 300, 152].entries()) assert.ok(Math.abs(worth(data[8 + i]) / light - 1) < 0.02, `${worth(data[8 + i])} for ${light}`);
	// Rows from the bottom up.
	const turned = photoOfHdr(Buffer.from(photo(2, 2, FOUR).toString("latin1").replace("-Y", "+Y"), "latin1"));
	assert.deepEqual([...turned.data.subarray(0, 3)], [0, 0, 0]);
	// As a picture file, and back.
	const png = pngOf(made);
	assert.equal(png.toString("latin1", 1, 4), "PNG");
	const lines = inflateSync(png.subarray(41, png.length - 16));
	assert.deepEqual([lines.length, lines[0], lines[1], lines[4]], [4 * 7, 4, 254, (188 - 254) & 255]);
});

test("rows in runs, as a photo of any size has them, are the same photo; one that is cut off is refused", () => {
	const wide = Array.from({ length: 8 * 4 }, (_, i) => FOUR[(i >> 1) % 4]);
	const plain = photo(8, 4, wide);
	const rows = [];
	for (let y = 0; y < 4; y++) {
		rows.push(2, 2, 0, 8);
		for (let channel = 0; channel < 4; channel++) {
			const values = wide.slice(y * 8, y * 8 + 8).map((point) => point[channel]);
			// Two runs, and four written out.
			rows.push(130, values[0], 130, values[2], 4, ...values.slice(4));
		}
	}
	const packed = photo(8, 4, rows);
	assert.deepEqual(photoOfHdr(packed), photoOfHdr(plain));
	// The way of old files: a point, and how often it comes again.
	const old = photo(4, 1, [FOUR[1], [1, 1, 1, 2], FOUR[3]]);
	assert.deepEqual([...photoOfHdr(old).data.subarray(0, 12)], [188, 188, 188, 188, 188, 188, 188, 188, 188, 255, 255, 255]);
	assert.throws(() => photoOfHdr(packed.subarray(0, packed.length - 9)), /ends before its last point/);
	assert.throws(() => photoOfHdr(plain.subarray(0, plain.length - 1)), /ends before its last point/);
	assert.throws(() => headOfHdr(photo(9000, 4500, [])), /8192x4096 is the most/);
	assert.throws(() => headOfHdr(Buffer.from("<html>")), /can't be read as a photo with light/);
	assert.throws(() => headOfHdr(photo(2, 2, [], "#?RADIANCE\nFORMAT=32-bit_rle_xyze\n")), /can't be read as a photo with light/);
});

test("a wide photo is halved until it is 4096 across, and a lamp keeps its light", () => {
	const points = Array.from({ length: 8192 * 2 }, (_, i) => (i === 0 ? FOUR[0] : FOUR[2]));
	const made = photoOfHdr(photo(8192, 2, points));
	assert.deepEqual([made.width, made.height], [4096, 2]);
	// A quarter of 600: 150 is 7.23 doublings, 102 of 255.
	assert.equal(made.data[4096 * 3], 102);
});

test("one that is brought in is kept as that picture, once", { timeout: 30000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	await writeFile(`${footage}/room.hdr`, photo(2, 2, FOUR));
	await writeFile(`${footage}/half.hdr`, photo(2, 2, FOUR).subarray(0, -3));
	await writeFile(`${footage}/page.hdr`, "<html>");
	const rooms = makeRooms(`${root}/projects`);
	const outside = new Outside({ root: `${root}/projects` });
	const agents = new Agents({ rooms, outside, files: new Files({ root: `${root}/projects`, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const add = async (path) => (await agents.tool("do", { ops: [{ do: "media.add", path }] })).results.at(-1);
	await agents.tool("do", { ops: [{ do: "new", name: "Light" }] });
	const first = await add("room.hdr");
	assert.equal(first.ok, true, first.why);
	const [file] = outside.kept("light", "media").files;
	assert.deepEqual([file.name, file.kind, file.copied], ["room.png", "image", true]);
	assert.equal((await readFile(file.path)).toString("latin1", 1, 4), "PNG");
	assert.equal((await add("room.hdr")).got.media, first.got.media, "the same one is one file");
	const half = await add("half.hdr");
	assert.match(half.why, /^"half\.hdr": It ends before its last point\.$/);
	assert.match((await add("page.hdr")).why, /^"page\.hdr": It can't be read as a photo with light\.$/);
	assert.deepEqual(await readdir(`${root}/projects/light/media`), ["room.png"]);
});

test("the picture is made in a thread of its own, and any program reads it", { timeout: 30000 }, async (t) => {
	const root = await tempRoot(t);
	await writeFile(`${root}/room.hdr`, photo(2, 2, FOUR));
	await hdrPicture(`${root}/room.hdr`, `${root}/room.png`);
	let read;
	try {
		read = execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-i", `${root}/room.png`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { windowsHide: true });
	} catch (error) {
		if (error.code === "ENOENT") return t.skip("needs FFmpeg");
		throw error;
	}
	assert.deepEqual([...read], [...photoOfHdr(photo(2, 2, FOUR)).data]);
	await assert.rejects(hdrPicture(`${root}/none.hdr`, `${root}/none.png`), /can't be read/);
	assert.deepEqual((await readdir(root)).filter((name) => name.endsWith(".png")), ["room.png"]);
});
