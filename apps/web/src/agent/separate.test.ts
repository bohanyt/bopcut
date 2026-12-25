import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import type { Runner } from "@/retrieval/server";
import { parseArgs } from "../../scripts/agent";
import { NEEDS_PROJECT, NEEDS_WORDS } from "./pause-separate-server";
import { separateCommand, type SeparateInput } from "./separate";
import type { ListenTo } from "./sound-map-server";
import { clipOutputName, handleToolGet, handleToolPost } from "./tool-route";
import { wavDuration } from "./voice";

/** A mono 16-bit WAV of `seconds` at 8 kHz. */
function wav(seconds: number) {
	const bytes = Math.round(seconds * 8000) * 2;
	const out = Buffer.alloc(44 + bytes);
	out.write("RIFF", 0); out.writeUInt32LE(36 + bytes, 4); out.write("WAVE", 8); out.write("fmt ", 12);
	out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(8000, 24);
	out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(bytes, 40);
	for (let i = 0; i < bytes / 2; i++) out.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2);
	return out;
}

const seconds = async (file: string) => {
	const bytes = await fs.readFile(file);
	return wavDuration(new Uint8Array(bytes), bytes.length);
};

let root: string;
let data: string;
let tool: string;
let fakeFfmpeg: string;
const savedData = process.env.BOPENCUT_DATA;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "separate-files-"));
	data = await fs.mkdtemp(path.join(os.tmpdir(), "separate-data-"));
	process.env.BOPENCUT_DATA = data;
	// A stand-in for a separation tool: copies the input to both parts, or misbehaves as its first argument says.
	tool = path.join(os.tmpdir(), `${path.basename(root)}-separate.js`);
	await fs.writeFile(tool, `
		const fs = require("node:fs");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const mode = process.argv[2];
		if (mode === "fail") { console.error("model weights missing"); process.exit(3); }
		const input = fs.readFileSync(arg("--in"));
		fs.writeFileSync(arg("--voice"), input);
		if (mode === "short") {
			// Half a second (8 kHz, 16-bit mono) short.
			const at = input.indexOf("data", 12);
			const bytes = input.readUInt32LE(at + 4) - 8000;
			const out = Buffer.from(input.subarray(0, at + 8 + bytes));
			out.writeUInt32LE(out.length - 8, 4); out.writeUInt32LE(bytes, at + 4);
			fs.writeFileSync(arg("--background"), out);
		} else if (mode !== "one") fs.writeFileSync(arg("--background"), input);
	`);
	// A stand-in for ffmpeg (CI has none): cuts -ss/-t of the 8 kHz mono test WAV given to -i.
	fakeFfmpeg = path.join(os.tmpdir(), `${path.basename(root)}-ffmpeg.js`);
	await fs.writeFile(fakeFfmpeg, `
		const fs = require("node:fs");
		const argv = process.argv.slice(2);
		const value = (flag) => argv[argv.indexOf(flag) + 1];
		const source = fs.readFileSync(value("-i"));
		const data = source.subarray(44);
		const from = Math.min(data.length, Math.round(Number(value("-ss")) * 8000) * 2);
		const bytes = Math.min(data.length - from, Math.round(Number(value("-t")) * 8000) * 2);
		const out = Buffer.concat([source.subarray(0, 44), data.subarray(from, from + bytes)]);
		out.writeUInt32LE(36 + bytes, 4); out.writeUInt32LE(bytes, 40);
		fs.writeFileSync(argv.at(-1), out);
	`);
	await fs.writeFile(path.join(root, "clip.wav"), wav(3));
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(data, { recursive: true, force: true });
	await fs.rm(tool, { force: true });
	await fs.rm(fakeFfmpeg, { force: true });
});
afterEach(async () => {
	await fs.rm(path.join(root, "separated"), { recursive: true, force: true });
});

const setting = (mode = "ok") => `"${process.execPath}" "${tool}" ${mode}`;
const separate = (input: Partial<SeparateInput>, options: { setting?: string; runner?: Runner; ffmpeg?: string[]; listen?: ListenTo } = {}) =>
	separateCommand({ name: "talk", replace: false, ...input }, root, AbortSignal.timeout(30_000), { setting: setting(), ffmpeg: [process.execPath, fakeFfmpeg], ...options });

