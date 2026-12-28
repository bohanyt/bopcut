import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas, type Canvas, loadImage, type SKRSContext2D } from "@napi-rs/canvas";
import { pngChecksum, takeOrientation, uprightTransform } from "@/media/exif-turn";
import { lookAtMedia, parseLook } from "./look-media-server";
import { pictureSize } from "./picture-header";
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
	// Whether these are videos shows once they are found.
	expect(parseLook({ files: ["img-1", "clip-1"], at: [1, 2] }).files).toEqual([{ file: "img-1", ifMoving: [1, 2] }, { file: "clip-1", ifMoving: [1, 2] }]);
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

/** The start of a picture file that says it is enormous. */
const huge: Record<string, Buffer> = (() => {
	const le = (size: number, ...values: [number, number, (16 | 24 | 32)?][]) => { const out = Buffer.alloc(size); for (const [at, value, bits = 32] of values) out.writeUIntLE(value, at, bits / 8); return out; };
	const riff = (kind: string, body: Buffer, length = body.length) => { const head = le(20, [4, body.length + 12], [16, length]); head.write("RIFF", 0, "latin1"); head.write(`WEBP${kind}`, 8, "latin1"); return Buffer.concat([head, body]); };
	const box = (kind: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts), head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8, 0); head.write(kind, 4, "latin1"); return Buffer.concat([head, body]); };
	const ispe = (side: number) => { const body = Buffer.alloc(12); body.writeUInt32BE(side, 4); body.writeUInt32BE(side, 8); return box("ispe", body); };
	const gif = le(40, [6, 16000, 16], [8, 16000, 16], [13, 0x2c, 16]); gif.write("GIF89a", 0, "latin1");
	const bmp = le(60, [14, 40], [18, 16000], [22, 2 ** 32 - 16000]); bmp.write("BM", 0, "latin1");
	// 14 bits of the width less one, then 14 of the height less one.
	const lossless = le(12, [1, 15999 + 15999 * 2 ** 14]); lossless[0] = 0x2f;
	const lossy = le(12, [6, 16000, 16], [8, 16000, 16]); lossy.set([0x9d, 0x01, 0x2a], 3);
	return {
		"extended.webp": riff("VP8X", Buffer.concat([le(10, [4, 15999, 24], [7, 15999, 24]), riff("VP8L", lossless).subarray(12)]), 10), "lossless.webp": riff("VP8L", lossless), "lossy.webp": riff("VP8 ", lossy), "huge.gif": gif, "huge.bmp": bmp,
		// A grid of tiles: the picture is as large as the grid.
		"huge.avif": Buffer.concat([box("ftyp", Buffer.from("avif\0\0\0\0avifmif1", "latin1")), box("meta", Buffer.alloc(4), box("iprp", box("ipco", ispe(512), ispe(16000))))]),
		"sides.svg": Buffer.from('<?xml version="1.0"?>\n<!-- <svg width="1"> -->\n<svg xmlns="http://www.w3.org/2000/svg" width="16000" height="16000px"><rect'),
		"view.svg": Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16000,16000'><rect"),
	};
})();

