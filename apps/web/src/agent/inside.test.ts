import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { fileInside, insidePath, isFolderInside } from "./inside";

test("a path that leads out of the folder is refused alike, whether something is there or not", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "inside-")), files = path.join(root, "files"), refused = "not a file inside its folder";
	try {
		await fs.mkdir(path.join(files, "art"), { recursive: true });
		await fs.mkdir(path.join(root, "other"));
		await fs.writeFile(path.join(root, "other", "there.txt"), "");
		await fs.writeFile(path.join(files, "own.txt"), "");
		// A junction needs no rights on Windows.
		await fs.symlink(path.join(root, "other"), path.join(files, "out"), "junction");
		for (const file of ["../other/there.txt", "../other/not-there.txt", "../other", "../gone/file.txt", "art/../../other/there.txt", "out/there.txt", "out", "art", "."]) await expect(fileInside(files, file)).rejects.toThrow(refused);
		expect(await fileInside(files, "gone.txt")).toBeNull();
		expect(await fileInside(path.join(root, "gone"), "../other/there.txt")).toBeNull();
		for (const file of ["own.txt", "art/../own.txt"]) expect(await fileInside(files, file)).toBe(path.join(await fs.realpath(files), "own.txt"));
		expect(await Promise.all(["art", ".", "own.txt", "gone", "..", "../other", "../gone", "out"].map((folder) => isFolderInside(files, folder)))).toEqual([true, true, false, false, false, false, false, false]);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

describe("inside", () => {
	test("win32 drive root and media folder", () => {
		const p = path.win32;
		expect(insidePath("D:\\", "a\\b.mp4", p)).toBe(p.resolve("D:\\", "a\\b.mp4"));
		expect(() => insidePath("D:\\", "C:\\a", p)).toThrow();
		expect(() => insidePath("D:\\media", p.normalize("D:\\..\\x"), p)).toThrow();
		expect(insidePath("D:\\media", "..data\\x", p)).toBe(p.resolve("D:\\media", "..data\\x"));
		expect(() => insidePath("D:\\media", "D:\\media2\\x", p)).toThrow();
	});

	test("posix root and media folder", () => {
		const p = path.posix;
		expect(insidePath("/", "a/b.mp4", p)).toBe(p.resolve("/", "a/b.mp4"));
		expect(() => insidePath("/media", "/a", p)).toThrow();
		expect(() => insidePath("/media", p.normalize("/../x"), p)).toThrow();
		expect(insidePath("/media", "..data/x", p)).toBe(p.resolve("/media", "..data/x"));
		expect(() => insidePath("/media", "/media2/x", p)).toThrow();
	});
});
