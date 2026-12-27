import { afterAll, beforeAll, expect, test } from "bun:test";
import { link, mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { appFolder, clearRemakeable, folderSize, FRAMES_IN_USE_MS, storageUsage } from "./usage";

let root: string;
let data: string;
let workspace: string;
const saved = process.env.BOPENCUT_DATA;

async function file(at: string, bytes: number) {
	await mkdir(path.dirname(at), { recursive: true });
	await writeFile(at, new Uint8Array(bytes));
}

beforeAll(async () => {
	root = await mkdtemp(path.join(os.tmpdir(), "bopcut-usage-"));
	data = path.join(root, "data");
	workspace = path.join(root, "workspace");
	process.env.BOPENCUT_DATA = data;
	for (const [id, name, media] of [["small", "Small one", 1000], ["big", "Big one", 50_000]] as const) {
		await file(path.join(data, "projects", id, "media", "m.mp4"), media);
		await file(path.join(data, "projects", id, "versions", "1.json"), 300);
		await writeFile(path.join(data, "projects", id, "project.json"), JSON.stringify({ metadata: { id, name }, scenes: [] }));
	}
	await mkdir(path.join(data, "projects", ".opening-x"), { recursive: true });
	await file(path.join(data, "proxies", "a.mp4"), 7000);
	await file(path.join(workspace, "frames", "old", "0.jpg"), 4000);
	await file(path.join(workspace, "frames", "new", "0.jpg"), 2000);
	await file(path.join(workspace, "exports", "video.mp4"), 9000);
	await file(path.join(data, "trash", "gone-1734000000000", "media", "x.mp4"), 3000);
	await file(path.join(data, "trash", "someone-elses.txt"), 10);
	const old = new Date(Date.now() - FRAMES_IN_USE_MS - 60_000);
	await utimes(path.join(workspace, "frames", "old"), old, old);
});
afterAll(async () => {
	if (saved === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = saved;
	await rm(root, { recursive: true, force: true });
});

test("each project's size, biggest first, and what bopcut makes again, measured on asking (#1995)", async () => {
	// A small bopcut folder: measuring the one the tests run in walks every installed package.
	const app = path.join(root, "installed");
	await file(path.join(app, "script", "start-local.mjs"), 20);
	await file(path.join(app, "apps", "web", "server.js"), 500);
	const usage = await storageUsage({ workspace, from: path.join(app, "apps", "web") });
	expect(usage.projects.map(({ id, name, versions }) => ({ id, name, versions }))).toEqual([
		{ id: "big", name: "Big one", versions: 300 },
		{ id: "small", name: "Small one", versions: 300 },
	]);
	// The folder as Explorer counts it: every file in it, the summary bopcut keeps beside the timeline too.
	for (const project of usage.projects) expect(project.bytes).toBe((await folderSize(path.join(data, "projects", project.id))).bytes);
	expect(usage.projects[0].bytes).toBeGreaterThan(50_300);
	expect(usage).toMatchObject({ proxies: 7000, frames: 6000, exports: 9000, trash: 3010, app: { bytes: 520, whole: true }, shared: 0, whole: true });
});

test("media that two projects share counts for each, and once too often is told (#419)", async () => {
	const second = path.join(data, "projects", "small", "media", "shared.mp4");
	await link(path.join(data, "projects", "big", "media", "m.mp4"), second);
	const usage = await storageUsage({ workspace, from: root });
	expect(usage.projects.every(({ bytes }) => bytes > 50_000)).toBe(true);
	expect(usage.shared).toBe(50_000);
	await rm(second);
});

test("Clear takes pictures for agents older than a few minutes, and deleted projects; nothing else", async () => {
	expect(await clearRemakeable("frames", { workspace })).toBe(4000);
	expect(await readdir(path.join(workspace, "frames"))).toEqual(["new"]);
	expect(await clearRemakeable("trash", { workspace })).toBe(3000);
	expect(await readdir(path.join(data, "trash"))).toEqual(["someone-elses.txt"]);
	expect(await readdir(path.join(workspace, "exports"))).toEqual(["video.mp4"]);
});

test("a walk that runs out of time says its size is at least that, and bopcut's folder is the one with its launcher", async () => {
	expect(await folderSize(path.join(data, "projects"), { deadline: 0 })).toEqual({ bytes: 0, whole: false });
	expect(await folderSize(path.join(root, "nothing-here"))).toEqual({ bytes: 0, whole: true });
	await file(path.join(root, "app", "script", "start-local.mjs"), 10);
	await file(path.join(root, "app", "workspace", "big.mp4"), 5000);
	await mkdir(path.join(root, "app", "builds", "abc", "server"), { recursive: true });
	expect(await appFolder(path.join(root, "app", "builds", "abc", "server"))).toBe(path.join(root, "app"));
	expect(await appFolder(root)).toBeNull();
	expect(await folderSize(path.join(root, "app"), { skip: [path.join(root, "app", "workspace")] })).toEqual({ bytes: 10, whole: true });
});
