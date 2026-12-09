import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseHostedWords, parseSilences, refineWordEdges, takeLineCodes, takeScriptPrompt } from "./hosted-words";
import { ffmpegSpeechEncoder, handleWords, hostedWordsConfig, requestHostedWords } from "./hosted-words-server";

const SCRIPT = ["# Part 1", "A01. GTA 6 finally has a date.", "A02. Mutahar said it first.", "A03. Rockstar stayed quiet.", "A04. Then the trailer dropped."].join("\n");

describe("reading the service's answer", () => {
	test("words keep their text and source times, rounded to 10 ms, in order", () => {
		expect(parseHostedWords({ words: [
			{ word: " Rockstar", start: 1.234, end: 1.678 },
			{ word: " GTA", start: 0.5, end: 0.81 },
			{ word: "  ", start: 0.9, end: 1 },
			{ word: "six", start: 0.9, end: 0.899 },
		] })).toEqual([
			{ text: "GTA", start: 0.5, end: 0.81 },
			{ text: "six", start: 0.9, end: 0.9 },
			{ text: "Rockstar", start: 1.23, end: 1.68 },
		]);
		expect(parseHostedWords({ text: "no words" })).toBeNull();
	});

	test("a take's name gives the script lines it covers, and the prompt holds those lines", () => {
		expect(takeLineCodes("Voice 3 · A02–A03")).toEqual(["A02", "A03"]);
		expect(takeLineCodes("Voice 4 · a04")).toEqual(["A04", "A04"]);
		expect(takeLineCodes("Voice 5")).toBeNull();
		// The covered lines and the next one: a take often runs on into it.
		expect(takeScriptPrompt("Voice 3 · A02–A03", SCRIPT)).toBe("Mutahar said it first. Rockstar stayed quiet. Then the trailer dropped.");
		// Without codes in the name: the start of the script.
		expect(takeScriptPrompt("Voice 1", SCRIPT)?.startsWith("GTA 6 finally has a date.")).toBe(true);
		expect(takeScriptPrompt("Voice 1", null)).toBeUndefined();
		const long = Array.from({ length: 60 }, (_, i) => `A${String(i + 1).padStart(2, "0")}. word word word word word`).join("\n");
		const prompt = takeScriptPrompt("Voice 9", long)!;
		expect(prompt.length).toBeLessThanOrEqual(700);
		expect(prompt.endsWith("word")).toBe(true);
	});
});

describe("word edges and the pauses in the recording", () => {
	// A real take: the voice stops at 3.89 s and goes on at 4.54 s; the recogniser ran "Race." to 4.56 s.
	const log = [
		"[silencedetect @ 0] silence_start: 3.890875",
		"[silencedetect @ 0] silence_end: 4.541354 | silence_duration: 0.65",
		"[silencedetect @ 0] silence_start: 7.733167",
		"[silencedetect @ 0] silence_end: 9.722667 | silence_duration: 1.99",
	].join("\n");
	const words = [
		{ text: "PC", start: 3.14, end: 3.52 }, { text: "Race.", start: 3.52, end: 4.56 }, { text: "Situs", start: 4.56, end: 4.86 },
		{ text: "ini.", start: 7.48, end: 7.74 }, { text: "Dasarnya", start: 9.5, end: 10.06 },
	];

	test("a word ends where the pause after it starts, and starts where the pause before it ends", () => {
		const silences = parseSilences(log);
		expect(silences).toEqual([[3.890875, 4.541354], [7.733167, 9.722667]]);
		expect(refineWordEdges(words, silences)).toEqual([
			{ text: "PC", start: 3.14, end: 3.52 },
			{ text: "Race.", start: 3.52, end: 3.89 },
			{ text: "Situs", start: 4.56, end: 4.86 },
			{ text: "ini.", start: 7.48, end: 7.73 },
			{ text: "Dasarnya", start: 9.72, end: 10.06 },
		]);
	});

	test("a pause inside a word's span that does not last until the next word leaves the word as it is", () => {
		// A short dip in the middle of a long word, with the next word right after it.
		expect(refineWordEdges([{ text: "proyek-proyek", start: 5.7, end: 6.48 }, { text: "ngeport", start: 6.48, end: 6.92 }], [[6.0, 6.2]]))
			.toEqual([{ text: "proyek-proyek", start: 5.7, end: 6.48 }, { text: "ngeport", start: 6.48, end: 6.92 }]);
	});
});

