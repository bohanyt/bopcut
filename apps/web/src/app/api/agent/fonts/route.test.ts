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
