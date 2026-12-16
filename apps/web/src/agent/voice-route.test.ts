import { afterEach, beforeEach, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleVoiceGet, handleVoicePost, MAX_READ_ALOUD_TEXT, speechName } from "./voice-route";

let root: string;
let tts: string;
beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "voice-route-"));
	// A stand-in voice: a quarter second per word, with word times unless the text starts with "nowords".
	tts = path.join(root, "..", `${path.basename(root)}-tts.js`);
	await fs.writeFile(tts, `
		const fs = require("node:fs");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const text = fs.readFileSync(arg("--text-file"), "utf8");
		if (text === "fail") { console.error("voice model missing"); process.exit(3); }
		const words = text.split(/\\s+/);
		const bytes = words.length * 4000;
		const out = Buffer.alloc(44 + bytes);
		out.write("RIFF", 0); out.writeUInt32LE(36 + bytes, 4); out.write("WAVE", 8); out.write("fmt ", 12);
		out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(8000, 24);
		out.writeUInt32LE(16000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(bytes, 40);
		fs.writeFileSync(arg("--out"), out);
		if (!text.startsWith("nowords")) fs.writeFileSync(arg("--words"), JSON.stringify(words.map((word, i) => ({ text: word, start: i / 4, end: (i + 1) / 4 }))));
	`);
});
afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(tts, { force: true });
});

const setting = () => `"${process.execPath}" "${tts}"`;
const post = (body: unknown, configured: string | undefined = setting(), signal?: AbortSignal) =>
	handleVoicePost(new Request("http://localhost/api/agent/voice", { method: "POST", body: JSON.stringify(body), signal }), { filesRoot: root, setting: configured });

test("the editor learns whether the server can read aloud", async () => {
	expect(await handleVoiceGet(setting()).json()).toEqual({ available: true });
	expect(await handleVoiceGet("  ").json()).toEqual({ available: false });
	expect(await handleVoiceGet(undefined).json()).toEqual({ available: false });
});

test("a text comes back as a WAV under voice/ with its word times, and the same text replaces its file", async () => {
	const response = await post({ text: "  Siapa yang menang?  " });
	expect(response.status).toBe(200);
	const name = speechName("Siapa yang menang?");
	expect(name).toMatch(/^speech-[0-9a-f]{16}$/);
	expect(await response.json()).toEqual({
		path: `voice/${name}.wav`, duration: 0.75,
		words: [{ text: "Siapa", start: 0, end: 0.25 }, { text: "yang", start: 0.25, end: 0.5 }, { text: "menang?", start: 0.5, end: 0.75 }],
	});
	expect((await post({ text: "Siapa yang menang?" })).status).toBe(200);
	expect((await fs.readdir(path.join(root, "voice"))).sort()).toEqual([`${name}.wav`, `${name}.wav.words.json`]);
	const bare = await post({ text: "nowords satu" });
	expect(await bare.json()).toEqual({ path: `voice/${speechName("nowords satu")}.wav`, duration: 0.5 });
});

test("no text, too much text, no voice command or a failing one: an error the editor can show", async () => {
	for (const body of [{}, { text: "   " }, { text: 3 }, { text: "a".repeat(MAX_READ_ALOUD_TEXT + 1) }]) {
		const response = await post(body);
		expect(response.status).toBe(400);
		expect((await response.json()).error).toContain("Pass the text to read");
	}
	const unset = await post({ text: "Halo" }, "");
	expect(unset.status).toBe(400);
	expect((await unset.json()).error).toContain("Set BOPENCUT_TTS");
	const failed = await post({ text: "fail" });
	expect(failed.status).toBe(400);
	expect((await failed.json()).error).toContain("voice model missing");
	expect(await fs.readdir(path.join(root, "voice")).catch(() => [])).not.toContain(`${speechName("fail")}.wav`);
});

test("a cancelled request answers 499 and leaves no file", async () => {
	const cancel = new AbortController();
	cancel.abort();
	const response = await post({ text: "Halo semua" }, setting(), cancel.signal);
	expect(response.status).toBe(499);
	expect(await fs.readdir(path.join(root, "voice")).catch(() => [])).toEqual([]);
});
