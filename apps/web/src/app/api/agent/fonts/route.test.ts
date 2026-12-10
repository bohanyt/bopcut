import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { GET, POST } from "./route";
import { GET as GET_FILE } from "./[file]/route";
import { garisBoldItalic } from "@/fonts/font-file-fixture";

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