test("an enormous picture is refused by the size it says, before it is opened", async () => {
	for (const [name, bytes] of Object.entries(huge)) await fs.writeFile(path.join(files, name), bytes);
	const { value } = await look({ files: ["red.png", ...Object.keys(huge)] });
	expect(value.cells).toHaveLength(1);
	expect(value.skipped).toEqual(Object.keys(huge).map((file) => ({ file, why: "It is 16000×16000, too large to open here; use a smaller copy." })));
	await fs.writeFile(path.join(files, "small.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" fill="#f00"/></svg>');
	await fs.writeFile(path.join(files, "small.webp"), picture(30, 20, fill("#ff0000")).toBuffer("image/webp"));
	await fs.writeFile(path.join(files, "small.avif"), picture(32, 20, fill("#ff0000")).toBuffer("image/avif"));
	expect((await look({ files: ["small.svg", "small.webp", "small.avif"] })).value.cells).toMatchObject([{ width: 40, height: 20 }, { width: 30, height: 20 }, { width: 32, height: 20 }]);
});

test("a picture that stops before its first pixels, as a download cut short does, never reaches the canvas: it would end the server", async () => {
	const canvas = picture(64, 48, fill("#ff0000")), size = { width: 64, height: 48 };
	const gif = Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.from([64, 0, 48, 0, 0x80, 0, 0, 255, 0, 0, 0, 0, 0, 0x21, 0xf9, 4, 0, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 64, 0, 48, 0, 0, 2, 2, 0x44, 1, 0, 0x3b])]);
	const files: Record<string, [Buffer, (file: Buffer) => number]> = {
		// How much of each there must be.
		"cut.png": [canvas.toBuffer("image/png"), (file) => file.indexOf("IDAT")], "cut.jpg": [canvas.toBuffer("image/jpeg"), (file) => file.indexOf(Buffer.from([0xff, 0xda])) + 2],
		"cut.webp": [canvas.toBuffer("image/webp"), (file) => file.length], "cut.gif": [gif, (file) => file.lastIndexOf(0x2c)],
	};
	for (const [file, least] of Object.values(files)) {
		expect(pictureSize(file)).toEqual(size);
		for (let length = 0; length < least(file); length++) expect(pictureSize(file.subarray(0, length))).toBeNull();
	}
	// A changed byte in the head of a PNG: its sum is wrong.
	const [png] = files["cut.png"], wrong = Buffer.from(png);
	wrong[24] = 3;
	expect(pictureSize(wrong)).toBeNull();
	for (const [name, [file, least]] of Object.entries(files)) await fs.writeFile(path.join(root, "files", name), file.subarray(0, least(file) - 1));
	const { value } = await look({ files: ["red.png", ...Object.keys(files)] });
	expect(value.cells).toHaveLength(1);
	expect(value.skipped!.map(({ file }) => file)).toEqual(Object.keys(files));
	expect(value.skipped![1].why).toContain("cannot be read as a picture; it may be damaged");
});

