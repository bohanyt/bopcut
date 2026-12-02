import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { withToolScratch } from "./process";
import { privateToolFolders, servedFile } from "./tool-scratch";

const names = ["TMPDIR", "TMP", "TEMP", "HOME", "USERPROFILE"] as const;
let root: string;
let saved: (string | undefined)[];
const links: string[] = [];

/** A folder link that works without extra rights on Windows (a junction) and elsewhere (a symlink). */
async function link(target: string, at: string) {
	await fs.symlink(target, at, "junction");
	links.push(at);
}

function useFolders(temp: string, home: string) {
	process.env.TMPDIR = process.env.TMP = process.env.TEMP = temp;
	process.env.HOME = process.env.USERPROFILE = home;
}

beforeEach(async () => {
	root = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "tool-scratch-")));
	saved = names.map((name) => process.env[name]);
});
afterEach(async () => {
	names.forEach((name, i) => {
		if (saved[i] === undefined) delete process.env[name];
		else process.env[name] = saved[i];
	});
	// Remove the links first, so removing the test folder never follows one.
	for (const at of links.splice(0)) await fs.rm(at, { force: true }).catch(() => fs.rmdir(at));
	await fs.rm(root, { recursive: true, force: true });
});

test("tool scratch is not made inside a files root that is reached through a linked folder and does not exist yet", async () => {
	await fs.mkdir(path.join(root, "real"));
	await fs.mkdir(path.join(root, "home"));
	await link(path.join(root, "real"), path.join(root, "linked"));
	// The files root and the temp folder are the same place under two paths, and neither exists yet.
	const filesRoot = path.join(root, "linked", "files");
	useFolders(path.join(root, "real", "files", "tmp"), path.join(root, "home"));
	const scratch = await withToolScratch(undefined, filesRoot, async (temp) => fs.realpath(temp));
	// It goes to the home folder instead (some runtimes read that from the system, not from HOME).
	expect(path.relative(path.join(root, "real"), scratch)).toMatch(/^\.\./);
	expect(path.relative(path.join(root, "linked"), scratch)).toMatch(/^\.\./);
	await expect(fs.access(path.join(root, "real", "files"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("a files root linked onto tool scratch after it was checked stops the tool before it runs", async () => {
	await fs.mkdir(path.join(root, "tmp"));
	await fs.mkdir(path.join(root, "home"));
	useFolders(path.join(root, "tmp"), path.join(root, "home"));
	const [privateRoot] = await privateToolFolders();
	const filesRoot = path.join(root, "files");
	const lstat = fs.lstat.bind(fs);
	const spy = spyOn(fs, "lstat").mockImplementation((async (target: string, ...rest: unknown[]) => {
		if (target === privateRoot && !links.includes(filesRoot)) await link(privateRoot, filesRoot);
		return (lstat as (...args: unknown[]) => unknown)(target, ...rest);
	}) as unknown as typeof fs.lstat);
	let ran = false;
	try {
		await expect(withToolScratch(undefined, filesRoot, async () => { ran = true; })).rejects.toThrow(/inside the files root/);
	} finally {
		spy.mockRestore();
	}
	expect(links).toContain(filesRoot);
	expect(ran).toBe(false);
});

test("the file route serves linked media but not a link into private tool scratch", async () => {
	await fs.mkdir(path.join(root, "tmp"));
	await fs.mkdir(path.join(root, "home"));
	await fs.mkdir(path.join(root, "files"));
	await fs.mkdir(path.join(root, "cache"));
	await fs.writeFile(path.join(root, "cache", "clip.mp4"), "media");
	useFolders(path.join(root, "tmp"), path.join(root, "home"));
	const filesRoot = path.join(root, "files");
	await link(path.join(root, "cache"), path.join(filesRoot, "cache"));
	await withToolScratch(undefined, filesRoot, async (temp) => {
		await fs.writeFile(path.join(temp, "cookies.txt"), "secret");
		await link(temp, path.join(filesRoot, "peek"));
		expect(await servedFile(path.join(filesRoot, "peek", "cookies.txt"))).toBeNull();
		expect(await servedFile(path.join(filesRoot, "peek"))).toBeNull();
		await fs.rm(path.join(filesRoot, "peek"), { force: true }).catch(() => fs.rmdir(path.join(filesRoot, "peek")));
	});
	expect(await servedFile(path.join(filesRoot, "cache", "clip.mp4"))).toBe(path.join(root, "cache", "clip.mp4"));
});
