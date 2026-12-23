import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleCli } from "@/agent/cli-api";
import { handleMcp, type McpOptions } from "@/agent/mcp";
import { addWakeTab, resetWake } from "@/agent/wake-server";
import { resetTakeWords, showStoredWords, type TakeWordsEditor } from "@/recording/take-words";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { fixture } from "@/timeline/__tests__/compound-fixtures";

let root: string, workspace: string;
const saved: Record<string, string | undefined> = {};
const metadataFile = (id: string) => path.join(workspace, "projects", "demo", "media", "_metadata", `${id}.json`);
const metadata = async (id: string) => JSON.parse(await fs.readFile(metadataFile(id), "utf8"));
const talk = { id: "talk", name: "Talk.mp4", type: "video", duration: 60, diskFile: "talk.mp4", fileType: "video/mp4", hasAudio: true };

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "stored-words-"));
	workspace = path.join(root, "workspace");
	for (const name of ["BOPENCUT_DATA", "GROQ_API_KEY", "BOPENCUT_GROQ_KEY_FILE"]) {
		saved[name] = process.env[name];
		delete process.env[name];
	}
	process.env.BOPENCUT_DATA = workspace;
	const project = path.join(workspace, "projects", "demo");
	await fs.mkdir(path.dirname(metadataFile("talk")), { recursive: true });
	const [scene] = fixture();
	await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
		metadata: { id: "demo", name: "Demo", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
		scenes: [scene], currentSceneId: scene.id }));
	await fs.writeFile(path.join(project, "media", "talk.mp4"), "x");
	await fs.writeFile(metadataFile("still"), JSON.stringify({ name: "Still.png", type: "image" }));
	await fs.writeFile(metadataFile("mute"), JSON.stringify({ name: "Mute.mp4", type: "video", hasAudio: false }));
});
beforeEach(() => fs.writeFile(metadataFile("talk"), JSON.stringify(talk)));
afterAll(async () => {
	resetWake();
	resetTakeWords();
	for (const [name, value] of Object.entries(saved)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	await fs.rm(root, { recursive: true, force: true });
});

/** The service answers these words; `asked` holds what it was sent. */
const asked: FormData[] = [];
const service = (said: string[], meanwhile?: () => Promise<unknown>): McpOptions => ({
	jobWaitMs: 5000,
	words: {
		env: { GROQ_API_KEY: "k" },
		encode: async () => ({ audio: new Uint8Array([1]), silences: [] }),
		fetchImpl: (async (_url: string, init: RequestInit) => {
			asked.push(init.body as FormData);
			await meanwhile?.();
			return Response.json({ words: said.map((word, n) => ({ word, start: n, end: n + 0.5 })) });
		}) as unknown as typeof fetch,
	},
});
const call = async (name: string, args: Record<string, unknown>, options: McpOptions = {}) => {
	const request = new Request("http://127.0.0.1:3117/api/mcp", {
		method: "POST", headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { projectId: "demo", ...args } } }),
	});
	return (await (await handleMcp(request, workspace, { words: { env: {} }, ...options })).json()).result;
};

test("with no tab open, get_words stores a recording's words, and read_transcript finds them", async () => {
	const { structuredContent } = await call("get_words", { media: "Talk.mp4", language: "id" }, service(["Halo", "sungai", "Nil"]));
	expect(structuredContent).toMatchObject({ kind: "words", status: "done", result: { media: "Talk.mp4", mediaId: "talk", words: 3 } });
	expect(structuredContent.message).toContain("read_transcript");
	// Only how many: the words themselves can be most of an agent's context.
	expect(JSON.stringify(structuredContent)).not.toContain("sungai");
	expect(asked.at(-1)!.get("language")).toBe("id");
	// The rest of what is stored with the recording stays.
	expect(await metadata("talk")).toEqual({ ...talk, words: [{ text: "Halo", start: 0, end: 0.5 }, { text: "sungai", start: 1, end: 1.5 }, { text: "Nil", start: 2, end: 2.5 }] });
	expect((await call("read_transcript", { media: "talk", find: "sungai" })).content[0].text).toContain("sungai");
});

test("a recording that has words keeps them, unless it is to be heard again", async () => {
	await call("get_words", { media: "talk" }, service(["One", "two"]));
	const count = asked.length;
	expect((await call("get_words", { media: "talk" }, service(["Other"]))).structuredContent).toMatchObject({ status: "done", result: { words: 2, already: true } });
	expect(asked.length).toBe(count);
	expect((await call("get_words", { media: "talk", again: true }, service(["Other"]))).structuredContent.result.words).toBe(1);
	expect((await metadata("talk")).words).toEqual([{ text: "Other", start: 0, end: 0.5 }]);
	// Nothing said is an answer too.
	expect((await call("get_words", { media: "talk", again: true }, service([]))).structuredContent.message).toContain("Nobody speaks");
});

