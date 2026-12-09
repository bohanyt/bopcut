import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makeCaption } from "@/text/caption";
import { encodeWav16, wordsToCues } from "./service-captions";
import { handleTimelineWords, wavDuration } from "./hosted-words-server";

describe("captions from the service's words", () => {
	test("a caption holds up to three words, ends a sentence, and breaks at a pause", () => {
		const cues = wordsToCues([
			{ text: "Halo", start: 0.5, end: 0.8 },
			{ text: "semua,", start: 0.8, end: 1.2 },
			{ text: "apa", start: 1.3, end: 1.5 },
			{ text: "kabar", start: 1.5, end: 1.9 },
			{ text: "hari", start: 1.9, end: 2.2 },
			{ text: "ini?", start: 2.2, end: 2.6 },
			{ text: "Oke.", start: 4, end: 4.2 },
		]);
		expect(cues.map(({ text, startTime, duration }) => `${startTime} ${duration} ${text}`)).toEqual([
			"0.5 1 Halo semua, apa",
			"1.5 1.1 kabar hari ini?",
			// Held for the shortest time a caption shows.
			"4 0.8 Oke.",
		]);
		// Each word keeps its own time, from the caption's start, and fits the caption.
		expect(cues[0].words).toEqual([{ text: "Halo", start: 0, end: 0.3 }, { text: "semua,", start: 0.3, end: 0.7 }, { text: "apa", start: 0.8, end: 1 }]);
		for (const cue of cues) expect(() => makeCaption(cue.text, cue.duration, cue.words)).not.toThrow();
	});

	test("a caption never runs into the next one; a word with two words in it is split, and empty words are left out", () => {
		const cues = wordsToCues([
			{ text: "good game", start: 0, end: 0.4 },
			{ text: " ", start: 0.4, end: 0.5 },
			{ text: "lagi", start: 0.45, end: 0.45 },
		], { wordsPerCue: 2 });
		expect(cues.map(({ text, duration }) => `${text} ${duration}`)).toEqual(["good game 0.45", "lagi 0.8"]);
		expect(cues[0].words).toEqual([{ text: "good", start: 0, end: 0.2 }, { text: "game", start: 0.2, end: 0.4 }]);
		// A word without length still gets a little, so its caption keeps the word's time.
		expect(cues[1].words).toEqual([{ text: "lagi", start: 0, end: 0.01 }]);
		expect(wordsToCues([])).toEqual([]);
	});
});

describe("the timeline's sound sent to the service", () => {
	const dirs: string[] = [];
	afterAll(async () => { for (const dir of dirs) await rm(dir, { recursive: true, force: true }); });
	const folder = async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "timeline-words-"));
		dirs.push(dir);
		return dir;
	};
	const wav = (seconds: number) => encodeWav16(new Float32Array(16000 * seconds).map((_, i) => Math.sin(i / 10) * 1.5), 16000);

	test("is a 16 kHz mono WAV whose length the server reads from its header", async () => {
		const dir = await folder();
		const blob = wav(2);
		expect(blob.size).toBe(44 + 16000 * 2 * 2);
		const bytes = new Uint8Array(await blob.arrayBuffer());
		// Samples past full scale are clipped, not wrapped.
		const samples = new Int16Array(bytes.buffer.slice(44));
		expect(Math.max(...samples)).toBe(0x7fff);
		expect(Math.min(...samples)).toBe(-0x8000);
		await writeFile(path.join(dir, "a.wav"), bytes);
		expect(await wavDuration(path.join(dir, "a.wav"))).toBe(2);
		await writeFile(path.join(dir, "b.wav"), "not a wav file at all");
		expect(await wavDuration(path.join(dir, "b.wav"))).toBeNull();
	});

	test("comes back as words in timeline seconds, with the language asked for, and the file is removed", async () => {
		const workspace = await folder();
		const before = new Set((await import("node:fs/promises").then((fs) => fs.readdir(os.tmpdir()))).filter((name) => name.startsWith("bopcut-timeline-")));
		let language = null as FormDataEntryValue | null;
		let encoded = "";
		const request = (query: string, body: BodyInit) => new Request(`http://127.0.0.1/api/agent/words/timeline?${query}`, { method: "POST", body });
		const options = {
			workspace, env: { GROQ_API_KEY: "fake-test-key-1234" },
			encode: async (file: string) => { encoded = path.basename(file); return { audio: new Uint8Array([1]), silences: [] }; },
			fetchImpl: (async (_url: string, init: RequestInit) => {
				language = (init.body as FormData).get("language");
				return Response.json({ words: [{ word: " Halo", start: 0.5, end: 0.9 }] });
			}) as unknown as typeof fetch,
		};
		const response = await handleTimelineWords(request("projectId=p1&language=id", await wav(1).arrayBuffer()), options);
		expect(await response.json()).toEqual({ words: [{ text: "Halo", start: 0.5, end: 0.9 }], model: "whisper-large-v3" });
		expect(language).toBe("id");
		expect(encoded).toMatch(/^bopcut-timeline-.+\.wav$/);
		const after = (await import("node:fs/promises").then((fs) => fs.readdir(os.tmpdir()))).filter((name) => name.startsWith("bopcut-timeline-") && !before.has(name));
		expect(after).toEqual([]);

		expect((await handleTimelineWords(request("projectId=p1&language=Indonesian", "x"), options)).status).toBe(400);
		expect((await handleTimelineWords(request("projectId=../p", "x"), options)).status).toBe(400);
		expect(await (await handleTimelineWords(request("projectId=p1", "not a wav"), options)).json()).toEqual({ error: "Send the timeline's sound as a WAV file." });
		expect((await handleTimelineWords(request("projectId=p1", "x"), { ...options, env: {} })).status).toBe(409);
	});
});
