import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { GET, POST } from "./route";
import { GET as GET_FILE } from "./[file]/route";
import { garisBoldItalic, nameTable, os2Table, sfnt } from "@/fonts/font-file-fixture";

async function inWorkspace(run: (workspace: string) => Promise<void>) {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "workspace-fonts-"));
	const previous = process.env.AGENT_WORKSPACE;
	process.env.AGENT_WORKSPACE = workspace;
	try {
		await run(workspace);
	} finally {
		if (previous === undefined) delete process.env.AGENT_WORKSPACE;
		else process.env.AGENT_WORKSPACE = previous;
		await fs.rm(workspace, { recursive: true, force: true });
	}
}

const upload = (bytes: Uint8Array<ArrayBuffer>, name: string, headers: Record<string, string> = {}) => {
	const form = new FormData();
	form.append("file", new File([bytes], name));
	return POST(new Request("http://localhost:3000/api/agent/fonts", { method: "POST", headers: { host: "localhost:3000", ...headers }, body: form }));
};
const file = (name: string) =>
	GET_FILE(new Request(`http://localhost:3000/api/agent/fonts/${encodeURIComponent(name)}`, { headers: { host: "localhost:3000" } }), { params: Promise.resolve({ file: name }) });

test("an added font file is listed by the family it names and served as a font", async () => {
	await inWorkspace(async (workspace) => {
		expect(await (await GET(new Request("http://localhost:3000/api/agent/fonts", { headers: { host: "localhost:3000" } }))).json()).toEqual([]);
		const { ttf, woff } = garisBoldItalic();
		const added = await upload(ttf, "Garis-BoldItalic.ttf");
		expect(added.status).toBe(200);
		const font = await added.json();
		expect(font).toMatchObject({ family: "Garis", weight: 700, style: "italic", file: "Garis-BoldItalic.ttf" });
		await upload(woff, "Garis-BoldItalic.woff");
		// A file put in the folder by hand (an agent) is listed too; one that is not a font is not.
		await fs.writeFile(path.join(workspace, "fonts", "notes.ttf"), "not a font");
		const listed = (await (await GET(new Request("http://localhost:3000/api/agent/fonts", { headers: { host: "localhost:3000" } }))).json()) as { file: string; family: string }[];
		expect(listed.map((entry) => [entry.family, entry.file])).toEqual([
			["Garis", "Garis-BoldItalic.ttf"],
			["Garis", "Garis-BoldItalic.woff"],
		]);
		const served = await file("Garis-BoldItalic.ttf");
		expect(served.status).toBe(200);
		expect(served.headers.get("content-type")).toBe("font/ttf");
		expect(new Uint8Array(await served.arrayBuffer())).toEqual(ttf);
	});
});

test("only font files are taken, only from the editor, and only files in the folder are served", async () => {
	await inWorkspace(async (workspace) => {
		const { ttf } = garisBoldItalic();
		expect((await upload(new TextEncoder().encode("<svg/>"), "logo.ttf")).status).toBe(415);
		expect((await upload(ttf, "Garis.ttf", { origin: "https://elsewhere.example" })).status).toBe(403);
		// A path in the name is dropped: the file lands in the fonts folder.
		expect((await upload(ttf, "../../Garis.ttf")).status).toBe(200);
		expect(await fs.readdir(path.join(workspace, "fonts"))).toEqual(["Garis.ttf"]);
		await fs.writeFile(path.join(workspace, "secret.ttf"), ttf);
		expect((await file("../secret.ttf")).status).toBe(404);
		expect((await file("..\secret.ttf")).status).toBe(404);
		expect((await file("Garis.txt")).status).toBe(404);
		expect((await file("missing.ttf")).status).toBe(404);
	});
});

test("fonts in a pack's fonts/ folder are listed after the workspace's and served from the pack", async () => {
	await inWorkspace(async (workspace) => {
		const { ttf, woff } = garisBoldItalic();
		const pack = path.join(workspace, "packs", "short-form");
		await fs.mkdir(path.join(pack, "fonts", "extra"), { recursive: true });
		await fs.writeFile(path.join(pack, "pack.json"), JSON.stringify({ name: "Short-form basics" }));
		await fs.writeFile(path.join(pack, "fonts", "Garis-BoldItalic.ttf"), ttf);
		// Only fonts/ itself is read, and a folder without pack.json is not a pack.
		await fs.writeFile(path.join(pack, "fonts", "extra", "Garis-BoldItalic.woff"), woff);
		await fs.mkdir(path.join(workspace, "packs", "loose", "fonts"), { recursive: true });
		await fs.writeFile(path.join(workspace, "packs", "loose", "fonts", "Garis.ttf"), ttf);
		// Nor is a linked folder (here to a pack inside this workspace).
		await fs.symlink(pack, path.join(workspace, "packs", "linked"), "junction");
		await upload(woff, "Garis-BoldItalic.woff");
		const listed = (await (await GET(new Request("http://localhost:3000/api/agent/fonts", { headers: { host: "localhost:3000" } }))).json()) as { file: string; family: string }[];
		expect(listed.map((entry) => [entry.family, entry.file])).toEqual([
			["Garis", "Garis-BoldItalic.woff"],
			["Garis", "pack~short-form~Garis-BoldItalic.ttf"],
		]);
		const served = await file("pack~short-form~Garis-BoldItalic.ttf");
		expect(served.status).toBe(200);
		expect(new Uint8Array(await served.arrayBuffer())).toEqual(ttf);
		// Not served either (#1310): a font of a folder that is not a listed pack.
		for (const name of [
			"pack~short-form~extra/Garis-BoldItalic.woff", "pack~..~Garis.ttf", "pack~short-form~..\\pack.json", "pack~short-form~pack.json",
			"pack~loose~Garis.ttf", "pack~linked~Garis-BoldItalic.ttf",
		]) {
			expect((await file(name)).status).toBe(404);
		}
	});
});

