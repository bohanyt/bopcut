import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET, POST } from "@/app/api/agent/templates/route";
import { addTemplateFile, type SameName } from "./add-file";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import type { TemplateFile } from "./file";
import { ownFileUrl, renameOwn, saveOwn, useOwnTemplates } from "./own";
import { fieldChoices, toTemplateFile } from "./save";

const before = process.env.AGENT_WORKSPACE;
const folders: string[] = [];
/** Another computer: a workspace without templates. */
const elsewhere = async () => {
	process.env.AGENT_WORKSPACE = await fs.mkdtemp(path.join(os.tmpdir(), "templates-"));
	folders.push(process.env.AGENT_WORKSPACE);
	useOwnTemplates.setState(useOwnTemplates.getInitialState());
};
let served: ReturnType<typeof spyOn>;
beforeEach(async () => {
	const { PATCH } = await import("@/app/api/agent/templates/route");
	served = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit = {}) =>
		({ GET, POST, PATCH })[(init.method ?? "GET") as "GET"](new Request(`http://localhost:3000${url}`, { ...init, headers: { ...init.headers, host: "localhost:3000" } }))) as typeof fetch);
	await elsewhere();
});
afterEach(async () => {
	served.mockRestore();
	if (before === undefined) delete process.env.AGENT_WORKSPACE;
	else process.env.AGENT_WORKSPACE = before;
	for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
	useOwnTemplates.setState(useOwnTemplates.getInitialState());
});

const FRAME = { width: 1920, height: 1080 };
const { scene } = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: FRAME, locale: "en" });
const STRIP = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 more")}`;
const design = (name: string, out = 0.4): Omit<TemplateFile, "id"> => {
	const { id: _, ...file } = toTemplateFile({
		content: scene, id: "any", name, group: "names", frame: FRAME, timing: { in: 0.7, out }, strip: STRIP,
		fields: fieldChoices(scene).filter(({ on }) => on).map(({ id, set }) => ({ id, name: id, set })),
	});
	return file;
};
/** Its file, as the person downloads it. */
const download = async (id: string) => {
	const response = await fetch(ownFileUrl(id));
	expect([response.status, response.headers.get("content-disposition")]).toEqual([200, `attachment; filename*=UTF-8''${encodeURIComponent(id)}.bopcut-template.json`]);
	return new File([await response.text()], `${id}.bopcut-template.json`);
};
const never = async (): Promise<SameName> => { throw new Error("asked"); };
const names = async () => ((await (await fetch("/api/agent/templates")).json()) as { templates: { id: string; name: string }[] }).templates.map(({ id, name }) => [id, name]);

test("a downloaded template is the same one on another computer, with its pictures of it playing", async () => {
	const made = await saveOwn(design("Judul Épisode"));
	const file = await download(made.id);
	await elsewhere();
	const added = await addTemplateFile(file, never);
	expect(added).toEqual({ head: { ...made, strip: added!.head.strip! }, known: false });
	expect(await names()).toEqual([["judul-épisode", "Judul Épisode"]]);
	// Once more: it is there already, also under a name they gave it.
	expect((await addTemplateFile(file, never))!.known).toBe(true);
	await renameOwn(made.id, "Pembuka");
	expect(await addTemplateFile(file, never)).toMatchObject({ known: true, head: { id: made.id, name: "Pembuka" } });
	expect(await names()).toHaveLength(1);
});

test("another design of the same name is asked about: in its place, under a name of its own, or left out", async () => {
	await saveOwn(design("Opener", 0.9));
	const file = await download("opener");
	await elsewhere();
	const here = await saveOwn(design("opener"));
	const asked: string[] = [];
	const say = (choice: SameName) => async (name: string) => { asked.push(name); return choice; };
	expect(await addTemplateFile(file, say(null))).toBeNull();
	expect(await names()).toEqual([["opener", "opener"]]);
	expect((await addTemplateFile(file, say("new")))!.head).toMatchObject({ id: "opener-2", name: "Opener 2", out: 0.9 });
	// In its place it is a newer version of that one, so clips made from it can be updated.
	const { head } = (await addTemplateFile(file, say("replace")))!;
	expect([head.id, head.name, head.out, head.hash === here.hash]).toEqual(["opener", "Opener", 0.9, false]);
	expect([asked, await names()]).toEqual([["opener", "opener", "opener"], [["opener", "Opener"], ["opener-2", "Opener 2"]]]);
});

test("what is no template is refused with the reason, and nothing is saved", async () => {
	const add = (content: string | Uint8Array<ArrayBuffer>) => addTemplateFile(new File([content], "x.json"), never).then(() => "added", (error: Error) => error.message);
	expect(await add("\x89PNG")).toBe("this is not a bopcut template");
	expect(await add("{}")).toBe("this is not a bopcut template");
	expect(await add(JSON.stringify({ ...design("X"), id: "x", v: 2 }))).toBe("this template was made with a newer bopcut");
	expect(await add(new Uint8Array(8 * 1024 * 1024 + 1))).toBe("larger than 8 MB");
	expect(await names()).toEqual([]);
	// Saved by an editor that writes a mark before the text.
	expect(await add(`﻿${JSON.stringify({ ...design("X"), id: "x" })}`)).toBe("added");
});

test("a file that is gone or asked for from another site is not given", async () => {
	expect((await fetch(ownFileUrl("gone"))).status).toBe(404);
	const { id } = await saveOwn(design("Opener"));
	const foreign = await GET(new Request(`http://localhost:3000${ownFileUrl(id)}`, { headers: { host: "localhost:3000", "sec-fetch-site": "cross-site" } }));
	expect(foreign.status).toBe(403);
});
