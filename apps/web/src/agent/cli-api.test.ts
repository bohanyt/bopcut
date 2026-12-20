import { expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { MULTICAM_PROJECT_VERSION } from "@/services/storage/migrations/version";
import { audio, fixture } from "@/timeline/__tests__/compound-fixtures";
import { handleCli } from "./cli-api";
import { readSilencePlan } from "./transcript-view-server";
import { DEFAULT_SILENCE_OPTIONS } from "./silence-plan";

test("the local CLI reads the last project and filters selection without writing", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-test-"));
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const call = (command: string, query = "") =>
		handleCli(new Request(`http://127.0.0.1:3100/api/agent/cli/${command}${query}`), command, workspace);
	try {
		const projectDir = path.join(workspace, "projects", "demo");
		await fs.mkdir(projectDir, { recursive: true });
		await fs.writeFile(path.join(projectDir, "project.json"), "{}");
		const snapshot = { projectId: "demo", ready: true, syncedAt: "test", notes: [{ id: "one", text: "Check the cut" }] };
		await fs.writeFile(path.join(workspace, "project.json"), JSON.stringify(snapshot));
		await fs.writeFile(path.join(workspace, "selection.json"), JSON.stringify({ projectId: "demo", playhead: 3 }));
		const before = await fs.readdir(workspace);
		expect(await (await call("status")).json()).toEqual({ projectId: "demo", snapshot });
		expect(await (await call("notes")).json()).toEqual({ projectId: "demo", notes: snapshot.notes, syncedAt: "test" });
		expect(await (await call("selection")).json()).toEqual({ selection: { projectId: "demo", playhead: 3 } });
		expect(await (await call("selection", "?projectId=other")).json()).toEqual({ selection: null });
		expect(await fs.readdir(workspace)).toEqual(before);
		// A selection file cut short by a write, or not an object, is no selection rather than an error.
		for (const broken of ['{"projectId": "de', "[]", "3"]) {
			await fs.writeFile(path.join(workspace, "selection.json"), broken);
			const response = await call("selection");
			expect([response.status, await response.json()]).toEqual([200, { selection: null }]);
		}
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("preferences are not served, and requests from another origin are refused", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-prefs-test-"));
	const endpoint = "http://localhost:3100/api/agent/cli/";
	try {
		await fs.writeFile(path.join(workspace, "PREFERENCES.md"), "Use plain captions.");
		const prefs = await handleCli(new Request(endpoint + "prefs"), "prefs", workspace);
		expect(prefs.status).toBe(404);
		expect(JSON.stringify(await prefs.json())).not.toContain("plain captions");
		const foreign = await handleCli(new Request(endpoint + "status", { headers: { Origin: "http://localhost:4100" } }), "status", workspace);
		expect(foreign.status).toBe(403);
	} finally {
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("transcript view reads the saved root and media without a workspace snapshot", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-transcript-view-"));
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const call = (media?: string, part: Record<string, string> = {}) => {
		const params = new URLSearchParams({ projectId: "demo", ...(media && { media }), ...part });
		return handleCli(new Request(`http://localhost:3100/api/agent/cli/transcript-view?${params}`), "transcript-view", workspace);
	};
	try {
		const project = path.join(workspace, "projects", "demo");
		const projectFile = path.join(project, "project.json");
		const metadata = path.join(project, "media", "_metadata");
		await fs.mkdir(metadata, { recursive: true });
		const [root] = fixture();
		root.tracks.main.elements = [];
		root.tracks.overlay = [];
		const { params: _params, ...clip } = audio("voice", 3, 5);
		const metadataHeader = { id: "demo", name: "Saved fixture" };
		const tracks = { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [clip] }] };
		const current = { version: CURRENT_PROJECT_VERSION, metadata: metadataHeader,
			scenes: [{ ...root, tracks }], currentSceneId: root.id };
		await fs.writeFile(projectFile, JSON.stringify(current));
		await fs.writeFile(path.join(metadata, "media-voice.json"),
			JSON.stringify({ name: "Recording", duration: 8, words: [{ text: "hello", start: 1, end: 2 }] }));
		await fs.writeFile(path.join(metadata, "other.json"), JSON.stringify({ name: "Recording", duration: 2 }));
		const timeline = await call();
		expect(timeline.headers.get("content-type")).toBe("text/plain; charset=utf-8");
		expect(await timeline.text()).toContain("4-5 |1-2 +4 #1 hello");
		const source = await (await call("media-voice")).text();
		expect(source).toContain("1-2 +1 #1 hello");
		expect(source).toContain("Recording [media-voice]");
		expect(await (await call("other")).text()).toContain("[no words stored]");
		expect(await (await call("Recording")).json()).toMatchObject({ error: "More than one media file has this name. Use a media ID: media-voice, other." });
		expect((await call("missing")).status).toBe(400);
		expect(await (await call("media-voice", { find: "Hello!" })).text()).toContain("> 1-2 [1-2 hello]");
		expect(await (await call("media-voice", { from: "3", to: "6" })).text()).toContain("# No known words 3-6");
		expect(await (await call(undefined, { from: "4", to: "4.5" })).text()).toContain("4-5 |1-2 +0 #1 hello");
		for (const [media, part, error] of [["media-voice", { from: "9" }, "it ends at 8s"], ["media-voice", { from: "5", to: "2" }, "with to after from"],
			["media-voice", { from: "x" }, "as seconds"], [undefined, { find: "hello" }, "Pass media with find"], ["media-voice", { find: "?!" }, "the words to look for"]] as const) {
			const refused = await call(media, part);
			expect(refused.status).toBe(400);
			expect(await refused.json()).toMatchObject({ error: expect.stringContaining(error) });
		}
		expect(await fs.readdir(workspace)).toEqual(["projects"]);

		const legacy = JSON.stringify({
			...current, version: 22,
			scenes: [{ ...root, tracks: [{ ...root.tracks.main, isMain: true },
				{ ...root.tracks.audio[0], elements: [{ ...clip, startTime: 3, duration: 5, params: {} }] }] }],
		});
		await fs.writeFile(projectFile, legacy);
		expect(await (await call()).text()).toContain("4-5 |1-2 +4 #1 hello");
		expect(await fs.readFile(projectFile, "utf8")).toBe(legacy);

		// A project with a multicam clip has a version of its own.
		await fs.writeFile(projectFile, JSON.stringify({ ...current, version: MULTICAM_PROJECT_VERSION }));
		expect(await (await call()).text()).toContain("4-5 |1-2 +4 #1 hello");

		await fs.writeFile(projectFile, JSON.stringify({ ...current, version: MULTICAM_PROJECT_VERSION + 1 }));
		expect(await (await call()).json()).toMatchObject({ error: expect.stringContaining("unsupported version") });
		const invalid = { ...tracks, audio: [{ ...tracks.audio[0], elements: [{ ...clip, duration: null }] }] };
		await fs.writeFile(projectFile, JSON.stringify({ ...current, scenes: [{ ...root, tracks: invalid }] }));
		expect(await (await call()).json()).toMatchObject({ error: expect.stringContaining("invalid clip timing") });
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("silence-plan reads the saved timeline and returns frame-exact cut ops, last first", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-silence-"));
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const call = (query: Record<string, string>) => handleCli(new Request(
		`http://127.0.0.1:3100/api/agent/cli/silence-plan?${new URLSearchParams(query)}`), "silence-plan", workspace);
	try {
		const project = path.join(workspace, "projects", "demo");
		const metadata = path.join(project, "media", "_metadata");
		await fs.mkdir(metadata, { recursive: true });
		const [root] = fixture();
		root.tracks.main.elements = [];
		root.tracks.overlay = [];
		const { params: _params, ...clip } = audio("voice", 0, 8);
		const tracks = { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [clip] }] };
		await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
			metadata: { id: "demo", name: "Saved fixture" }, scenes: [{ ...root, tracks }], currentSceneId: root.id }));
		await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Recording", duration: 8,
			words: [{ text: "hello", start: 1, end: 2 }, { text: "world", start: 3, end: 4 }] }));
		const result = await (await call({ projectId: "demo" })).json();
		expect(result.ops).toEqual([{ op: "cut", start: 63 / 30, end: 87 / 30 }, { op: "cut", start: 0, end: 27 / 30 }]);
		expect(result.cuts.map(({ kind }: { kind: string }) => kind)).toEqual(["lead", "gap"]);
		expect((await (await call({ projectId: "demo", lead: "0", minGap: "1.5" })).json()).ops).toEqual([]);
		// A part: only its cuts, the one over its edge shortened to it on a whole frame.
		const part = await (await call({ projectId: "demo", from: "2.5", to: "6" })).json();
		expect(part).toMatchObject({ range: { from: 2.5, to: 6 }, ops: [{ op: "cut", start: 2.5, end: 87 / 30 }], removed: 0.4 });
		expect((await (await call({ projectId: "demo", to: "0.5" })).json()).ops).toEqual([{ op: "cut", start: 0, end: 0.5 }]);
		expect((await call({ projectId: "demo", from: "5", to: "4" })).status).toBe(400);
		expect((await call({ projectId: "demo", pad: "-1" })).status).toBe(400);
		expect((await call({})).status).toBe(400);
		expect(await fs.readdir(workspace)).toEqual(["projects"]);
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("silence-plan refines the stored words from the sound's pauses and keeps voice out of its cuts (#1159)", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-voice-"));
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	try {
		const project = path.join(workspace, "projects", "demo");
		const metadata = path.join(project, "media", "_metadata");
		await fs.mkdir(metadata, { recursive: true });
		const [root] = fixture();
		root.tracks.main.elements = [];
		root.tracks.overlay = [];
		const { params: _params, ...clip } = audio("voice", 0, 8);
		const tracks = { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [clip] }] };
		await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
			metadata: { id: "demo", name: "Saved fixture" }, scenes: [{ ...root, tracks }], currentSceneId: root.id }));
		// Contiguous words, as long-form recognisers give them: "hello" runs over the pause after it.
		await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Recording", duration: 8, diskFile: "media-voice.wav",
			words: [{ text: "hello", start: 1, end: 2.6 }, { text: "world", start: 2.6, end: 4 }] }));
		await fs.writeFile(path.join(project, "media", "media-voice.wav"), "");
		const read: string[] = [];
		const options = { ...DEFAULT_SILENCE_OPTIONS, lead: false };
		const plan = (readPauses: (file: string) => Promise<[number, number][]>, audioCheck = true) =>
			readSilencePlan("demo", options, new AbortController().signal, { audioCheck, readPauses: async (file) => { read.push(path.basename(file)); return readPauses(file); } });
		// The voice stops at 2.0 and starts again at 3.0: the pause between the words is cut.
		const heard = await plan(async () => [[0, 1], [2, 3], [4, Infinity]]);
		expect(heard.ops).toEqual([{ op: "cut", start: 63 / 30, end: 87 / 30 }]);
		expect(heard.audio).toEqual({ checked: ["Recording"] });
		expect(read).toEqual(["media-voice.wav"]);
		// Words alone: no pause between them, nothing to cut.
		const unheard = await plan(async () => [], false);
		expect(unheard.ops).toEqual([]);
		expect(unheard.audio).toBe("off");
		expect(read).toHaveLength(1);
		// A file that cannot be read is planned from its words and named.
		const failed = await plan(async () => { throw new Error("ffmpeg failed: broken"); });
		expect(failed.ops).toEqual([]);
		expect(failed.audio).toEqual({ checked: [], failed: [{ media: "Recording", error: "ffmpeg failed: broken" }] });
		// A file that cannot be reached (here a folder in its place) is named too; the plan still comes back.
		await fs.rm(path.join(project, "media", "media-voice.wav"));
		await fs.mkdir(path.join(project, "media", "media-voice.wav"));
		const refused = await plan(async () => [[0, 1], [2, 3], [4, Infinity]]);
		expect(refused.audio).toEqual({ checked: [], failed: [{ media: "Recording", error: "not a file inside its folder" }] });
		expect(refused.ops).toEqual([]);
		// Ignored media is not read.
		read.length = 0;
		await readSilencePlan("demo", { ...options, ignoreMedia: ["Recording"] }, new AbortController().signal, { readPauses: async () => { read.push("x"); return []; } });
		expect(read).toEqual([]);
		// A recording heard on its second audio track (a microphone apart from the mix) is read on that track.
		await fs.rm(path.join(project, "media", "media-voice.wav"), { recursive: true });
		await fs.writeFile(path.join(project, "media", "media-voice.wav"), "");
		await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Recording", duration: 8, diskFile: "media-voice.wav",
			audioTrack: 1, words: [{ text: "hello", start: 1, end: 2.6 }, { text: "world", start: 2.6, end: 4 }] }));
		const heardOn: (number | undefined)[] = [];
		await readSilencePlan("demo", options, new AbortController().signal, { readPauses: async (_file, _signal, track) => { heardOn.push(track); return []; } });
		expect(heardOn).toEqual([1]);
		// A Mix is planned on its own timeline, named in the answer; one the project does not have is refused.
		const quiet = { audioCheck: false, readPauses: async () => [] };
		expect(await readSilencePlan("demo", options, new AbortController().signal, { ...quiet, sceneId: root.id })).toMatchObject({ sceneId: root.id });
		await expect(readSilencePlan("demo", options, new AbortController().signal, { ...quiet, sceneId: "nope" })).rejects.toThrow("list_mixes");
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("a chosen project reads its own snapshot even when the last synced snapshot is unreadable", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-own-"));
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	try {
		await fs.mkdir(path.join(workspace, "projects", "demo"), { recursive: true });
		await fs.writeFile(path.join(workspace, "projects", "demo", "project.json"), "{}");
		await fs.mkdir(path.join(workspace, "sync"));
		const snapshot = { projectId: "demo", syncedAt: "own", notes: [] };
		await fs.writeFile(path.join(workspace, "sync", "demo.json"), JSON.stringify(snapshot));
		await fs.writeFile(path.join(workspace, "project.json"), "{ not json");
		const result = await handleCli(new Request("http://127.0.0.1:3100/api/agent/cli/status?projectId=demo"), "status", workspace);
		expect(await result.json()).toEqual({ projectId: "demo", snapshot });
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("a chosen project falls back to the last snapshot when it is that project's", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-pick-"));
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const call = (command: string, id: string) =>
		handleCli(new Request(`http://127.0.0.1:3100/api/agent/cli/${command}?projectId=${id}`), command, workspace);
	try {
		for (const id of ["demo", "other"]) {
			await fs.mkdir(path.join(workspace, "projects", id), { recursive: true });
			await fs.writeFile(path.join(workspace, "projects", id, "project.json"), "{}");
		}
		const snapshot = { projectId: "demo", syncedAt: "test", notes: [{ id: "one", text: "Tighten the start" }] };
		await fs.writeFile(path.join(workspace, "project.json"), JSON.stringify(snapshot));
		expect(await (await call("status", "demo")).json()).toEqual({ projectId: "demo", snapshot });
		expect(await (await call("notes", "demo")).json()).toEqual({ projectId: "demo", notes: snapshot.notes, syncedAt: "test" });
		expect(await (await call("status", "other")).json()).toEqual({ projectId: "other", snapshot: null });
		expect(await (await call("notes", "other")).json()).toEqual({ projectId: "other", notes: [], syncedAt: null });
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});

test("reads refuse links that lead out of the workspace", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-link-"));
	const workspace = path.join(root, "workspace");
	const outside = path.join(root, "outside");
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	try {
		await fs.mkdir(path.join(workspace, "projects", "demo"), { recursive: true });
		await fs.writeFile(path.join(workspace, "projects", "demo", "project.json"), "{}");
		await fs.mkdir(outside);
		await fs.writeFile(path.join(outside, "demo.json"), JSON.stringify({ projectId: "demo", notes: [{ id: "secret" }] }));
		await fs.symlink(outside, path.join(workspace, "sync"), "junction");
		const result = await handleCli(new Request("http://127.0.0.1:3100/api/agent/cli/notes?projectId=demo"), "notes", workspace);
		expect(result.status).toBe(500);
		expect(JSON.stringify(await result.json())).not.toContain("secret");
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(root, { recursive: true, force: true });
	}
});

test("a half-written project snapshot falls back to the last synced snapshot of the same project", async () => {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-cli-half-"));
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const call = (query = "") => handleCli(new Request(`http://127.0.0.1:3100/api/agent/cli/status${query}`), "status", workspace);
	try {
		await fs.mkdir(path.join(workspace, "projects", "demo"), { recursive: true });
		await fs.writeFile(path.join(workspace, "projects", "demo", "project.json"), "{}");
		await fs.mkdir(path.join(workspace, "sync"));
		await fs.writeFile(path.join(workspace, "sync", "demo.json"), "{ not json");
		const snapshot = { projectId: "demo", syncedAt: "last", notes: [] };
		await fs.writeFile(path.join(workspace, "project.json"), JSON.stringify(snapshot));
		expect(await (await call("?projectId=demo")).json()).toEqual({ projectId: "demo", snapshot });
		expect(await (await call()).json()).toEqual({ projectId: "demo", snapshot });
		const notes = await handleCli(new Request("http://127.0.0.1:3100/api/agent/cli/notes?projectId=demo"), "notes", workspace);
		expect(await notes.json()).toEqual({ projectId: "demo", notes: [], syncedAt: "last" });
		await fs.writeFile(path.join(workspace, "project.json"), "{ not json");
		for (const command of ["status", "notes"]) {
			const plain = await handleCli(new Request(`http://127.0.0.1:3100/api/agent/cli/${command}`), command, workspace);
			expect(plain.status).toBe(404);
			expect((await plain.json()).error).toContain("Open a project in the editor");
		}
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
		await fs.rm(workspace, { recursive: true, force: true });
	}
});
