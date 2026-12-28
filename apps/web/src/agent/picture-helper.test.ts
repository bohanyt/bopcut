import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PictureSize } from "./picture-header";
import { type Drawing, withPictures } from "./picture-helper";

// A canvas library whose files say what happens to it, so a file that ends its process does so every time.
const LIBRARY = `
	const fs = require("node:fs"), path = require("node:path");
	fs.appendFileSync(path.join(__dirname, "started"), process.pid + "\\n");
	let opened = 0;
	exports.loadImage = async (file) => {
		const text = file.toString();
		opened++;
		if (text === "crash" || (text === "only first" && opened > 1)) process.exit(3);
		if (text === "crash and stay") process.stderr.write("panic: Segmentation fault at address 0x10\\n");
		if (text === "hang" || text === "crash and stay") await new Promise(() => {});
		if (text === "wrong") throw new Error("not a picture");
		return { width: 2, height: 1 };
	};
	exports.createCanvas = (width, height) => ({ getContext: () => ({
		scale() {}, translate() {}, transform() {}, drawImage() {},
		getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4).map((_, index) => [200, 100, 50, 255][index % 4]) }),
	}) });
`;

let folder = "", canvas = "";
beforeEach(async () => {
	folder = await fs.mkdtemp(path.join(os.tmpdir(), "picture-helper-"));
	canvas = path.join(folder, "canvas.cjs");
	await fs.writeFile(canvas, LIBRARY);
});
afterEach(() => fs.rm(folder, { recursive: true, force: true, maxRetries: 5 }));

const started = async () => (await fs.readFile(path.join(folder, "started"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(Number);
const asItIs = (size: PictureSize): Drawing => ({ ...size, scale: [1, 1], move: [0, 0], matrix: [1, 0, 0, 1, 0, 0] });
const running = (pid: number) => {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
};
/** Whether every helper is gone, within five seconds. */
async function allEnded(): Promise<boolean> {
	const pids = await started();
	for (const until = Date.now() + 5000; Date.now() < until; await Bun.sleep(20)) if (!pids.some(running)) return true;
	return false;
}

test("a picture that ends the program that opens it is left out, and the next one is shown", async () => {
	const signal = new AbortController().signal;
	await withPictures({ signal, canvas }, async (pictures) => {
		const show = async (text: string) => {
			const picture = await pictures.show(Buffer.from(text), asItIs);
			return picture && [picture.width, picture.height, ...picture.getContext("2d").getImageData(1, 0, 1, 1).data];
		};
		const good = [2, 1, 200, 100, 50, 255];
		expect(await started()).toEqual([]);
		expect(await show("good")).toEqual(good);
		expect(await show("good")).toEqual(good);
		expect(await show("wrong")).toBeNull();
		// One helper for all of them.
		expect(await started()).toHaveLength(1);
		// It ends the one that is there, then one of its own.
		expect(await show("crash")).toBeNull();
		expect(await started()).toHaveLength(2);
		expect(await show("good")).toEqual(good);
		expect(await started()).toHaveLength(3);
		// What an earlier file did to the helper is not this file's fault.
		expect(await show("only first")).toEqual(good);
		expect(await started()).toHaveLength(4);
		// What the caller says of the size goes to the caller, and the helper goes on.
		await expect(pictures.show(Buffer.from("good"), () => { throw new Error("too large"); })).rejects.toThrow("too large");
		expect(await show("good")).toEqual(good);
		expect(await started()).toHaveLength(4);
	});
	expect(await allEnded()).toBe(true);
}, 30_000);

test("a picture that never opens is left out after a while, and one whose program crashed but stays at once", async () => {
	await withPictures({ signal: new AbortController().signal, canvas, longest: 60_000 }, async (pictures) => {
		expect(await pictures.show(Buffer.from("crash and stay"), asItIs)).toBeNull();
	});
	await withPictures({ signal: new AbortController().signal, canvas, longest: 1500 }, async (pictures) => {
		expect(await pictures.show(Buffer.from("good"), asItIs)).not.toBeNull();
		const before = (await started()).length;
		expect(await pictures.show(Buffer.from("hang"), asItIs)).toBeNull();
		// Not once more: it would take as long again.
		expect(await started()).toHaveLength(before);
		expect(await pictures.show(Buffer.from("good"), asItIs)).not.toBeNull();
	});
	expect(await allEnded()).toBe(true);
}, 30_000);

test("no helper without a picture; one that is cancelled ends, and one that cannot start says so", async () => {
	await withPictures({ signal: new AbortController().signal, canvas }, async () => {});
	expect(await started()).toEqual([]);

	const cancel = new AbortController();
	const cancelled = withPictures({ signal: cancel.signal, canvas }, async (pictures) => {
		await pictures.show(Buffer.from("good"), asItIs);
		const never = pictures.show(Buffer.from("hang"), asItIs);
		cancel.abort(new Error("cancelled"));
		return never;
	});
	await expect(cancelled).rejects.toThrow("cancelled");
	expect(await allEnded()).toBe(true);

	const open = (library: string | null) => withPictures({ signal: new AbortController().signal, canvas: library }, (pictures) => pictures.show(Buffer.from("good"), asItIs));
	await expect(open(path.join(folder, "gone.cjs"))).rejects.toThrow("the program that opens them did not start");
	await expect(open(null)).rejects.toThrow("the canvas library is not installed");
}, 30_000);
