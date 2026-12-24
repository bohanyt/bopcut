import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { audio, fixture } from "@/timeline/__tests__/compound-fixtures";
import type { ListenTo } from "./sound-map-server";
import { readTranscriptView } from "./transcript-view-server";

let data = "";
const before = process.env.BOPENCUT_DATA;
beforeAll(async () => {
	data = await fs.mkdtemp(path.join(os.tmpdir(), "sound-map-"));
	process.env.BOPENCUT_DATA = data;
	const project = path.join(data, "projects", "demo"), metadata = path.join(project, "media", "_metadata");
	await fs.mkdir(metadata, { recursive: true });
	const [root] = fixture();
	root.tracks.main.elements = [];
	root.tracks.overlay = [];
	const { params: _params, ...clip } = audio("voice", 3, 5);
	const tracks = { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [clip] }] };
	await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION, metadata: { id: "demo", name: "Demo" }, scenes: [{ ...root, tracks }], currentSceneId: root.id }));
	const words = [{ text: "hello", start: 1, end: 2 }, { text: "haha", start: 3, end: 3.4 }];
	for (const [id, record] of Object.entries({
		"media-voice": { name: "Recording", duration: 8, words, diskFile: "media-voice.wav" },
		"no-words": { name: "Quiet", duration: 8, diskFile: "no-words.wav" },
		elsewhere: { name: "Elsewhere", duration: 8, words },
	})) await fs.writeFile(path.join(metadata, `${id}.json`), JSON.stringify(record));
	for (const id of ["media-voice", "no-words"]) await fs.writeFile(path.join(project, "media", `${id}.wav`), "x");
});
afterAll(async () => {
	if (before === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = before;
	await fs.rm(data, { recursive: true, force: true });
});

const heard: { from: number; to: number }[] = [];
const listen: ListenTo = async (_file, _words, { from, to }) => {
	heard.push({ from, to });
	return { music: true, spans: [{ start: 3, end: 4, kind: "laugh", word: "haha", loud: true }, { start: 4.2, end: 4.9, kind: "voice" }, { start: 5, end: 7, kind: "silent" }] };
};
const read = (media: string | null, options: object = {}) => readTranscriptView("demo", media, new AbortController().signal, { sounds: true, listen, ...options });

test("read_transcript with sounds tells a recording's laughs, voices and silence in its own seconds", async () => {
	const text = await read("media-voice");
	expect(text).toContain("# source seconds");
	expect(text).toContain('3-4 laugh "haha", loud | hello > ');
	expect(text).toContain("4.2-4.9 voice, no words | hello haha > ");
	expect(text).toContain("5-7 silent\n");
	expect(text).toContain("Music or a hum runs under it");
	expect(await read("media-voice", { from: 4.5 })).not.toContain("laugh \"haha\"");
	expect(heard.at(-1)).toEqual({ from: 4.5, to: 8 });
});

test("on the timeline the sounds are at the clip's place, and only what it uses is listened to", async () => {
	const text = await read(null);
	expect(text).toContain("# timeline seconds");
	expect(text).toContain('6-7 laugh "haha", loud | hello > ');
	expect(heard.at(-1)).toEqual({ from: 0, to: 5 });
	expect(text).not.toContain("8-10 silent");
});

test("what could not be heard is said, not guessed", async () => {
	const quiet = await read("no-words");
	expect(quiet).toContain("5-7 silent");
	expect(quiet).not.toContain("4.2-4.9");
	expect(quiet).toContain("Quiet has no words, so only its silence is told: get_words first.");
	expect(await read("elsewhere")).toContain("Elsewhere is not stored with the project, so it was not heard.");
	expect(await read("media-voice", { listen: async () => { throw new Error("broken file"); } })).toContain("Recording could not be heard: broken file");
	await expect(read("media-voice", { find: "hello" })).rejects.toThrow("Pass sounds or find, not both.");
});
