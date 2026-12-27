import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET, POST } from "../../../app/api/storage/[...slug]/route";
import { repairProject } from "./damaged";
import { sweepLeftBehind } from "./files";
import { keepVersion } from "./versions";

let root: string;
const previous = process.env.BOPENCUT_DATA;
beforeAll(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "damaged-project-")); process.env.BOPENCUT_DATA = root; });
afterAll(async () => { if (previous === undefined) delete process.env.BOPENCUT_DATA; else process.env.BOPENCUT_DATA = previous; await fs.rm(root, { recursive: true, force: true }); });

const file = (id: string, name = "project.json") => path.join(root, "projects", id, name);
const project = (id: string, clips: number) => ({ version: 31, metadata: { id, name: `Film ${id}`, duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() }, currentSceneId: "main", scenes: [{ id: "main", isMain: true, tracks: { main: { elements: Array.from({ length: clips }, (_, i) => ({ id: `e${i}` })) }, overlay: [], audio: [] } }] });
async function store(id: string, clips: number) { await fs.mkdir(path.dirname(file(id)), { recursive: true }); await fs.writeFile(file(id), JSON.stringify(project(id, clips))); }
const call = async (method: "GET" | "POST", ...slug: string[]) => (await { GET, POST }[method](new Request(`http://localhost/api/storage/${slug.join("/")}`, { method }), { params: Promise.resolve({ slug }) })).json();

test("a project whose file is damaged stays in the list, and goes on from its latest version that can be read", async () => {
	for (const id of ["whole", "cut-off", "bare"]) await store(id, 2);
	await keepVersion("cut-off", { kind: "draft", now: () => Date.parse("2026-12-01T10:00:00Z") });
	await store("cut-off", 5);
	const unreadable = await keepVersion("cut-off", { kind: "draft", now: () => Date.parse("2026-12-02T10:00:00Z") });
	await fs.writeFile(file("cut-off", `versions/${unreadable!.version.id}.json.gz`), "");
	expect(await call("GET", "projects")).toHaveLength(3);
	// What a lost write leaves: a file of its size, all zeros; and one that is empty.
	const zeros = Buffer.alloc(300);
	await fs.writeFile(file("cut-off"), zeros);
	await fs.writeFile(file("bare"), "");
	const list = await call("GET", "projects");
	expect(list).toHaveLength(3);
	expect(list).toContainEqual({ damaged: { id: "cut-off", name: "Film cut-off", versionAt: "2026-12-01T10:00:00.000Z" } });
	expect(list).toContainEqual({ damaged: { id: "bare", name: "Film bare", versionAt: null } });

	expect(await call("POST", "projects", "cut-off", "repair")).toEqual({ repaired: true });
	expect(JSON.parse(await fs.readFile(file("cut-off"), "utf8")).scenes[0].tracks.main.elements).toHaveLength(2);
	const kept = (await fs.readdir(path.dirname(file("cut-off")))).filter((name) => name.startsWith("project-damaged-"));
	expect(kept).toHaveLength(1);
	expect((await fs.readFile(file("cut-off", kept[0]))).equals(zeros)).toBe(true);
	expect((await call("GET", "projects")).filter((each: object) => "damaged" in each)).toHaveLength(1);

	// Nothing to go back to, or nothing wrong: the files stay as they are.
	expect(await call("POST", "projects", "bare", "repair")).toEqual({ repaired: false });
	expect(await fs.readFile(file("bare"), "utf8")).toBe("");
	expect(await call("POST", "projects", "whole", "repair")).toEqual({ repaired: false });
	expect(await call("POST", "projects", "nobody", "repair")).toEqual({ repaired: false });
});

test("an earlier version that cannot be written leaves the project listed as damaged, to be tried again", async () => {
	await store("no-room", 2);
	await keepVersion("no-room", { kind: "draft" });
	await fs.writeFile(file("no-room"), "");
	const damaged = async () => (await call("GET", "projects")).some((each: { damaged?: { id: string } }) => each.damaged?.id === "no-room");
	expect(await damaged()).toBe(true);
	const real = fs.writeFile;
	const full = spyOn(fs, "writeFile").mockImplementation((async (...args: Parameters<typeof real>) => {
		if (String(args[0]).includes("project.json.")) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
		return real(...args);
	}) as typeof real);
	try {
		await repairProject("no-room").then(() => { throw new Error("it was written"); }, (error) => expect(error.code).toBe("ENOSPC"));
	} finally {
		full.mockRestore();
	}
	expect(await damaged()).toBe(true);
	expect((await fs.readdir(path.dirname(file("no-room")))).filter((name) => name.startsWith("project-damaged-"))).toEqual([]);
	expect(await repairProject("no-room")).toBe(true);
	expect(await damaged()).toBe(false);
});

test("what a stopped server left half arrived goes a day later, and nothing else", async () => {
	const uploads = path.join(root, "uploads"), projects = path.join(root, "projects"), now = Date.now() + 25 * 60 * 60 * 1000, fresh = new Date(now);
	const upload = (name: string) => path.join(uploads, name), left = [upload(`p.m.${randomUUID()}.tmp`), path.join(projects, `.opening-${randomUUID()}`)];
	const stays = [upload(`p.n.${randomUUID()}.tmp`), upload("notes.txt"), path.join(projects, `.opening-${randomUUID()}`), path.join(projects, "whole")];
	await fs.mkdir(uploads, { recursive: true });
	for (const each of [...left, ...stays]) if (each.startsWith(uploads)) await fs.writeFile(each, "half"); else await fs.mkdir(each, { recursive: true });
	for (const each of [stays[0], stays[2]]) await fs.utimes(each, fresh, fresh);
	// A link to stored media has that media's old date: it is as new as the link itself.
	const linked = upload(`p.o.${randomUUID()}.tmp`), old = new Date(2020, 0, 1);
	await fs.writeFile(linked, "whole");
	await fs.utimes(linked, old, old);
	await sweepLeftBehind(Date.now(), 0);
	const there = async (files: string[]) => Promise.all(files.map((each) => fs.stat(each).then(() => true, () => false)));
	await sweepLeftBehind(now, now - 60_000);
	expect(await there([linked, ...left])).toEqual([true, true, true]);
	await sweepLeftBehind(now, 0);
	expect(await there([linked, ...left])).toEqual([false, false, false]);
	expect(await there(stays)).toEqual([true, true, true, true]);
});
