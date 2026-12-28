import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { howToStart, parseArgs } from "./agent";

test("no command or --help prints the usage and exits 0; an unknown command still fails", () => {
	const run = (...args: string[]) => {
		const result = Bun.spawnSync([process.execPath, path.join(import.meta.dir, "agent.ts"), ...args], { stdout: "pipe", stderr: "pipe" });
		return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
	};
	for (const args of [[], ["--help"], ["-h"], ["help"], ["view", "--help"]]) {
		const { code, out } = run(...args);
		expect({ args, code }).toEqual({ args, code: 0 });
		expect(out).toStartWith("Use: bun run agent <status|");
	}
	expect(run("transcript", "--help").out).toStartWith("Use: bun run agent transcript <url>");
	const unknown = run("nonsense");
	expect(unknown.code).toBe(1);
	expect(unknown.err).toContain("Use: bun run agent <status|");
});

test("a copy without packages is started by its launcher, not by installing them", async () => {
	const copy = await mkdtemp(path.join(tmpdir(), "bopcut-copy-"));
	try {
		expect(howToStart("3000", copy)).toMatch(/shortcut or .*(bopcut\.cmd|start-local\.mjs)/);
		expect(howToStart("3000", copy)).not.toContain("next dev");
		await mkdir(path.join(copy, "node_modules"));
		expect(howToStart("3100", copy)).toContain("next dev --turbopack -H 127.0.0.1 -p 3100");
	} finally {
		await rmdir(path.join(copy, "node_modules")).catch(() => {});
		await rmdir(copy);
	}
});

test("draft takes ops from a file or reads an earlier draft; guide takes one topic", async () => {
	const folder = await mkdtemp(path.join(tmpdir(), "bopcut-ops-"));
	const file = path.join(folder, "ops.json");
	try {
		await writeFile(file, JSON.stringify([{ op: "delete", match: { agentId: "A" } }]));
		expect(parseArgs(["draft", "--project-id", "demo", "--file", file, "--label", "Cut", "--based-on", "t1", "--atomic", "--on-conflict", "keep"])).toMatchObject({
			command: "draft", timeoutMs: 120_000,
			input: { projectId: "demo", draft: { label: "Cut", basedOn: "t1", atomic: true, onConflict: "keep", ops: [{ op: "delete" }] } },
		});
		expect(parseArgs(["draft", "--project-id", "demo", "--rev", "r1", "--detail", "full"])).toMatchObject({ input: { rev: "r1", detail: "full" } });
		for (const wrong of [["draft", "--file", file], ["draft", "--project-id", "demo"], ["draft", "--project-id", "demo", "--file", file, "--rev", "r1"]]) {
			expect(() => parseArgs(wrong)).toThrow("Use draft --project-id ID");
		}
		expect(() => parseArgs(["draft", "--project-id", "demo", "--file", path.join(folder, "none.json")])).toThrow("Could not read the ops");
	} finally {
		await unlink(file);
		await rmdir(folder);
	}
	expect(parseArgs(["guide", "cut"])).toMatchObject({ command: "guide", topic: "cut" });
	expect(parseArgs(["projects"])).toMatchObject({ command: "projects" });
	expect(() => parseArgs(["guide", "cut", "set"])).toThrow("Use guide [TOPIC]");
});

test("transcript CLI parses its source, language, range, timeout and project", () => {
	expect(parseArgs(["transcript", "https://example.com/video", "--lang", "es", "--range", "1:02-1:03.5",
		"--timeout", "12", "--project-id", "demo"])).toMatchObject({
		command: "transcript", projectId: "demo", timeoutMs: 12000,
		request: { url: "https://example.com/video", language: "es", range: { start: 62, end: 63.5 } },
	});
	expect(() => parseArgs(["transcript"])).toThrow("transcript <url>");
	expect(() => parseArgs(["transcript", "file:///example"])).toThrow("http(s)");
	expect(() => parseArgs(["transcript", "https://example.com/video", "--range", "3-2"])).toThrow("--range");
	expect(() => parseArgs(["transcript", "https://example.com/video", "--lang", ".*"])).toThrow("--lang");
});