test("splits a range of a file into a voice and a background that line up with it", async () => {
	const calls: string[][] = [];
	const runner: Runner = (command, args, signal, filesRoot) => {
		calls.push([command, ...args]);
		return runProcess(command, args, signal, filesRoot);
	};
	const result = await separate({ file: "clip.wav", start: 0.5, end: 2 }, { runner });
	expect(result).toEqual({
		voice: "separated/talk.voice.wav", background: "separated/talk.background.wav", source: "clip.wav", start: 0.5, end: 2, duration: 1.5, by: "command",
		assets: {
			voice: { path: "separated/talk.voice.wav", type: "audio", name: "talk voice" },
			background: { path: "separated/talk.background.wav", type: "audio", name: "talk background" },
		},
	});
	for (const part of ["voice", "background"]) expect(await seconds(path.join(root, "separated", `talk.${part}.wav`))).toBe(1.5);
	// ffmpeg reads the range of the file's track; the tool gets the WAV and the two outputs.
	expect(calls[0]).toEqual(expect.arrayContaining(["-ss", "0.5", "-t", "1.5", "-map", "0:a:0", "-c:a", "pcm_s16le"]));
	expect(calls[1].slice(1, 3)).toEqual([tool, "ok"]);
	expect(calls[1].slice(3).filter((arg) => arg.startsWith("--"))).toEqual(["--in", "--voice", "--background"]);
	// The whole file by default.
	expect(await separate({ file: "clip.wav", replace: true })).toMatchObject({ start: 0, end: 3, duration: 3 });
});

test.skipIf(!Bun.which("ffmpeg"))("ffmpeg itself cuts the range to a WAV of its length", async () => {
	expect(await separate({ file: "clip.wav", start: 0.5, end: 2 }, { ffmpeg: ["ffmpeg"] })).toMatchObject({ start: 0.5, end: 2, duration: 1.5 });
	expect(await seconds(path.join(root, "separated", "talk.background.wav"))).toBe(1.5);
	await expect(separate({ file: "clip.wav", start: 5, replace: true }, { ffmpeg: ["ffmpeg"] })).rejects.toThrow("No sound in clip.wav in that range.");
});

test("keeps earlier files when a name exists, the tool fails, or its parts would not line up", async () => {
	await separate({ file: "clip.wav", end: 1 });
	const voice = path.join(root, "separated", "talk.voice.wav");
	await expect(separate({ file: "clip.wav" })).rejects.toThrow("separated/talk already exists. Pass --replace to make it again, or choose another --name.");
	await expect(separate({ file: "clip.wav", replace: true }, { setting: setting("fail") })).rejects.toThrow("The voice separation command failed: model weights missing");
	await expect(separate({ file: "clip.wav", replace: true }, { setting: setting("short") }))
		.rejects.toThrow("The voice separation command wrote 2.5 s of background for 3 s of sound: the parts would not line up with the source.");
	await expect(separate({ file: "clip.wav", replace: true }, { setting: setting("one") }))
		.rejects.toThrow("The voice separation command finished without writing a WAV file to --background.");
	expect(await seconds(voice)).toBe(1);
	await expect(separate({ file: "clip.wav", replace: true }, { setting: `"${path.join(root, "no-such-tool")}"` })).rejects.toThrow("The voice separation command was not found");
});

test("a run whose background cannot be put in place keeps the earlier voice with the earlier background (#1307)", async () => {
	await separate({ file: "clip.wav", end: 1 });
	const folder = path.join(root, "separated");
	const voice = path.join(folder, "talk.voice.wav");
	const background = path.join(folder, "talk.background.wav");
	// The background cannot be written over (a folder at its name: the rename fails, as it would for a
	// file another program holds on Windows): the new voice goes in first, then the background fails.
	await fs.rm(background);
	await fs.mkdir(background);
	await expect(separate({ file: "clip.wav", end: 2, replace: true })).rejects.toThrow(/EISDIR|EPERM/);
	expect(await seconds(voice)).toBe(1);
	expect((await fs.readdir(folder)).sort()).toEqual(["talk.background.wav", "talk.voice.wav"]);

	// With no earlier voice, the new one is taken out again.
	await fs.rm(voice);
	await expect(separate({ file: "clip.wav", end: 2, replace: true })).rejects.toThrow(/EISDIR|EPERM/);
	expect(await fs.readdir(folder)).toEqual(["talk.background.wav"]);
}, 20_000); // A failed rename is tried again for about 2.5 s where the system counts it as a lock.