test("pictures with wrong bytes at their start never end the server: each is shown or left out, and the good one beside them is shown", async () => {
	// The same numbers every time, so the same files: about twenty of them end the program that opens them.
	let state = 2285;
	const random = (below: number) => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) % below; };
	const canvas = picture(64, 48, (ctx) => { fill("#ff0000")(ctx); ctx.fillStyle = "#0000ff"; ctx.fillRect(10, 10, 30, 20); });
	const kinds: Record<string, [Buffer, number]> = {
		jpg: [canvas.toBuffer("image/jpeg", 90), 0], webp: [canvas.toBuffer("image/webp"), 60],
		gif: [Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.from([64, 0, 48, 0, 0x80, 0, 0, 255, 0, 0, 0, 0, 0, 0x21, 0xf9, 4, 0, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 64, 0, 48, 0, 0, 2, 2, 0x44, 1, 0, 0x3b])]), 43],
	};
	// All that stands before a JPEG's pixels.
	kinds.jpg[1] = kinds.jpg[0].indexOf(Buffer.from([0xff, 0xda])) + 14;
	const broken = Object.entries(kinds).map(([kind, [file, start]]) => Array.from({ length: 44 }, (_, index) => {
		const bytes = Buffer.from(file);
		for (let changes = 1 + random(4); changes > 0; changes--) bytes[2 + random(start - 2)] = random(256);
		return { name: `broken-${index}.${kind}`, bytes };
	}));
	const begun = performance.now();
	{
		const { spawn } = await import("node:child_process"), { readFileSync } = await import("node:fs");
		const read = (file: string) => { try { return readFileSync(file, "utf8"); } catch (error) { return String(error); } };
		console.log("PROBE core_pattern", read("/proc/sys/kernel/core_pattern").trim());
		console.log("PROBE limits", read("/proc/self/limits").split("\n").find((line) => /core/.test(line)));
		const canvasFile = require.resolve("@napi-rs/canvas");
		await fs.writeFile(path.join(files, "probe.jpg"), broken[0][0].bytes);
		for (const runtime of [process.execPath, "node"]) {
			const from = performance.now(), child = spawn(runtime, ["-e", `const { loadImage } = require(${JSON.stringify(canvasFile)}); loadImage(require("node:fs").readFileSync(${JSON.stringify(path.join(files, "probe.jpg"))})).then(() => console.log("fine"), (error) => console.log("refused", error.message))`], { stdio: "pipe" });
			let said = 0, over = "";
			child.stdout.on("data", (text) => console.log("PROBE says", String(text).trim()));
			child.stderr.on("data", () => { said ||= performance.now() - from; });
			child.on("exit", (code, by) => { over = `${code}/${by} after ${Math.round(performance.now() - from)} ms`; });
			for (let wait = 0; wait < 25 && !over; wait++) {
				await Bun.sleep(1000);
				if (!over && wait % 8 === 0) console.log("PROBE", path.basename(runtime), "panic at", Math.round(said), read(`/proc/${child.pid}/status`).split("\n").filter((line) => /State|CoreDumping|Threads|VmSize|VmRSS/.test(line)).join("; "), "wchan", read(`/proc/${child.pid}/wchan`));
			}
			console.log("PROBE", path.basename(runtime), "panic at", Math.round(said), "ms, over:", over || "not in 25 s");
			child.kill("SIGKILL");
		}
	}
	const start = performance.now();
	await Promise.all(broken.map(async (all) => {
		for (let from = 0; from < all.length; from += 11) {
			const some = all.slice(from, from + 11);
			for (const { name, bytes } of some) await fs.writeFile(path.join(files, name), bytes);
			const { value } = await look({ files: [...some.map(({ name }) => name), "red.png"] });
			expect(value.cells.at(-1)).toMatchObject({ file: "red.png", width: 400, height: 200 });
			expect(value.cells.length + (value.skipped?.length ?? 0)).toBe(12);
			for (const { why } of value.skipped ?? []) expect(why).toMatch(/^It cannot be read as a picture|too large to open here|^It has no size/);
		}
	}));
	const ends: Record<string, number> = {};
	for (const end of (globalThis as any).__probe) ends[end.replace(/ lived.*/, "")] = (ends[end.replace(/ lived.*/, "")] ?? 0) + 1;
	console.log("PROBE files took", Math.round(performance.now() - start), "ms, before", Math.round(start - begun), JSON.stringify(ends));
}, 110_000);

test("after a minute the files that are left wait for another call", async () => {
	const signal = new AbortController().signal, input = parseLook({ files: ["red.png", "white.png"] });
	await expect(lookAtMedia({ input, filesRoot: files, workspace, signal, longest: -1 })).rejects.toThrow("red.png: The files before it took too long: look at it in another call.");
});

test("a turned PNG is shown, and a file that only looks like a picture is left out by itself", async () => {
	const png = picture(8, 4, fill("#ff0000")).toBuffer("image/png"), notes = turned(Buffer.from([0xff, 0xd8]), 6).subarray(12);
	const part = Buffer.concat([Buffer.alloc(4), Buffer.from("eXIf", "latin1"), notes, Buffer.alloc(4)]);
	part.writeUInt32BE(notes.length, 0);
	part.writeUInt32BE(pngChecksum(part.subarray(4, -4)), part.length - 4);
	// Its first part, the header, ends at byte 33.
	await fs.writeFile(path.join(files, "turned.png"), Buffer.concat([png.subarray(0, 33), part, png.subarray(33)]));
	await fs.writeFile(path.join(files, "odd.avif"), "ispeftyp00000000");
	const { value } = await look({ files: ["turned.png", "odd.avif"] });
	expect(value.cells).toMatchObject([{ file: "turned.png", width: 4, height: 8 }]);
	expect(value.skipped).toMatchObject([{ file: "odd.avif" }]);
	// The smallest lossless WebP: 2 by 2 in 26 bytes.
	expect(pictureSize(Buffer.concat([Buffer.from("RIFF\x12\0\0\0WEBPVP8L\x06\0\0\0", "latin1"), Buffer.from([0x2f, 1, 0x40, 0, 0, 0])]))).toEqual({ width: 2, height: 2 });
});

