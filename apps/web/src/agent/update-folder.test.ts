import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { parseArgs } from "../../scripts/agent";
import { resetSyncStates } from "@/sync/op-log-server";
import { putAwayDraft } from "./draft-queue";
import { handleMcp, type McpOptions } from "./mcp";
import { changeScript, matchFolder } from "./update-folder";

describe("which file of the project a file of the folder is", () => {
	const known = (id: string, ...names: string[]) => ({ id, names });

	test("by its name, whatever the folder is called and however it is written", () => {
		expect(matchFolder({ files: ["v2/Ref.MP4", "v2/new.png"], known: [known("a", "ref.mp4", "v1/ref.mp4")] }))
			.toEqual({ pairs: [{ file: "v2/Ref.MP4", id: "a" }], unsure: [], added: ["v2/new.png"] });
	});

	test("of two with one name, the one in the same folder", () => {
		const both = [known("model", "a.glb", "v1/3d/a.glb"), known("ref", "a.glb", "v1/ref/a.glb")];
		expect(matchFolder({ files: ["v2/ref/a.glb", "v2/3d/a.glb"], known: both }).pairs).toEqual([{ file: "v2/ref/a.glb", id: "ref" }, { file: "v2/3d/a.glb", id: "model" }]);
		// One that is only in another folder is a file of its own once the right one is found.
		expect(matchFolder({ files: ["v2/3d/a.glb", "v2/old/a.glb"], known: [both[0]] })).toEqual({ pairs: [{ file: "v2/3d/a.glb", id: "model" }], unsure: [], added: ["v2/old/a.glb"] });
	});

	test("nothing is guessed when the folders do not tell", () => {
		expect(matchFolder({ files: ["v3/ref.mp4"], known: [known("one", "v1/ref.mp4"), known("two", "v2/ref.mp4")] })).toEqual({ pairs: [], unsure: [{ file: "v3/ref.mp4", ids: ["one", "two"] }], added: [] });
		expect(matchFolder({ files: ["v2/a/x.png", "v2/b/x.png"], known: [known("x", "x.png")] }).unsure.map(({ file }) => file)).toEqual(["v2/a/x.png", "v2/b/x.png"]);
	});
});

describe("the folder's script", () => {
	const now = "A01. One.\nA02. Two.\nA03. Three.";
	test("takes the place of the project's, unless it changes a line that is recorded", () => {
		expect(changeScript({ now, next: `${now.replaceAll("\n", "\r\n")}\r\n`, recorded: new Set() })).toEqual({ state: "same" });
		expect(changeScript({ now, next: now.replace("Three.", "Tree.") + "\nA04. Four.", recorded: new Set(["A01", "A02"]) })).toEqual({ state: "updated", lines: ["A03", "A04"] });
		expect(changeScript({ now, next: now.replace("Two.", "Too.").replace("Three.", "Tree."), recorded: new Set(["A02"]) })).toEqual({ state: "kept", recorded: ["A02"] });
		expect(changeScript({ now, next: "A01. One.", recorded: new Set(["A03"]) })).toEqual({ state: "kept", recorded: ["A03"] });
		expect(changeScript({ now: null, next: now, recorded: new Set(["A01"]) })).toEqual({ state: "updated", lines: ["A01", "A02", "A03"] });
	});
});