describe("the speech-to-text service on the server", () => {
	const audio = new Uint8Array([1, 2, 3]);
	const ok = (words: unknown) => new Response(JSON.stringify({ words }), { headers: { "Content-Type": "application/json" } });

	test("is on with a key or a key file, off without one", async () => {
		expect(hostedWordsConfig({})).toBeNull();
		expect(hostedWordsConfig({ GROQ_API_KEY: " k1 ", BOPENCUT_WORDS_LANGUAGE: "id" })).toEqual({
			key: "k1", model: "whisper-large-v3", language: "id", endpoint: "https://api.groq.com/openai/v1/audio/transcriptions",
		});
		const dir = await mkdtemp(path.join(os.tmpdir(), "words-key-"));
		try {
			await writeFile(path.join(dir, "key"), "k2\n");
			expect(hostedWordsConfig({ BOPENCUT_GROQ_KEY_FILE: path.join(dir, "key") })?.key).toBe("k2");
			expect(hostedWordsConfig({ BOPENCUT_GROQ_KEY_FILE: path.join(dir, "missing") })).toBeNull();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	test("asks for word timestamps with the prompt, and waits when the service is busy", async () => {
		const calls: { headers: Headers; form: FormData }[] = [];
		const fetchImpl = (async (_url: string, init: RequestInit) => {
			calls.push({ headers: new Headers(init.headers), form: init.body as FormData });
			return calls.length === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "0.01" } }) : ok([{ word: "Hi", start: 0, end: 0.2 }]);
		}) as unknown as typeof fetch;
		const words = await requestHostedWords({
			config: { key: "secret", model: "whisper-large-v3", language: "id", endpoint: "https://example.test/t" },
			audio, prompt: "Mutahar said it first.", fetchImpl, signal: new AbortController().signal,
		});
		expect(words).toEqual([{ text: "Hi", start: 0, end: 0.2 }]);
		expect(calls).toHaveLength(2);
		const { headers, form } = calls[1];
		expect(headers.get("authorization")).toBe("Bearer secret");
		expect(form.get("model")).toBe("whisper-large-v3");
		expect(form.get("response_format")).toBe("verbose_json");
		expect(form.getAll("timestamp_granularities[]")).toEqual(["word"]);
		expect(form.get("language")).toBe("id");
		expect(form.get("prompt")).toBe("Mutahar said it first.");
	});

	test("an error names the status and the service's message, never the key", async () => {
		const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: "Invalid API Key" } }), { status: 401 })) as unknown as typeof fetch;
		const failing = requestHostedWords({ config: { key: "secret-key", model: "m", endpoint: "https://example.test/t" }, audio, fetchImpl, signal: new AbortController().signal });
		await expect(failing).rejects.toThrow("answered 401: Invalid API Key");
		await failing.catch((error: Error) => expect(error.message).not.toContain("secret-key"));
	});

	describe("the words endpoint", () => {
		let data: string;
		const saved = process.env.BOPENCUT_DATA;
		beforeAll(async () => {
			data = await mkdtemp(path.join(os.tmpdir(), "words-data-"));
			process.env.BOPENCUT_DATA = data;
			const media = path.join(data, "projects", "p1", "media");
			await mkdir(path.join(media, "_metadata"), { recursive: true });
			await writeFile(path.join(media, "take1.wav"), "RIFF");
			await writeFile(path.join(media, "_metadata", "take1.json"), JSON.stringify({ id: "take1", diskFile: "take1.wav", fileType: "audio/wav", audioTrack: 2 }));
			await mkdir(path.join(data, "ws", "scripts"), { recursive: true });
			await writeFile(path.join(data, "ws", "scripts", "p1.md"), SCRIPT);
		});
		afterAll(async () => {
			if (saved === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = saved;
			await rm(data, { recursive: true, force: true });
		});
		const post = (body: unknown) => new Request("http://127.0.0.1/api/agent/words", { method: "POST", body: JSON.stringify(body) });

		test("says whether a service is set up, and refuses without one", async () => {
			const workspace = path.join(data, "ws");
			expect(await (await handleWords(new Request("http://127.0.0.1/api/agent/words"), { workspace, env: {} })).json()).toEqual({ available: false });
			expect(await (await handleWords(new Request("http://127.0.0.1/api/agent/words"), { workspace, env: { GROQ_API_KEY: "k" } })).json()).toEqual({ available: true });
			expect((await handleWords(post({ projectId: "p1", mediaId: "take1" }), { workspace, env: {} })).status).toBe(409);
		});

		test("transcribes the stored take with its script lines as the prompt", async () => {
			const encoded: string[] = [];
			let prompt = null as FormDataEntryValue | null;
			const response = await handleWords(post({ projectId: "p1", mediaId: "take1", name: "Voice 2 · A03" }), {
				workspace: path.join(data, "ws"), env: { GROQ_API_KEY: "k" },
				encode: async (file, _signal, track) => { encoded.push(`${path.basename(file)} on track ${track}`); return { audio: new Uint8Array([9]), silences: [] }; },
				fetchImpl: (async (_url: string, init: RequestInit) => {
					prompt = (init.body as FormData).get("prompt");
					return ok([{ word: " Rockstar", start: 0.3, end: 0.7 }]);
				}) as unknown as typeof fetch,
			});
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ words: [{ text: "Rockstar", start: 0.3, end: 0.7 }], model: "whisper-large-v3" });
			// The take is heard on the audio track chosen for it.
			expect(encoded).toEqual(["take1.wav on track 2"]);
			expect(prompt).toBe("Rockstar stayed quiet. Then the trailer dropped.");
			expect((await handleWords(post({ projectId: "p1", mediaId: "nope" }), { workspace: path.join(data, "ws"), env: { GROQ_API_KEY: "k" } })).status).toBe(404);
			expect((await handleWords(post({ projectId: "../x", mediaId: "take1" }), { workspace: path.join(data, "ws"), env: { GROQ_API_KEY: "k" } })).status).toBe(400);
		});
	});
});

describe("encoding a recording for the service", () => {
	const ffmpeg = Bun.which("ffmpeg");
	test.skipIf(!ffmpeg)("a recording past the upload size is refused before its sound is read, and leaves no file", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "words-encode-"));
		try {
			const take = path.join(dir, "take.wav");
			const made = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=20", "-ac", "1", "-ar", "16000", take]);
			expect(made.exitCode).toBe(0);
			const env = { BOPENCUT_FFMPEG: ffmpeg! };
			const before = (await readdir(os.tmpdir())).filter((name) => name.startsWith("bopcut-words-")).length;
			// 20 s at 48 kbit/s is about 120 KB.
			await expect(ffmpegSpeechEncoder(env, { maxBytes: 20_000 })(take, AbortSignal.timeout(30_000))).rejects.toThrow("too long");
			const { audio } = await ffmpegSpeechEncoder(env)(take, AbortSignal.timeout(30_000));
			expect(audio.byteLength).toBeGreaterThan(20_000);
			expect((await readdir(os.tmpdir())).filter((name) => name.startsWith("bopcut-words-")).length).toBe(before);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