test("transcript CLI leaves its workspace and tool scratch empty", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "transcript-cli-"));
	const workspace = path.join(root, "workspace");
	const fixture = path.join(root, "fake-captions.js");
	await mkdir(workspace);
	await writeFile(fixture, `
		const { writeFileSync, readFileSync } = require("node:fs");
		const path = require("node:path");
		const args = process.argv.slice(2);
		const info = args.indexOf("--load-info-json");
		if (info < 0) console.log(JSON.stringify({
			id: "demo", extractor_key: "Example", subtitles: { en: [{ ext: "vtt", data: "fixture" }] },
		}));
		else {
			const file = args[info + 1];
			JSON.parse(readFileSync(file, "utf8"));
			writeFileSync(path.join(path.dirname(file), "captions.en.vtt"),
				"WEBVTT\\n\\n00:01.000 --> 00:02.000\\nExample caption\\n");
		}
	`);
	const jobs = path.join(root, ".bopencut-tool-jobs" + (process.getuid ? "-" + process.getuid() : ""), ".retrieval-jobs");
	try {
		const result = Bun.spawnSync([process.execPath, path.join(import.meta.dir, "agent.ts"), "transcript",
			"https://example.com/video", "--timeout", "8"], { timeout: 10_000, env: { ...process.env,
			AGENT_WORKSPACE: workspace, AGENT_FILES_ROOT: workspace, BOPENCUT_ALLOW_PRIVATE_URLS: "1",
			BOPENCUT_YTDLP: '"' + process.execPath + '" "' + fixture + '"', TMPDIR: root, TMP: root, TEMP: root,
		} });
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout.toString()).cues).toEqual([{ start: 1, end: 2, text: "Example caption" }]);
		expect(await readdir(workspace)).toEqual([]);
		expect(await readdir(jobs)).toEqual([]);
	} finally {
		await unlink(fixture);
		await rmdir(workspace);
		await rmdir(jobs);
		await rmdir(path.dirname(jobs));
		await rmdir(root);
	}
}, 12_000);

test("the read-only commands share project and timeout options", () => {
	for (const command of ["status", "selection", "notes"] as const) {
		expect(parseArgs([command, "--project-id", "project", "--timeout", "12", "--url", "http://localhost:3100"]))
			.toEqual({ command, projectId: "project", timeoutMs: 12000, origin: "http://localhost:3100" });
	}
});

test("find-media takes words, a type, a folder and a limit, and needs no project", () => {
	expect(parseArgs(["find-media", "--query", "crowd night", "--type", "video", "--folder", "footage", "--limit", "5"]))
		.toEqual({ command: "find-media", search: { query: "crowd night", type: "video", folder: "footage", limit: 5 }, timeoutMs: 30_000 });
	expect(parseArgs(["find-media"])).toMatchObject({ command: "find-media", search: {} });
	expect(() => parseArgs(["find-media", "--type", "gif"])).toThrow("Use find-media");
	expect(() => parseArgs(["find-media", "--limit", "0"])).toThrow("Use find-media");
});

test("candidates needs a project, and --propose names a file or - for stdin", () => {
	expect(parseArgs(["candidates", "--project-id", "p"])).toEqual({ command: "candidates", projectId: "p", timeoutMs: 30_000 });
	expect(parseArgs(["candidates", "--project-id", "p", "--propose", "-"])).toMatchObject({ propose: "-" });
	expect(parseArgs(["candidates", "--project-id", "p", "--propose", "ideas.json"])).toMatchObject({ propose: "ideas.json" });
	expect(parseArgs(["candidates", "--project-id", "p", "--media", "Stream"])).toMatchObject({ media: "Stream" });
	expect(() => parseArgs(["candidates"])).toThrow("Use candidates --project-id ID");
});

test("silence-plan needs a project and passes its options to the server", () => {
	expect(parseArgs(["silence-plan", "--project-id", "p", "--min-gap", "0.3", "--pad", "0.05", "--keep-fillers", "--tail",
		"--ignore-media", "Music,SFX"])).toMatchObject({
		command: "silence-plan", projectId: "p", silence: { minGap: "0.3", pad: "0.05", fillers: "0", tail: "1", ignore: "Music,SFX" },
	});
	expect(parseArgs(["silence-plan", "--project-id", "p", "--json"])).toMatchObject({ silence: {} });
	expect(parseArgs(["silence-plan", "--project-id", "p", "--no-audio-check"])).toMatchObject({ silence: { audio: "0" } });
	expect(() => parseArgs(["silence-plan"])).toThrow("Use silence-plan --project-id ID");
	expect(parseArgs(["beats", "--project-id", "p", "--media", "Song,Bed"])).toMatchObject({ command: "beats", projectId: "p", media: "Song,Bed", timeoutMs: 120_000 });
	expect(parseArgs(["beats", "--project-id", "p", "--json"])).toMatchObject({ command: "beats", projectId: "p" });
	expect(() => parseArgs(["beats"])).toThrow("Use beats --project-id ID");
	expect(parseArgs(["words", "--project-id", "p", "--media", "Talk.mp4", "--language", "id"])).toMatchObject({ command: "words", projectId: "p", post: { media: "Talk.mp4", language: "id", again: false }, timeoutMs: 1_800_000 });
	expect(() => parseArgs(["words", "--project-id", "p"])).toThrow("Use words --project-id ID --media NAME");
	expect(() => parseArgs(["beats", "--project-id", "p", "--media", " , "])).toThrow("Use beats --project-id ID");
});

