// A photo of a phone (`.heic`) as a JPEG.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { heicPicture, readHeic, withProfile } from "../heic.js";
import { Outside } from "../outside.js";
import { madeHeic } from "./made-heic.mjs";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

function has(program) {
	try {
		execFileSync(program, ["-version"], { stdio: "ignore", windowsHide: true });
		return true;
	} catch {
		return false;
	}
}
const TOOLS = has("ffmpeg") && has("ffprobe") ? false : "needs FFmpeg";
const NAMES = { "255,0,0": "red", "0,255,0": "green", "0,0,255": "blue", "255,255,0": "yellow", "255,255,255": "white", "0,0,0": "black" };

/** The size of a picture, and the colours near its corners: above left and right, below left and right. */
function cornersOf(path, width, height) {
	const said = execFileSync("ffprobe", ["-v", "error", "-of", "csv=p=0", "-show_entries", "stream=codec_name,width,height", path], { windowsHide: true, encoding: "utf8" }).trim();
	assert.equal(said, `mjpeg,${width},${height}`);
	const points = execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { windowsHide: true, maxBuffer: 1 << 26 });
	return [[20, 20], [width - 20, 20], [20, height - 20], [width - 20, height - 20]]
		.map(([x, y]) => [...points.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)].map((value) => (value < 8 ? 0 : value > 247 ? 255 : value)).join())
		.map((colour) => NAMES[colour] ?? colour);
}

test("the pieces of a photo stand where they belong, and it is the right way up", { skip: TOOLS, timeout: 60000 }, async (t) => {
	const root = await tempRoot(t);
	const ways = [
		[{}, 300, 200, ["red", "blue", "yellow", "black"]],
		[{ turn: 1 }, 200, 300, ["blue", "black", "red", "yellow"]],
		[{ turn: 2 }, 300, 200, ["black", "yellow", "blue", "red"]],
		[{ turn: 3 }, 200, 300, ["yellow", "red", "black", "blue"]],
		[{ mirror: 0 }, 300, 200, ["yellow", "black", "red", "blue"]],
		[{ mirror: 1 }, 300, 200, ["blue", "red", "black", "yellow"]],
		[{ turn: 3, mirror: 0 }, 200, 300, ["black", "blue", "yellow", "red"]],
	];
	await Promise.all(ways.map(async ([how, width, height, corners], i) => {
		await writeFile(`${root}/${i}.heic`, madeHeic(how));
		await heicPicture(`${root}/${i}.heic`, `${root}/${i}.jpg`);
		assert.deepEqual(cornersOf(`${root}/${i}.jpg`, width, height), corners, JSON.stringify(how));
	}));
});

test("what the colours mean stays with it", { skip: TOOLS, timeout: 30000 }, async (t) => {
	const root = await tempRoot(t);
	const profile = Buffer.from("what the colours mean ".repeat(4000));
	await writeFile(`${root}/a.heic`, madeHeic({ profile }));
	await heicPicture(`${root}/a.heic`, `${root}/a.jpg`);
	const jpeg = await readFile(`${root}/a.jpg`);
	const pieces = [];
	for (let at = 2; jpeg[at] === 0xff && jpeg[at + 1] !== 0xda; at += 2 + jpeg.readUInt16BE(at + 2)) if (jpeg[at + 1] === 0xe2) pieces.push(jpeg.subarray(at + 4, at + 2 + jpeg.readUInt16BE(at + 2)));
	assert.deepEqual(pieces.map((one) => one.toString("latin1", 0, 14)), ["ICC_PROFILE\0\x01\x02", "ICC_PROFILE\0\x02\x02"]);
	assert.deepEqual(Buffer.concat(pieces.map((one) => one.subarray(14))), profile);
	assert.deepEqual(cornersOf(`${root}/a.jpg`, 300, 200), ["red", "blue", "yellow", "black"]);
	assert.equal(withProfile(jpeg, Buffer.alloc(0)), jpeg);
});

test("what is no photo, or half of one, is refused with a reason; a JPEG with the wrong ending is taken", async (t) => {
	const root = await tempRoot(t);
	const whole = madeHeic();
	assert.equal(readHeic(whole).filter.split(",")[0], "tile=3x2");
	for (const [name, bytes, why] of [
		["half", whole.subarray(0, whole.length - 40), /ends before its last piece/],
		["head", whole.subarray(0, 300), /ends before its last piece/],
		["page", Buffer.from("<html><body>Not found</body></html>"), /ends before|can't be read here/],
		["empty", Buffer.alloc(0), /can't be read here/],
		["other", Buffer.from(whole.toString("latin1").replaceAll("hvc1", "av01"), "latin1"), /Save it as JPEG or PNG/],
	]) {
		await writeFile(`${root}/${name}.heic`, bytes);
		await assert.rejects(heicPicture(`${root}/${name}.heic`, `${root}/${name}.jpg`), (error) => error.name === "Refusal" && why.test(error.message), name);
	}
	await writeFile(`${root}/whole.heic`, whole);
	await assert.rejects(heicPicture(`${root}/whole.heic`, `${root}/whole.jpg`, { ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
	assert.deepEqual((await readdir(root)).filter((name) => name.endsWith(".jpg")), []);
	await writeFile(`${root}/named.heic`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
	await heicPicture(`${root}/named.heic`, `${root}/named.jpg`);
	assert.equal((await readFile(`${root}/named.jpg`)).length, 4);
});

test("one that is brought in is kept as a JPEG, once", { timeout: 60000, skip: REAL ? TOOLS : "needs the real module: set CORE_WASM" }, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	await writeFile(`${footage}/IMG_1.HEIC`, madeHeic({ turn: 1 }));
	await writeFile(`${footage}/half.heif`, madeHeic().subarray(0, -40));
	const rooms = makeRooms(`${root}/projects`);
	const outside = new Outside({ root: `${root}/projects` });
	const agents = new Agents({ rooms, outside, files: new Files({ root: `${root}/projects`, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const add = async (path) => (await agents.tool("do", { ops: [{ do: "media.add", path }] })).results.at(-1);
	await agents.tool("do", { ops: [{ do: "new", name: "Trip" }] });
	const first = await add("IMG_1.HEIC");
	assert.equal(first.ok, true, first.why);
	const [file] = outside.kept("trip", "media").files;
	assert.deepEqual([file.name, file.kind, file.copied, file.width, file.height], ["IMG_1.jpg", "image", true, 200, 300]);
	assert.equal((await add("IMG_1.HEIC")).got.media, first.got.media, "the same one is one file");
	assert.match((await add("half.heif")).why, /^"half\.heif": It ends before its last piece\.$/);
	assert.deepEqual(await readdir(`${root}/projects/trip/media`), ["IMG_1.jpg"]);
});