test("a pack's fonts in a linked folder, or a linked font file, are neither listed nor served", async () => {
	await inWorkspace(async (workspace) => {
		const { ttf } = garisBoldItalic();
		// Fonts somewhere else on the computer (here a folder of this workspace, so the test cleans it up).
		const elsewhere = path.join(workspace, "elsewhere");
		await fs.mkdir(elsewhere, { recursive: true });
		await fs.writeFile(path.join(elsewhere, "Garis.ttf"), ttf);
		const shared = path.join(workspace, "packs", "shared");
		await fs.mkdir(shared, { recursive: true });
		await fs.writeFile(path.join(shared, "pack.json"), JSON.stringify({ name: "Shared" }));
		await fs.symlink(elsewhere, path.join(shared, "fonts"), "junction");
		const own = path.join(workspace, "packs", "own");
		await fs.mkdir(path.join(own, "fonts"), { recursive: true });
		await fs.writeFile(path.join(own, "pack.json"), JSON.stringify({ name: "Own" }));
		await fs.writeFile(path.join(own, "fonts", "Garis-BoldItalic.ttf"), ttf);
		// A linked file needs a right Windows does not give every account: then that part is not checked.
		const fileLink = await fs.symlink(path.join(elsewhere, "Garis.ttf"), path.join(own, "fonts", "Linked.ttf")).then(() => true, () => false);
		const listed = (await (await GET(new Request("http://localhost:3000/api/agent/fonts", { headers: { host: "localhost:3000" } }))).json()) as { file: string }[];
		expect(listed.map((entry) => entry.file)).toEqual(["pack~own~Garis-BoldItalic.ttf"]);
		expect((await file("pack~own~Garis-BoldItalic.ttf")).status).toBe(200);
		expect((await file("pack~shared~Garis.ttf")).status).toBe(404);
		if (fileLink) expect((await file("pack~own~Linked.ttf")).status).toBe(404);
	});
});

test("the workspace's own fonts folder may be a link: its fonts are listed and served", async () => {
	await inWorkspace(async (workspace) => {
		const { ttf } = garisBoldItalic();
		// The owner's choice (here a folder of this workspace, so the test cleans it up).
		const mine = path.join(workspace, "my-fonts");
		await fs.mkdir(mine, { recursive: true });
		await fs.writeFile(path.join(mine, "Garis-BoldItalic.ttf"), ttf);
		await fs.symlink(mine, path.join(workspace, "fonts"), "junction");
		const listed = (await (await GET(new Request("http://localhost:3000/api/agent/fonts", { headers: { host: "localhost:3000" } }))).json()) as { file: string }[];
		expect(listed.map((entry) => entry.file)).toEqual(["Garis-BoldItalic.ttf"]);
		expect((await file("Garis-BoldItalic.ttf")).status).toBe(200);
	});
});

test("a font of another family or weight with the same file name is added beside the first; the same font again replaces it", async () => {
	await inWorkspace(async (workspace) => {
		const font = (family: string, weight = 400) => sfnt({ name: nameTable([{ platform: 3, language: 0x409, id: 1, text: family }]), "OS/2": os2Table({ weight, italic: false }) });
		const files = async (bytes: Uint8Array<ArrayBuffer>, name = "Regular.ttf") => ((await (await upload(bytes, name)).json()) as { family: string; file: string });
		expect(await files(font("One"))).toMatchObject({ family: "One", file: "Regular.ttf" });
		expect(await files(font("Two"), "regular.ttf")).toMatchObject({ family: "Two", file: "regular (2).ttf" });
		expect(await files(font("One", 700))).toMatchObject({ family: "One", weight: 700, file: "Regular (3).ttf" });
		expect(await files(font("One"))).toMatchObject({ family: "One", file: "Regular.ttf" });
		expect(await files(font("Two"))).toMatchObject({ family: "Two", file: "regular (2).ttf" });
		expect(await fs.readdir(path.join(workspace, "fonts"))).toHaveLength(3);
	});
});