test("an open tab is told, and shows the words without a reload", async () => {
	const heard: unknown[] = [];
	const remove = addWakeTab(workspace, { projectId: "demo", id: "tab1", mode: "editor", wake: () => {}, send: (event, data) => { if (event === "words") heard.push(data); } });
	await call("get_words", { media: "talk" }, service(["Halo"]));
	remove();
	expect(heard).toEqual([{ mediaId: "talk" }]);

	const shown: unknown[] = [];
	const editor: TakeWordsEditor = {
		media: { getAssets: () => [], setMediaWords: (change) => { shown.push(change); } },
		project: { getActiveOrNull: () => ({ metadata: { id: "demo" } }) },
	};
	const read = async ({ id }: { projectId: string; id: string }) => (await metadata(id)).words;
	await showStoredWords(editor, "demo", heard[0], read);
	expect(shown).toEqual([{ id: "talk", words: [{ text: "Halo", start: 0, end: 0.5 }] }]);
	// Another project was opened meanwhile, or the event says nothing: nothing is shown.
	await showStoredWords(editor, "other", heard[0], read);
	await showStoredWords(editor, "demo", {}, read);
	expect(shown).toHaveLength(1);
});

test("without a key, or with one the service refuses, the agent gets words for the person, and the open tab asks too", async () => {
	const told: unknown[] = [];
	const remove = addWakeTab(workspace, { projectId: "demo", id: "tab1", mode: "editor", wake: () => {}, send: (event, data) => { if (event === "speech-key") told.push(data); } });
	const port = process.env.PORT;
	process.env.PORT = "3004";
	try {
		const answers = (status: number, message: string): McpOptions => {
			const heard = service([]);
			return { ...heard, words: { ...heard.words, fetchImpl: (async () => Response.json({ error: { message } }, { status })) as unknown as typeof fetch } };
		};
		const missing = (await call("get_words", { media: "talk" }, { jobWaitMs: 5000 })).structuredContent.message;
		for (const part of ["https://aistudio.google.com/apikey", "https://console.groq.com/keys", "http://127.0.0.1:3004/?tab=setup#speech-key", "stop and wait", "not in this chat"]) expect(missing).toContain(part);
		expect((await call("get_words", { media: "talk" }, answers(401, "Invalid API Key"))).structuredContent.message).toContain("refused the key saved");
		expect((await call("get_words", { media: "talk" }, answers(400, "API key not valid."))).structuredContent.message).toContain("refused the key saved");
		// Another refusal is not about the key.
		expect((await call("get_words", { media: "talk" }, answers(400, "Too noisy"))).structuredContent.message).toContain("Too noisy");
	} finally {
		remove();
		if (port === undefined) delete process.env.PORT;
		else process.env.PORT = port;
	}
	expect(told).toEqual([{ refused: false }, { refused: true }, { refused: true }]);
	expect((await metadata("talk")).words).toBeUndefined();
});

test("what cannot be heard says why, and stores nothing", async () => {
	const refused = async (args: Record<string, unknown>, options?: McpOptions) => {
		const { isError, structuredContent } = await call("get_words", args, { jobWaitMs: 5000, ...options });
		expect(isError).toBe(true);
		return structuredContent.message as string;
	};
	expect(await refused({ media: "talk" })).toContain("speech-to-text key");
	expect(await refused({ media: "Nope.mp4" })).toContain("No project media matches");
	expect(await refused({ media: "Still.png" })).toContain("has no sound");
	expect(await refused({ media: "mute" })).toContain("has no sound");
	expect(await refused({ media: "talk", language: "Indonesian" })).toContain("2 or 3 lowercase letters");
	// The words heard on one audio track are not stored once the person chose another, nor for a file taken out.
	expect(await refused({ media: "talk" }, service(["Halo"], () => fs.writeFile(metadataFile("talk"), JSON.stringify({ ...talk, audioTrack: 1 }))))).toContain("Another audio track");
	expect((await metadata("talk")).words).toBeUndefined();
	expect(await refused({ media: "talk" }, service(["Halo"], () => fs.rm(metadataFile("talk"))))).toContain("was removed from the project");
});

test("the command line asks the same of the server", async () => {
	const post = (query: string, body: unknown) => handleCli(new Request(`http://127.0.0.1:3117/api/agent/cli/words${query}`, { method: "POST", body: JSON.stringify(body) }), "words", workspace);
	await fs.writeFile(metadataFile("talk"), JSON.stringify({ ...talk, words: [{ text: "Halo", start: 0, end: 0.5 }] }));
	expect(await (await post("?projectId=demo", { media: "talk", again: false })).json()).toEqual({ media: "Talk.mp4", mediaId: "talk", words: 1, already: true });
	expect((await post("?projectId=demo", {})).status).toBe(400);
	expect((await post("", { media: "talk" })).status).toBe(400);
});

test("without media, the only recording with sound is meant; with several, they are named", async () => {
	expect((await call("get_words", {}, service(["Halo"]))).structuredContent).toMatchObject({ status: "done", result: { media: "Talk.mp4", words: 1 } });
	await fs.writeFile(metadataFile("second"), JSON.stringify({ name: "Voice.wav", type: "audio", duration: 5 }));
	try {
		const { structuredContent } = await call("get_words", {}, service(["Halo"]));
		expect(structuredContent.status).toBe("failed");
		expect(JSON.stringify(structuredContent)).toContain("Voice.wav");
		expect(JSON.stringify(structuredContent)).not.toContain("Mute.mp4");
	} finally {
		await fs.rm(metadataFile("second"));
	}
});

test("a guide topic under another name is answered, not the index", async () => {
	const answer = async (args: Record<string, unknown>) => (await call("guide", { projectId: undefined, ...args })).content[0].text as string;
	const steps = await answer({ topic: "captions" });
	expect(await answer({ items: ["topic.captions"] })).toBe(steps);
	expect(await answer({ topic: "topic: captions" })).toBe(steps);
	expect(await answer({})).toContain("Jobs:");
});