/** Videos as FFmpeg would tell of them: what ffprobe says of each, and the picture ffmpeg writes. */
const withVideos = async (args: Record<string, unknown>, videos: Record<string, object>, frame: Uint8Array, projectId?: string) => {
	for (const name of Object.keys(videos)) await fs.writeFile(path.join(files, name), "video");
	const calls: string[][] = [];
	const { value } = await lookAtMedia({ input: parseLook({ ...args, projectId }), filesRoot: files, workspace, signal: new AbortController().signal, runner: async (_command, given) => {
		if (given.includes("-show_entries")) return { stdout: JSON.stringify({ streams: [videos[path.basename(given.at(-1)!)] ?? { width: 40, height: 20 }], format: { duration: "4" } }), stderr: "" };
		calls.push(given);
		await fs.writeFile(given.at(-1)!, frame);
		return { stdout: "", stderr: "" };
	} });
	return { value, calls };
};

test("a video whose picture is too large is left out before it is read, and so is one with a damaged picture", async () => {
	const { value, calls } = await withVideos({ files: ["red.png", "wide.mp4", "stretched.mp4"], at: 1 }, { "wide.mp4": { width: 16000, height: 16000 }, "stretched.mp4": { width: 4000, height: 2000, sample_aspect_ratio: "100:1" } }, picture(40, 20, fill("#ff0000")).toBuffer("image/png"));
	expect(value.skipped).toEqual([{ file: "wide.mp4", why: "It is 16000×16000, too large to open here; use a smaller copy." }, { file: "stretched.mp4", why: "It is 400000×2000, too large to open here; use a smaller copy." }]);
	expect(calls).toEqual([]);
	const damaged = await withVideos({ files: ["red.png", { file: "bad.mp4", at: 1 }] }, { "bad.mp4": { width: 40, height: 20, sample_aspect_ratio: "1:0" } }, picture(40, 20, fill("#ff0000")).toBuffer("image/png").subarray(0, 40));
	expect(damaged.value.cells).toHaveLength(1);
	expect(damaged.value.skipped).toEqual([{ file: "bad.mp4", why: "Its picture at second 1 cannot be read; it may be damaged there." }]);
});

test("a second for all goes to the videos of a project only, also when they are named without an extension", async () => {
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = path.join(root, "data");
	try {
		const media = path.join(root, "data", "projects", "p1", "media");
		await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
		for (const [id, name, type] of [["img-1", "Poster", "image"], ["clip-1", "Ride", "video"]]) {
			const diskFile = `${id}.${type === "image" ? "png" : "mp4"}`;
			await fs.writeFile(path.join(media, "_metadata", `${id}.json`), JSON.stringify({ name, type, diskFile }));
			await fs.writeFile(path.join(media, diskFile), type === "image" ? await fs.readFile(path.join(files, "red.png")) : "video");
		}
		const png = picture(40, 20, fill("#ff0000")).toBuffer("image/png");
		for (const names of [["img-1", "clip-1"], ["Poster", "Ride"]]) {
			const { value } = await withVideos({ files: names, at: [1, 2] }, {}, png, "p1");
			expect(value.skipped).toBeUndefined();
			expect(value.cells.map(({ file, at }) => [file, at])).toEqual([[names[0], undefined], [names[1], 1], [names[1], 2]]);
		}
		// Asked for that picture alone, it says so.
		expect((await withVideos({ files: ["clip-1", { file: "img-1", at: 1 }] }, {}, png, "p1")).value.skipped).toEqual([{ file: "img-1", why: "It is a still picture: leave at out." }]);
		// Seconds of videos named so are counted once they are known.
		const many = (await withVideos({ files: ["clip-1", "Ride", "img-1"], at: [0, 1, 2, 3, 3.5, 3.8] }, {}, png, "p1")).value;
		expect(many.cells).toHaveLength(12);
		expect(many.skipped).toEqual([{ file: "img-1", why: "At most 12 pictures at a time: look at it in another call." }]);
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
	}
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
