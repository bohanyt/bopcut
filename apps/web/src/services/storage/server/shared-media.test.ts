import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { commitMedia, isMediaRevision, mediaRevision, projectDir, receiveMediaCopy, saveMedia } from "./files";
import { SHARED_FROM_BYTES } from "./shared-media";

let root: string;
let previous: string | undefined;
beforeAll(async () => {
	previous = process.env.BOPENCUT_DATA;
	root = await fs.mkdtemp(path.join(os.tmpdir(), "shared-media-"));
	process.env.BOPENCUT_DATA = path.join(root, "data");
});
beforeEach(() => fs.rm(path.join(root, "data"), { recursive: true, force: true }));
afterAll(async () => {
	if (previous === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = previous;
	await fs.rm(root, { recursive: true, force: true });
});

const video = (fill = 1, size = SHARED_FROM_BYTES + 10) => Buffer.alloc(size, fill);
const metadata = (id: string) => ({ id, fileName: `${id}.mp4`, fileType: "video/mp4" });
const upload = (project: string, id: string, bytes: Buffer) => saveMedia(project, id, metadata(id), new Blob([new Uint8Array(bytes)]).stream());
const stored = (project: string, id: string) => path.join(projectDir(project), "media", `${id}.mp4`);
const names = async (file: string) => (await fs.stat(file)).nlink;
async function copy(project: string, id: string, file: string, kept?: boolean) {
	const { size, mtimeMs } = await fs.stat(file);
	return commitMedia(project, id, metadata(id), await receiveMediaCopy(project, id, metadata(id), { file, size, modified: Math.floor(mtimeMs), kept }));
}

test("a video stored in another project already takes no room of its own, and outlives that project (#419)", async () => {
	await upload("one", "a", video());
	await upload("two", "b", video());
	expect(await names(stored("two", "b"))).toBe(2);
	expect(await fs.readdir(path.join(root, "data", "uploads"))).toEqual([]);
	await fs.rm(projectDir("one"), { recursive: true });
	expect(await fs.readFile(stored("two", "b"))).toEqual(video());
	expect(await names(stored("two", "b"))).toBe(1);
});

test("other bytes of the same size, and small files, are stored by themselves", async () => {
	const almost = video();
	almost[almost.length - 1] = 2;
	await upload("one", "a", video());
	await upload("two", "b", almost);
	expect(await names(stored("two", "b"))).toBe(1);
	expect(await fs.readFile(stored("two", "b"))).toEqual(almost);
	await upload("one", "c", video(3, 100));
	await upload("two", "d", video(3, 100));
	expect(await names(stored("two", "d"))).toBe(1);
});

test("a link that cannot be removed at once is never written over: the other project keeps its video", async () => {
	await upload("one", "a", video(1));
	const own = path.join(root, "other.mp4");
	await fs.writeFile(own, video(2));
	const { rm } = fs;
	const locked = spyOn(fs, "rm").mockImplementation(async (file, options) => {
		if (String(file).includes("uploads")) throw Object.assign(new Error("in use"), { code: "EBUSY" });
		return rm(file, options);
	});
	try {
		await copy("two", "b", own);
	} finally {
		locked.mockRestore();
	}
	expect(await fs.readFile(stored("one", "a"))).toEqual(video(1));
	expect(await fs.readFile(stored("two", "b"))).toEqual(video(2));
});

test("a project that is still being opened, in its dotted folder, is not shared", async () => {
	await fs.mkdir(path.join(root, "data", "projects", ".opening-x", "media"), { recursive: true });
	await fs.writeFile(path.join(root, "data", "projects", ".opening-x", "media", "a.mp4"), video());
	await upload("two", "b", video());
	expect(await names(stored("two", "b"))).toBe(1);
});

test("a duplicated project shares its media whatever their size", async () => {
	await upload("one", "a", video(1, 100));
	await copy("two", "a", stored("one", "a"), true);
	expect(await names(stored("two", "a"))).toBe(2);
});

test("a file of the person is copied, so writing over it later changes no project; a second project shares that copy", async () => {
	const own = path.join(root, "own.mp4");
	await fs.writeFile(own, video());
	await copy("one", "a", own);
	await copy("two", "b", own);
	expect([await names(own), await names(stored("one", "a"))]).toEqual([1, 2]);
	await fs.writeFile(own, video(9));
	expect(await fs.readFile(stored("one", "a"))).toEqual(video());
	expect(await fs.readFile(stored("two", "b"))).toEqual(video());
});

test("what was kept for a file still counts when another project starts or stops sharing it", async () => {
	await upload("one", "a", video());
	const before = await fs.stat(stored("one", "a"));
	await upload("two", "b", video());
	const revision = mediaRevision(await fs.stat(stored("one", "a")));
	expect(revision).toBe(mediaRevision(before));
	// Kept by a version that also wrote the change time.
	expect(isMediaRevision(`${revision}:${before.ctimeMs}`, revision)).toBe(true);
	expect(isMediaRevision(`${revision}5`, revision)).toBe(false);
	expect(isMediaRevision(undefined, revision)).toBe(false);
});