test("clean-takes needs a project and passes its options to the server", () => {
	expect(parseArgs(["clean-takes", "--project-id", "p", "--gap", "0.5", "--track", "VO clean", "--media", "Voice 1,Voice 2", "--no-captions"])).toMatchObject({
		command: "clean-takes", projectId: "p", media: "Voice 1,Voice 2", silence: { gap: "0.5", track: "VO clean", captions: "0" },
	});
	expect(() => parseArgs(["clean-takes"])).toThrow("Use clean-takes --project-id ID");
});

test("versions lists a project's earlier versions, and --save keeps it as it is now", () => {
	expect(parseArgs(["versions", "--project-id", "p"])).toMatchObject({ command: "versions", projectId: "p" });
	expect(parseArgs(["versions", "--project-id", "p"])).not.toHaveProperty("post");
	expect(parseArgs(["versions", "--project-id", "p", "--save", "Before the intro"])).toMatchObject({ command: "versions", post: { name: "Before the intro" } });
	expect(() => parseArgs(["versions"])).toThrow("Use versions --project-id ID [--save NAME]");
});

test("read-timeline, apply-ops and read-changes need a project and pass their options", async () => {
	expect(parseArgs(["read-timeline", "--project-id", "p", "--element-ids", "a,b"])).toMatchObject({ command: "read-timeline", projectId: "p", silence: { elementIds: "a,b" } });
	expect(parseArgs(["read-changes", "--project-id", "p", "--after", "12"])).toMatchObject({ command: "read-changes", silence: { after: "12" } });
	expect(() => parseArgs(["read-changes", "--project-id", "p", "--after", "x"])).toThrow("--after SEQ");
	const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const dir = await mkdtemp(path.join(tmpdir(), "cli-ops-"));
	try {
		const file = path.join(dir, "ops.json");
		await writeFile(file, JSON.stringify([{ op: "element.set", sceneId: "s", trackId: "t", elementId: "e", field: "name", from: "a", to: "b" }]));
		expect(parseArgs(["apply-ops", "--project-id", "p", "--file", file, "--force"])).toMatchObject({ command: "apply-ops", post: { force: true, ops: [{ op: "element.set" }] } });
		await writeFile(file, JSON.stringify({ ops: [] }));
		expect(() => parseArgs(["apply-ops", "--project-id", "p", "--file", file])).toThrow("holds no ops");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
	expect(() => parseArgs(["apply-ops", "--project-id", "p"])).toThrow("--file");
	expect(() => parseArgs(["read-timeline"])).toThrow("Use read-timeline --project-id ID");
});

test("mixes lists a project's Mixes, and export takes the one to render", () => {
	expect(parseArgs(["mixes", "--project-id", "p"])).toMatchObject({ command: "mixes", projectId: "p" });
	expect(() => parseArgs(["mixes"])).toThrow("Use mixes --project-id ID.");
	expect(parseArgs(["angles", "--project-id", "p"])).toMatchObject({ command: "angles", projectId: "p" });
	expect(() => parseArgs(["angles"])).toThrow("Use angles --project-id ID.");
	expect(parseArgs(["export", "--project-id", "p", "--scene-id", "short-1", "--preview"])).toMatchObject({ command: "export", request: { sceneId: "short-1", size: 540 } });
	expect(() => parseArgs(["export", "--scene-id", "a/b"])).toThrow("sceneId must be the id of one of the project's scenes");
});

test("the CLI rejects deferred commands, unexpected options, and remote addresses", () => {
	expect(() => parseArgs(["changes"])).toThrow("status|selection|notes");
	expect(() => parseArgs(["prefs"])).toThrow("status|selection|notes");
	expect(() => parseArgs(["notes", "--fps", "30"])).toThrow("Unknown option");
	expect(() => parseArgs(["status", "--timeout", "0"])).toThrow("timeout");
	expect(() => parseArgs(["status", "--url", "https://example.com"])).toThrow("local editor origin");
});

test("range view validates limits and requires exactly one source", () => {
	expect(parseArgs(["view", "--project-id", "demo", "--from", "10", "--to", "25"])).toMatchObject({
		command: "view", request: { from: 10, to: 25, rows: 8 },
	});
	expect(parseArgs(["view", "--file", "demo.mp4", "--from", "0", "--to", "2", "--rows", "2"])).toMatchObject({
		command: "file-view", file: "demo.mp4", rangeView: { from: 0, to: 2, rows: 2 },
	});
	expect(() => parseArgs(["view", "--from", "0", "--to", "1"])).toThrow("either --project-id");
	expect(() => parseArgs(["view", "--project-id", "demo", "--from", "0", "--to", "121"])).toThrow("120 seconds");
	expect(() => parseArgs(["transcript-view", "--project-id", "demo", "--media", "name", "--timeline"])).toThrow("transcript-view");
	expect(parseArgs(["transcript-view", "--project-id", "demo", "--media", "name", "--find", "gol gol", "--from", "3600"])).toMatchObject({ media: "name", silence: { find: "gol gol", from: "3600" } });
	expect(() => parseArgs(["transcript-view", "--project-id", "demo", "--find", "gol"])).toThrow("--media NAME [--find WORDS]");
	expect(parseArgs(["transcript-view", "--project-id", "demo", "--sounds"])).toMatchObject({ silence: { sounds: "true" } });
	expect(() => parseArgs(["transcript-view", "--project-id", "demo", "--media", "name", "--find", "gol", "--sounds"])).toThrow("[--sounds]");
	expect(() => parseArgs(["transcript-view", "--project-id", "demo", "--from", "soon"])).toThrow("--from SECONDS");
});

test("finished review requires a project and file and permits opting out of pictures", () => {
	expect(parseArgs(["review", "--project-id", "demo", "--file", "out.mp4", "--pictures", "none"]))
		.toMatchObject({ command: "review", projectId: "demo", file: "out.mp4", pictures: false, timeoutMs: undefined });
	expect(parseArgs(["review", "--project-id", "demo", "--file", "out.mp4", "--timeout", "300"])).toMatchObject({ timeoutMs: 300000 });
	expect(() => parseArgs(["review", "--file", "out.mp4"])).toThrow("--project-id");
	expect(() => parseArgs(["review", "--project-id", "demo", "--file", "out.mp4", "--pictures", "all"])).toThrow("--pictures none");
});

test("import reads the bundle file and sends it, waiting up to 30 minutes by default (#1158)", async () => {
	const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const dir = await mkdtemp(path.join(tmpdir(), "cli-import-"));
	try {
		const file = path.join(dir, "bundle.json");
		await writeFile(file, JSON.stringify({ name: "Part 2", width: 1080, height: 1920, assets: [], main: [], audio: [], overlay: [] }));
		expect(parseArgs(["import", "--file", file])).toMatchObject({ command: "import", bundle: { name: "Part 2" }, timeoutMs: 1_800_000 });
		expect(parseArgs(["import", "--file", file, "--timeout", "60"])).toMatchObject({ timeoutMs: 60_000 });
		// The server takes 1 s at least.
		expect(() => parseArgs(["import", "--file", file, "--timeout", "0.5"])).toThrow("at least 1 second");
		await writeFile(file, "{");
		expect(() => parseArgs(["import", "--file", file])).toThrow("Could not read the bundle");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
	expect(() => parseArgs(["import"])).toThrow("Use import --file");
});

test("editor-timeline needs a project and one of the two editors", () => {
	expect(parseArgs(["editor-timeline", "--project-id", "p", "--for", "resolve", "--scene-id", "s"])).toMatchObject({ command: "editor-timeline", projectId: "p", post: { target: "resolve", sceneId: "s" } });
	expect(parseArgs(["editor-timeline", "--project-id", "p", "--for", "premiere"])).toMatchObject({ post: { target: "premiere" } });
	expect(() => parseArgs(["editor-timeline", "--project-id", "p"])).toThrow("--for premiere|resolve");
	expect(() => parseArgs(["editor-timeline", "--for", "premiere"])).toThrow("Use editor-timeline --project-id ID");
});

test("look takes files, seconds, lines and a part, and needs no project", () => {
	expect(parseArgs(["look", "a.jpg", "b.mp4", "--at", "1,2.5", "--grid"])).toMatchObject({ command: "look", look: { files: ["a.jpg", "b.mp4"], at: [1, 2.5], grid: true } });
	expect(parseArgs(["look", "a.jpg", "--area", "0.5,0.2,0.3,0.3"])).toMatchObject({ look: { area: [0.5, 0.2, 0.3, 0.3], grid: false } });
	expect(() => parseArgs(["look"])).toThrow("Use look FILE");
	expect(() => parseArgs(["look", "b.mp4", "--at", "soon"])).toThrow("Use look FILE");
});