describe("on disk, over MCP", () => {
	let root = "", workspace = "", filesRoot = "", media = "";
	const env = process.env.BOPENCUT_DATA;
	const bytes = (value: number, size = 3000) => new Uint8Array(size).fill(value);
	const clip = (id: string, type: "video" | "image" | "audio", mediaId: string) => ({ id, type, mediaId, name: id, startTime: 0, duration: 120000, trimStart: 0, trimEnd: 0, params: {}, ...(type === "audio" && { sourceType: "upload" }) });
	const store = async (id: string, extension: string, data: Uint8Array, details: Record<string, unknown>) => {
		await fs.writeFile(path.join(media, `${id}.${extension}`), data);
		await fs.writeFile(path.join(media, "_metadata", `${id}.json`), JSON.stringify({ id, diskFile: `${id}.${extension}`, size: data.length, ...details }));
	};
	const send = (file: string, data: Uint8Array | string) => fs.mkdir(path.dirname(path.join(filesRoot, file)), { recursive: true }).then(() => fs.writeFile(path.join(filesRoot, file), data));

	beforeAll(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "bopcut-update-")); });
	afterAll(async () => {
		if (env === undefined) delete process.env.BOPENCUT_DATA; else process.env.BOPENCUT_DATA = env;
		await fs.rm(root, { recursive: true, force: true });
	});
	beforeEach(async () => {
		// Another file's tests can have left a project of the same id in memory.
		resetSyncStates();
		const at = await fs.mkdtemp(path.join(root, "case-"));
		process.env.BOPENCUT_DATA = path.join(at, "data"), workspace = path.join(at, "ws"), filesRoot = path.join(at, "files");
		const project = path.join(at, "data", "projects", "p1");
		media = path.join(project, "media");
		await Promise.all([fs.mkdir(path.join(media, "_metadata"), { recursive: true }), fs.mkdir(path.join(workspace, "scripts"), { recursive: true }), fs.mkdir(path.join(filesRoot, "v2"), { recursive: true })]);
		await fs.writeFile(path.join(project, "project.json"), JSON.stringify({
			version: CURRENT_PROJECT_VERSION, metadata: { id: "p1", name: "Film", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z" }, currentSceneId: "s", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 } },
			scenes: [
				{ id: "s", name: "Main", isMain: true, bookmarks: [], tracks: { main: { id: "m", name: "Main", type: "video", elements: [clip("ref-clip", "video", "ref")] }, overlay: [{ id: "o", name: "3D", type: "video", elements: [clip("car-clip", "image", "car")] }], audio: [{ id: "a", name: "Voice", type: "audio", elements: [clip("take-clip", "audio", "take")] }] } },
				{ id: "mix", name: "Short", isMain: false, bookmarks: [], tracks: { main: { id: "m2", name: "Main", type: "video", elements: [clip("ref-short", "video", "ref")] }, overlay: [], audio: [] } },
			],
		}));
		await store("ref", "mp4", bytes(1), { type: "video", name: "Reference", fileName: "ref.mp4" });
		await store("car", "glb", bytes(2), { type: "image", name: "Car", fileName: "car.glb" });
		await store("take", "wav", bytes(3), { type: "audio", name: "Voice 1 · A01", fileName: "Voice 1.wav" });
		// In the project's media, but on no clip.
		await store("spare", "png", bytes(4), { type: "image", name: "Spare", fileName: "spare.png" });
		await fs.writeFile(path.join(workspace, "scripts", "p1.txt"), "A01. One.\nA02. Two.");
	});

	const options = (more: Partial<McpOptions> = {}): McpOptions => ({ editorOpen: async () => false, openHidden: null, applyOnServer: null, waitMs: 0, filesRoot, jobWaitMs: 10_000, ...more });
	const call = async (args: Record<string, unknown>, given = options()) => {
		const response = await handleMcp(new Request("http://127.0.0.1:3000/api/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "update_project", arguments: { projectId: "p1", folder: "v2", ...args } } }) }), workspace, given);
		return (await response.json()).result;
	};
	/** An editor that applies what it is sent, and the drafts it saw. */
	const editor = (result: (op: { mediaId: string }) => Record<string, unknown> = () => ({ ok: true, elements: ["x"], fits: ["kept"] })) => {
		const drafts: { sceneId: string; label: string; ops: { op: string; mediaId: string; asset: unknown }[] }[] = [];
		return { drafts, options: options({ applyOnServer: async (_id, rev) => {
			const draft = JSON.parse(await fs.readFile(path.join(workspace, "drafts", `p1.${rev}.json`), "utf8"));
			drafts.push(draft);
			await putAwayDraft(workspace, rev);
			const results = draft.ops.map(result);
			return { rev, applied: results.some(({ ok }: { ok: boolean }) => ok), results };
		} }) };
	};

	test("only the file that changed is replaced, in every Mix; the takes are not touched", async () => {
		await send("v2/ref.mp4", bytes(9));
		await send("v2/3d/car.glb", bytes(2));
		await send("v2/Voice 1.wav", bytes(8));
		await send("v2/spare.png", bytes(4));
		await send("v2/draft.json", "{}");
		const { drafts, options: open } = editor();
		const answer = (await call({}, open)).structuredContent;
		expect(answer).toMatchObject({ kind: "update", status: "done" });
		expect(answer.result).toEqual({
			folder: "v2", replaced: [{ file: "ref.mp4", name: "Reference", clips: 2 }], unchanged: ["3d/car.glb"], added: ["spare.png"], unsure: [], failed: [], recordings: 1,
			notes: [expect.stringContaining("Voice 1.wav has the name of a recording"), expect.stringContaining("submit_draft")],
		});
		expect(answer.message).toContain("1 replaced, 1 unchanged, 1 not in the project yet");
		expect(drafts.map(({ sceneId, ops }) => [sceneId, ops])).toEqual(["s", "mix"].map((scene) => [scene, [{ op: "replace-media", mediaId: "ref", asset: { path: "v2/ref.mp4", type: "video", name: "Reference" } }]]));
	});

	test("the same folder again changes nothing", async () => {
		await send("v2/ref.mp4", bytes(1));
		await send("v2/car.glb", bytes(2));
		await send("v2/script.txt", "A01. One.\r\nA02. Two.\r\n");
		const { drafts, options: open } = editor();
		const { result } = (await call({}, open)).structuredContent;
		expect(result).toEqual({ folder: "v2", replaced: [], unchanged: ["car.glb", "ref.mp4"], added: [], unsure: [], failed: [], recordings: 1, script: { file: "script.txt", state: "same" } });
		expect(drafts).toEqual([]);
	});

	test("a model is replaced as a model, and one byte is enough to tell", async () => {
		const other = bytes(2);
		other[2999] = 7;
		await send("v2/car.glb", other);
		const { drafts, options: open } = editor(() => ({ ok: false, error: "locked: 1 clip showing this file is locked in the editor" }));
		const { result } = (await call({}, open)).structuredContent;
		expect(drafts[0].ops[0].asset).toEqual({ path: "v2/car.glb", type: "model", name: "Car" });
		expect(result).toMatchObject({ replaced: [], failed: [{ file: "car.glb", error: expect.stringContaining("locked") }] });
	});

	test("a file converted as it came in is known by the file it was made from", async () => {
		await send("v2/ref.mov", bytes(5, 5000));
		const { mtimeMs } = await fs.stat(path.join(filesRoot, "v2", "ref.mov"));
		await store("ref", "mp4", bytes(1), { type: "video", name: "Reference", fileName: "ref.mp4", importedFrom: { name: "v2/ref.mov", size: 5000, lastModified: Math.floor(mtimeMs) } });
		expect((await call({ check: true })).structuredContent).toMatchObject({ unchanged: ["ref.mov"], replaced: [] });
		await fs.utimes(path.join(filesRoot, "v2", "ref.mov"), new Date(), new Date(mtimeMs + 60_000));
		expect((await call({ check: true })).structuredContent).toMatchObject({ unchanged: [], replaced: [{ file: "ref.mov", name: "Reference" }] });
	});

	test("the script changes unless a recorded line would say something else; check writes nothing", async () => {
		const script = () => fs.readFile(path.join(workspace, "scripts", "p1.txt"), "utf8");
		await send("v2/script.txt", "A01. One.\nA02. Two, longer.");
		expect((await call({ check: true })).structuredContent).toMatchObject({ check: true, script: { state: "updated", lines: ["A02"] } });
		expect(await script()).toBe("A01. One.\nA02. Two.");
		expect((await call({})).structuredContent.result.script).toEqual({ file: "script.txt", state: "updated", lines: ["A02"] });
		expect(await script()).toBe("A01. One.\nA02. Two, longer.");
		await send("v2/script.txt", "A01. Won.\nA02. Two, longer.");
		expect((await call({})).structuredContent.result.script).toMatchObject({ state: "kept", lines: ["A01"], note: expect.stringContaining("set_script") });
		expect(await script()).toBe("A01. One.\nA02. Two, longer.");
	});

	test("with no editor to apply it, it says what waits; a folder outside the files is refused", async () => {
		await send("v2/ref.mp4", bytes(9));
		const { result, message } = (await call({})).structuredContent;
		expect(result).toMatchObject({ replaced: [], waiting: { rev: expect.stringMatching(/^mcp-/), files: ["ref.mp4"] } });
		expect(message).toContain("Ask the person to open the project");
		expect((await call({ folder: "../data" })).structuredContent.message).toContain("not under AGENT_FILES_ROOT");
		expect((await call({ folder: "v9", check: true })).content[0].text).toContain("No folder v9");
		expect((await call({ projectId: "nope", check: true })).isError).toBe(true);
	});
});

test("the CLI's options", () => {
	expect(parseArgs(["update-project", "--project-id", "p1", "--folder", "v2", "--check"])).toEqual({ command: "update-project", input: { origin: "http://127.0.0.1:3000", projectId: "p1", folder: "v2", check: true }, timeoutMs: 1_800_000 });
	expect(() => parseArgs(["update-project", "--project-id", "p1"])).toThrow("--folder DIR");
});