test("refuses a file without words when there is no command, a bad name or range, and files outside the agent files folder", async () => {
	await expect(separate({ file: "clip.wav" }, { setting: " " })).rejects.toThrow(NEEDS_PROJECT);
	await expect(separate({ name: "../talk", file: "clip.wav" })).rejects.toThrow("Pass --name");
	await expect(separate({ file: "clip.wav", start: 2, end: 1 })).rejects.toThrow("Pass --start from 0 and an --end after it");
	await expect(separate({ file: "../clip.wav" })).rejects.toThrow("No file at ../clip.wav under AGENT_FILES_ROOT.");
	await expect(separate({})).rejects.toThrow("Pass a file under AGENT_FILES_ROOT (--file), or a project's media");
	await expect(separate({ file: "clip.wav", start: 5 })).rejects.toThrow("No sound in clip.wav in that range.");
});

test("a project's stored media, by name or ID, is heard on its own audio track", async () => {
	const media = path.join(data, "projects", "demo", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "media-voice.wav"), wav(2));
	await fs.writeFile(path.join(media, "_metadata", "media-voice.json"), JSON.stringify({ name: "Voice 1", type: "audio", diskFile: "media-voice.wav", audioTrack: 1 }));
	await fs.writeFile(path.join(media, "_metadata", "media-music.json"), JSON.stringify({ name: "Music", type: "audio", diskFile: "media-music.wav" }));
	await fs.writeFile(path.join(media, "_metadata", "media-music2.json"), JSON.stringify({ name: "Music", type: "audio", diskFile: "media-music2.wav" }));
	const tracks: string[] = [];
	// The test file has one track: ffmpeg's part is copied here, after noting which track it was asked for.
	const runner: Runner = async (command, args, signal, filesRoot) => {
		if (!args.includes("--in")) {
			tracks.push(args[args.indexOf("-map") + 1]);
			await fs.copyFile(args[args.indexOf("-i") + 1], args.at(-1)!);
			return { stdout: "", stderr: "" };
		}
		return runProcess(command, args, signal, filesRoot);
	};
	expect(await separate({ projectId: "demo", media: "Voice 1" }, { runner })).toMatchObject({ source: "Voice 1", duration: 2 });
	expect(await separate({ projectId: "demo", media: "media-voice", replace: true }, { runner })).toMatchObject({ source: "media-voice", duration: 2 });
	expect(tracks).toEqual(["0:a:1", "0:a:1"]);
	await expect(separate({ projectId: "demo", media: "Music" }, { runner })).rejects.toThrow("2 media are named Music: pass one of their IDs");
	await expect(separate({ projectId: "demo", media: "Nothing" }, { runner })).rejects.toThrow("The project has no stored media named Nothing.");
	await expect(separate({ projectId: "missing", media: "Voice 1" }, { runner })).rejects.toThrow("No such project, or it has no media.");
});

test("without a command a project's media with words is parted by its pauses", async () => {
	const media = path.join(data, "projects", "words", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "talk.wav"), wav(4));
	const store = (words?: unknown) => fs.writeFile(path.join(media, "_metadata", "talk.json"), JSON.stringify({ name: "Talk", type: "audio", diskFile: "talk.wav", words }));
	await store();
	await expect(separate({ projectId: "words", media: "Talk" }, { setting: "" })).rejects.toThrow(NEEDS_WORDS);
	await store([{ text: "hello", start: 1.5, end: 2 }]);
	const heard: unknown[] = [];
	const listen: ListenTo = async (_file, words) => { heard.push(words); return { spans: [], music: false }; };
	for (const name of ["Talk", "talk"]) {
		expect(await separate({ projectId: "words", media: name, start: 0.5, end: 3.5, replace: true }, { setting: "", listen })).toMatchObject({ duration: 3, by: "pauses" });
	}
	// The words are in the range's own seconds.
	expect(heard[0]).toEqual([{ text: "hello", start: 1, end: 1.5 }]);
	for (const part of ["voice", "background"]) expect(await seconds(path.join(root, "separated", `talk.${part}.wav`))).toBe(3);
});

