import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyProjectBetween, usedMediaIds } from "./project-move";
import { mediaRefsOf } from "./projects";

let root: string;
const A = () => path.join(root, "data-a");
const B = () => path.join(root, "data-b");
const exists = (file: string) => fs.stat(file).then(() => true, () => false);

async function seed(id = "p1", { archived = false, missingMedia = false } = {}) {
	const dir = path.join(A(), "projects", id);
	await fs.mkdir(path.join(dir, "media", "_metadata"), { recursive: true });
	await fs.writeFile(path.join(dir, "project.json"), JSON.stringify({
		metadata: { id, name: "Video 1" },
		scenes: [{ tracks: { main: { elements: [{ mediaId: "m1" }, { mediaId: "m2" }] }, overlay: [], audio: [] } }],
	}));
	await fs.writeFile(path.join(dir, "media", "m1.mp4"), Buffer.alloc(5000, 1));
	if (!missingMedia) await fs.writeFile(path.join(dir, "media", "m2.glb"), Buffer.alloc(300, 2));
	await fs.writeFile(path.join(dir, "media", "_metadata", "m1.json"), "{}");
	await fs.writeFile(path.join(dir, "ops.jsonl"), "{}\n");
	if (archived) await fs.writeFile(path.join(A(), "archived-projects.json"), JSON.stringify({ ids: [id, "other"] }));
}

beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "project-move-")); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

describe("moving projects between data folders", () => {
	test("a copy brings every file, keeps the source, and refuses to overwrite", async () => {
		await seed();
		const report = await copyProjectBetween({ from: A(), to: B(), id: "p1" });
		const projectJson = (await fs.stat(path.join(A(), "projects", "p1", "project.json"))).size;
		// project.json, two media, a metadata file (2 bytes) and the op log (3 bytes).
		expect(report).toMatchObject({ id: "p1", name: "Video 1", files: 5, bytes: projectJson + 5000 + 300 + 2 + 3, media: 2, archived: false, workspaceFiles: [] });
		expect(report.retired).toBeUndefined();
		expect((await fs.readFile(path.join(B(), "projects", "p1", "media", "m1.mp4"))).length).toBe(5000);
		expect(await exists(path.join(A(), "projects", "p1", "project.json"))).toBe(true);
		await expect(copyProjectBetween({ from: A(), to: B(), id: "p1" })).rejects.toThrow("the target already has project p1");
		// No staging folder is left behind.
		expect((await fs.readdir(path.join(B(), "projects"))).sort()).toEqual(["p1"]);
	});

	test("a move retires the source like a delete: marker first, folder in the trash, archive entry carried over", async () => {
		await seed("p1", { archived: true });
		const report = await copyProjectBetween({ from: A(), to: B(), id: "p1", move: true, now: () => 42 });
		expect(report.archived).toBe(true);
		expect(report.retired).toBe(path.join(await fs.realpath(A()), "trash", "p1-42"));
		expect(await exists(path.join(A(), "projects", "p1"))).toBe(false);
		expect(await exists(path.join(A(), "trash", "p1-42", "project.json"))).toBe(true);
		expect(JSON.parse(await fs.readFile(path.join(A(), "migrated", "p1.json"), "utf8"))).toEqual({ deleted: true });
		expect(JSON.parse(await fs.readFile(path.join(B(), "archived-projects.json"), "utf8"))).toEqual({ ids: ["p1"] });
		expect(JSON.parse(await fs.readFile(path.join(A(), "archived-projects.json"), "utf8"))).toEqual({ ids: ["other"] });
	});

	test("missing media the timeline uses, a missing project and the same folder are refused, copying nothing", async () => {
		await seed("p1", { missingMedia: true });
		await expect(copyProjectBetween({ from: A(), to: B(), id: "p1" })).rejects.toThrow("missing media the timeline uses (m2)");
		expect(await exists(path.join(B(), "projects", "p1"))).toBe(false);
		await expect(copyProjectBetween({ from: A(), to: B(), id: "nope" })).rejects.toThrow("no project nope");
		await expect(copyProjectBetween({ from: A(), to: A(), id: "p1" })).rejects.toThrow("the same folder");
		await expect(copyProjectBetween({ from: A(), to: B(), id: "../x" })).rejects.toThrow("not a project id");
	});

	test("the workspace's script, brief and clean-takes plan come along when the workspaces differ, never overwriting", async () => {
		await seed();
		const wa = path.join(root, "ws-a");
		const wb = path.join(root, "ws-b");
		await fs.mkdir(path.join(wa, "scripts"), { recursive: true });
		await fs.mkdir(path.join(wa, "briefs"), { recursive: true });
		await fs.mkdir(path.join(wb, "briefs"), { recursive: true });
		await fs.writeFile(path.join(wa, "scripts", "p1.txt"), "line one");
		await fs.writeFile(path.join(wa, "briefs", "p1.json"), "{\"a\":1}");
		await fs.writeFile(path.join(wb, "briefs", "p1.json"), "{\"kept\":true}");
		const report = await copyProjectBetween({ from: A(), to: B(), id: "p1", workspaceFrom: wa, workspaceTo: wb });
		expect(report.workspaceFiles).toEqual(["scripts/p1.txt"]);
		expect(await fs.readFile(path.join(wb, "scripts", "p1.txt"), "utf8")).toBe("line one");
		expect(await fs.readFile(path.join(wb, "briefs", "p1.json"), "utf8")).toBe("{\"kept\":true}");
	});

	test("media ids are read from the whole timeline", () => {
		expect([...usedMediaIds({ scenes: [{ a: { mediaId: "x" }, b: [{ mediaId: "y" }, { mediaId: "x" }] }] })].sort()).toEqual(["x", "y"]);
	});
});

test("the CLI's arguments", async () => {
	const { parseMoveArgs } = await import("../../../../scripts/project-move");
	expect(parseMoveArgs(["--from", "a", "--to", "b", "--projects", "p1, p2", "--move"])).toMatchObject({ from: "a", to: "b", projects: ["p1", "p2"], move: true });
	expect(() => parseMoveArgs(["--from", "a", "--projects", "p1"])).toThrow("Give --from and --to");
	expect(() => parseMoveArgs(["--from", "a", "--to", "b", "--projects", "p1", "--workspace-from", "w"])).toThrow("Give both --workspace-from");
});

test("the LUTs of a clip's effects and of an adjustment layer are files the project uses; none chosen is none (#1809)", () => {
	const project = { scenes: [{ tracks: {
		main: { elements: [{ mediaId: "m1", effects: [{ type: "lut", params: { mediaId: "look" } }, { type: "lut", params: { mediaId: "" } }] }] },
		overlay: [{ elements: [{ type: "effect", params: { mediaId: "night" } }] }], audio: [],
	} }] };
	expect([...usedMediaIds(project)].sort()).toEqual(["look", "m1", "night"]);
	expect([...mediaRefsOf(project)].sort()).toEqual(["look", "m1", "night"]);
});
