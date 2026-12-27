import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWrite, decodeMediaWaveform, encodeMediaWaveform, isMediaRevision, mediaRevision, projectDir } from "./files";
import { likelySameBytes, mergeSameMedia, separateMedia } from "./same-media";
import { SHARED_FROM_BYTES } from "./shared-media";

let root: string;
let previous: string | undefined;
beforeAll(async () => {
	previous = process.env.BOPENCUT_DATA;
	root = await fs.mkdtemp(path.join(os.tmpdir(), "same-media-"));
	process.env.BOPENCUT_DATA = path.join(root, "data");
});
beforeEach(() => fs.rm(path.join(root, "data"), { recursive: true, force: true }));
afterAll(async () => {
	if (previous === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = previous;
	await fs.rm(root, { recursive: true, force: true });
});

const SIZE = SHARED_FROM_BYTES + 10;
const bytes = (fill = 1, last = fill) => { const all = Buffer.alloc(SIZE, fill); all[SIZE - 1] = last; return all; };
const stored = (project: string, id = "a") => path.join(projectDir(project), "media", `${id}.mp4`);
/** A video as an older version stored it: a file of its own, written `day` days after the first. */
async function video(project: string, content = bytes(), { id = "a", day = 0 } = {}) {
	const file = stored(project, id), date = new Date(Date.UTC(2026, 0, 1 + day));
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, content);
	await fs.utimes(file, date, date);
	return file;
}
const inode = async (file: string) => (await fs.stat(file, { bigint: true })).ino;
const nothing = { files: 0, bytes: 0, open: [], left: 0 };

test("counting compares whole files and writes nothing (#419)", async () => {
	const [one, two, three] = [await video("one"), await video("two", bytes(), { day: 1 }), await video("three", bytes(1, 2))];
	const before = await Promise.all([one, two, three].map(inode));
	// By their size alone all three could be the same.
	expect(await likelySameBytes()).toBe(2 * SIZE);
	expect(await mergeSameMedia({ merge: false })).toEqual({ ...nothing, files: 1, bytes: SIZE });
	expect(await Promise.all([one, two, three].map(inode))).toEqual(before);
	expect(await fs.readdir(path.join(root, "data"))).toEqual(["projects"]);
});

test("merged media is one file, and deleting or replacing it in one project leaves the others as they were", async () => {
	const files = [await video("one"), await video("two", bytes(), { day: 1 }), await video("three", bytes(), { day: 2 })];
	const other = await video("three", bytes(1, 2), { id: "b" });
	expect(await mergeSameMedia({ merge: true })).toEqual({ ...nothing, files: 2, bytes: 2 * SIZE });
	expect(new Set(await Promise.all(files.map(inode))).size).toBe(1);
	expect((await fs.stat(other)).nlink).toBe(1);
	expect(await fs.readdir(path.join(root, "data", "uploads"))).toEqual([]);
	// The oldest file is the one that stays.
	expect((await fs.stat(files[2])).mtimeMs).toBe(Date.UTC(2026, 0, 1));
	// As bopcut replaces and removes media: whole, by its name.
	await atomicWrite(files[0], bytes(7));
	await fs.rm(files[1]);
	expect(await fs.readFile(files[2])).toEqual(bytes());
	expect(await mergeSameMedia({ merge: true })).toEqual(nothing);
});

test("a file with a name outside the projects frees nothing, and files that are one already are not copies", async () => {
	const one = await video("one"), outside = path.join(root, "data", "outside.mp4");
	await fs.mkdir(path.dirname(stored("two")), { recursive: true });
	await fs.link(one, stored("two"));
	expect([await likelySameBytes(), await mergeSameMedia({ merge: false })]).toEqual([0, nothing]);
	const three = await video("three", bytes(), { day: 1 });
	await fs.link(three, outside);
	expect(await mergeSameMedia({ merge: true })).toEqual({ ...nothing, files: 1 });
	expect(await fs.readFile(outside)).toEqual(bytes());
	expect((await fs.stat(outside)).nlink).toBe(1);
});

test("a project that is open keeps its file, and the others share that one", async () => {
	const one = await video("one"), open = await video("open", bytes(), { day: 1 }), also = await video("too", bytes(), { day: 2 });
	const before = await Promise.all([open, also].map(inode));
	expect(await mergeSameMedia({ merge: true, isOpen: (project) => project !== "one" })).toEqual({ files: 1, bytes: SIZE, open: ["too"], left: 0 });
	expect(await Promise.all([open, also].map(inode))).toEqual(before);
	expect(await inode(one)).toBe(before[0]);
});

test("a project opened while its file is compared keeps it", async () => {
	await video("one");
	const two = await video("two", bytes(), { day: 1 }), before = await inode(two);
	let asked = 0;
	// Closed when the merge starts, open when the file would be replaced.
	expect(await mergeSameMedia({ merge: true, isOpen: (project) => project === "two" && ++asked > 2 })).toEqual({ ...nothing, left: 1 });
	expect(await inode(two)).toBe(before);
	expect(await fs.readdir(path.join(root, "data", "uploads"))).toEqual([]);
});

test("a file that cannot be separated now is left, and the others go on", async () => {
	const files = [await video("one"), await video("two"), await video("three")];
	await mergeSameMedia({ merge: true });
	const { copyFile } = fs;
	const locked = spyOn(fs, "copyFile").mockImplementation(async (from, to, mode) => {
		if (String(from).includes("one")) throw Object.assign(new Error("in use"), { code: "EBUSY" });
		return copyFile(from, to, mode);
	});
	try {
		expect(await separateMedia()).toEqual({ ...nothing, files: 2, bytes: 2 * SIZE, left: 1 });
	} finally {
		locked.mockRestore();
	}
	expect(await Promise.all(files.map(async (file) => (await fs.stat(file)).nlink))).toEqual([1, 1, 1]);
});

test("the way back gives every project a file of its own, with the same bytes and date", async () => {
	const files = [await video("one"), await video("two", bytes(), { day: 1 }), await video("three", bytes(), { day: 2 })];
	await mergeSameMedia({ merge: true });
	expect(await separateMedia({ only: ["two"] })).toEqual({ ...nothing, files: 1, bytes: SIZE });
	expect(await Promise.all(files.map(async (file) => (await fs.stat(file)).nlink))).toEqual([2, 1, 2]);
	expect(await separateMedia()).toEqual({ ...nothing, files: 1, bytes: SIZE });
	for (const file of files) {
		const { nlink, mtimeMs } = await fs.stat(file);
		expect([nlink, mtimeMs]).toEqual([1, Date.UTC(2026, 0, 1)]);
		expect(await fs.readFile(file)).toEqual(bytes());
	}
	expect(await separateMedia()).toEqual(nothing);
});

test("the drawn sound of merged media still counts", async () => {
	await video("one");
	const two = await video("two", bytes(), { day: 1 }), drawn = path.join(projectDir("two"), "media", "_waveforms", "a.0.bin");
	const shape = { sampleRate: 48000, totalSamples: 256, bucketSize: 128 };
	await fs.mkdir(path.dirname(drawn));
	await fs.writeFile(drawn, encodeMediaWaveform({ ...shape, revision: mediaRevision(await fs.stat(two)), size: SIZE }, new Uint8Array(8)));
	await mergeSameMedia({ merge: true });
	expect(isMediaRevision(decodeMediaWaveform(await fs.readFile(drawn))?.header.revision, mediaRevision(await fs.stat(two)))).toBe(true);
});