test("the CLI takes a file or a project's media, a range and a longer timeout", () => {
	expect(parseArgs(["separate", "--name", "talk", "--file", "clips/a.mp4", "--start", "1.5", "--end", "9"])).toEqual({
		command: "separate", input: { name: "talk", file: "clips/a.mp4", projectId: undefined, media: undefined, start: 1.5, end: 9, replace: false }, timeoutMs: 1_800_000,
	});
	expect(parseArgs(["separate", "--name", "talk", "--project-id", "demo", "--media", "Voice 1", "--replace"])).toMatchObject({
		input: { projectId: "demo", media: "Voice 1", replace: true },
	});
	for (const args of [["--name", "talk"], ["--name", "talk", "--media", "Voice 1"], ["--file", "a.wav"], ["--name", "talk", "--file", "a.wav", "--end", "0"],
		["--name", "talk", "--file", "a.wav", "--project-id", "demo", "--media", "Voice 1"]]) {
		expect(() => parseArgs(["separate", ...args])).toThrow("Use separate --name NAME");
	}
});

test("the editor's route: whether a command is set, and a clip's range of stored media to its two parts", async () => {
	expect(await handleToolGet("separate", " ").json()).toEqual({ available: true });
	expect(await handleToolGet("separate", setting()).json()).toEqual({ available: true });

	const media = path.join(data, "projects", "editor", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "media-take.wav"), wav(3));
	await fs.writeFile(path.join(media, "_metadata", "media-take.json"), JSON.stringify({ name: "Take", type: "audio", diskFile: "media-take.wav" }));
	const post = (body: unknown, options: { setting?: string; signal?: AbortSignal } = {}) =>
		handleToolPost(new Request("http://localhost/api/agent/separate", { method: "POST", body: JSON.stringify(body), signal: options.signal }), "separate",
			{ filesRoot: root, setting: options.setting ?? setting(), runner: runProcess, ffmpeg: [process.execPath, fakeFfmpeg] });
	const clip = { projectId: "editor", mediaId: "media-take", start: 0.5, end: 2 };

	const done = await post(clip);
	const name = clipOutputName("editor", "media-take", 0.5, 2);
	expect(name).toMatch(/^clip-[0-9a-f]{16}$/);
	expect(done.status).toBe(200);
	expect(await done.json()).toMatchObject({ voice: `separated/${name}.voice.wav`, background: `separated/${name}.background.wav`, duration: 1.5 });
	// The same range again replaces its files; another range gets other files.
	expect((await post(clip)).status).toBe(200);
	expect(clipOutputName("editor", "media-take", 0.5, 2.5)).not.toBe(name);

	for (const body of [null, { ...clip, mediaId: "../media-take" }, { ...clip, end: 0.5 }, { ...clip, start: -1 }]) {
		const refused = await post(body);
		expect(refused.status).toBe(400);
		expect(await refused.json()).toEqual({ error: "Pass projectId, mediaId, and start and end in seconds of the source." });
	}
	const tooLong = await post({ ...clip, end: 4 * 60 * 60 });
	expect(tooLong.status).toBe(400);
	expect((await tooLong.json()).error).toContain("split the clip first");
	const failed = await post(clip, { setting: setting("fail") });
	expect(failed.status).toBe(400);
	expect(await failed.json()).toEqual({ error: "The voice separation command failed: model weights missing" });
	const cancel = new AbortController();
	cancel.abort();
	expect((await post(clip, { signal: cancel.signal })).status).toBe(499);
});
