import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { dropMadeUpWords, dropNoSpeechWords, parseHostedWords, parseSilences, refineWordEdges, takeLineCodes, takeScriptPrompt } from "./hosted-words";
import { checkSpeechKey, cutNear, ffmpegSpeechEncoder, handleWords, hearWords, hostedWordsConfig, requestHostedWords, type SpeechEncoder, transcribeInParts } from "./hosted-words-server";
import type { Silence } from "./hosted-words";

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

test("a request that waits its turn is not timed until then", async () => {
	const timeout = spyOn(AbortSignal, "timeout");
	const first = Promise.withResolvers<void>();
	const started: number[] = [];
	const ask = (n: number, wait?: Promise<void>) => hearWords({
		file: "talk.wav", projectId: undefined, name: undefined, workspace: "none", config: hostedWordsConfig({ GROQ_API_KEY: "k" }), signal: new AbortController().signal,
		encode: async () => { started.push(n); await wait; return { audio: new Uint8Array([1]), silences: [] }; },
		fetchImpl: (async () => Response.json({ words: [{ word: "hi", start: 0, end: 0.2 }] })) as unknown as typeof fetch,
	} as unknown as Parameters<typeof hearWords>[0]);
	try {
		const both = [ask(1, first.promise), ask(2)];
		await Bun.sleep(20);
		expect(started).toEqual([1]);
		expect(timeout).toHaveBeenCalledTimes(1);
		first.resolve();
		await Promise.all(both);
		expect(timeout).toHaveBeenCalledTimes(2);
	} finally {
		timeout.mockRestore();
	}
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

	test("a word deep inside a pause was made up and is left out; one near the voice stays", () => {
		const words = [
			{ text: "Halo", start: 0.2, end: 0.6 },
			// Heard 0.1 s into a pause: its time is likely a little off, and it stays.
			{ text: "semua", start: 1.1, end: 1.5 },
			{ text: "Terima", start: 4, end: 4.4 },
			{ text: "kasih.", start: 4.4, end: 4.9 },
		];
		const silences: [number, number][] = [[1, 2.5], [2.9, 6]];
		expect(dropMadeUpWords(words, silences)).toEqual({ words: words.slice(0, 2), dropped: 2 });
		expect(dropMadeUpWords(words, [])).toEqual({ words, dropped: 0 });
	});

	test("words in a segment the service heard no speech in (music, noise) are left out", () => {
		const words = [
			{ text: "Halo", start: 0.2, end: 0.6 },
			{ text: "Terima", start: 4, end: 4.4 },
			{ text: "kasih.", start: 4.4, end: 4.9 },
			{ text: "lagi", start: 7.1, end: 7.4 },
		];
		const answer = { segments: [
			{ start: 0, end: 1, no_speech_prob: 0.02, avg_logprob: -0.3 },
			// Likely silent and unsure of its words: made up over the music.
			{ start: 3.8, end: 5, no_speech_prob: 0.85, avg_logprob: -1.4 },
			// Likely silent but sure of its words, as a quiet voice can be: kept.
			{ start: 7, end: 7.5, no_speech_prob: 0.7, avg_logprob: -0.4 },
		] };
		expect(dropNoSpeechWords(words, answer)).toEqual({ words: [words[0], words[3]], dropped: 2 });
		expect(dropNoSpeechWords(words, { words: [] })).toEqual({ words, dropped: 0 });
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
			key: "k1", model: "whisper-large-v3", language: "id", endpoint: "https://api.groq.com/openai/v1/audio/transcriptions", service: "groq",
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
		expect(form.getAll("timestamp_granularities[]")).toEqual(["word", "segment"]);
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

		test("words made up on a long pause are left out and counted", async () => {
			const response = await handleWords(post({ projectId: "p1", mediaId: "take1" }), {
				workspace: path.join(data, "ws"), env: { GROQ_API_KEY: "k" },
				encode: async () => ({ audio: new Uint8Array([9]), silences: [[0.8, 5]] }),
				fetchImpl: (async () => ok([{ word: " Rockstar", start: 0.3, end: 0.7 }, { word: " Terima", start: 2, end: 2.5 }, { word: " kasih.", start: 2.5, end: 3 }])) as unknown as typeof fetch,
			});
			expect(await response.json()).toEqual({ words: [{ text: "Rockstar", start: 0.3, end: 0.7 }], model: "whisper-large-v3", dropped: 2 });
		});

		test("words the service heard no speech for are left out and counted with them", async () => {
			const response = await handleWords(post({ projectId: "p1", mediaId: "take1" }), {
				workspace: path.join(data, "ws"), env: { GROQ_API_KEY: "k" },
				encode: async () => ({ audio: new Uint8Array([9]), silences: [] }),
				fetchImpl: (async () => new Response(JSON.stringify({
					words: [{ word: " Rockstar", start: 0.3, end: 0.7 }, { word: " la", start: 2, end: 2.4 }, { word: " la", start: 2.4, end: 2.8 }],
					segments: [{ start: 0, end: 1, no_speech_prob: 0.1, avg_logprob: -0.2 }, { start: 1.5, end: 3, no_speech_prob: 0.9, avg_logprob: -1.2 }],
				}))) as unknown as typeof fetch,
			});
			expect(await response.json()).toEqual({ words: [{ text: "Rockstar", start: 0.3, end: 0.7 }], model: "whisper-large-v3", dropped: 2 });
		});

		test("the glossary's terms lead the prompt and its fixes are applied to the words", async () => {
			const workspace = path.join(data, "ws");
			await mkdir(path.join(workspace, "glossary"), { recursive: true });
			await writeFile(path.join(workspace, "glossary", "p1.txt"), "Mutahar\nrock star -> Rockstar\n");
			let prompt = null as FormDataEntryValue | null;
			try {
				const response = await handleWords(post({ projectId: "p1", mediaId: "take1", name: "Voice 2 · A03" }), {
					workspace, env: { GROQ_API_KEY: "k" },
					encode: async () => ({ audio: new Uint8Array([9]), silences: [] }),
					fetchImpl: (async (_url: string, init: RequestInit) => {
						prompt = (init.body as FormData).get("prompt");
						return ok([{ word: " rock", start: 0.3, end: 0.5 }, { word: " star,", start: 0.5, end: 0.7 }, { word: " quiet", start: 0.8, end: 1 }]);
					}) as unknown as typeof fetch,
				});
				expect(await response.json()).toEqual({ words: [{ text: "Rockstar,", start: 0.3, end: 0.7 }, { text: "quiet", start: 0.8, end: 1 }], model: "whisper-large-v3", fixed: 2 });
				expect(prompt).toBe("Mutahar, Rockstar. Rockstar stayed quiet. Then the trailer dropped.");
			} finally {
				await rm(path.join(workspace, "glossary"), { recursive: true, force: true });
			}
		});

		test("a recording over 55 minutes is sent in parts, each one request", async () => {
			const media = path.join(data, "projects", "p1", "media");
			await writeFile(path.join(media, "stream.mp4"), "mp4");
			await writeFile(path.join(media, "_metadata", "stream.json"), JSON.stringify({ id: "stream", diskFile: "stream.mp4", fileType: "video/mp4", duration: 4000 }));
			const ranges: string[] = [];
			let requests = 0;
			const response = await handleWords(post({ projectId: "p1", mediaId: "stream" }), {
				workspace: path.join(data, "ws"), env: { GROQ_API_KEY: "k" },
				encode: async (_file, _signal, _track, range) => { ranges.push(`${range?.start}-${range?.end}`); return { audio: new Uint8Array([1]), silences: [] }; },
				fetchImpl: (async () => { requests++; return ok([{ word: " hi", start: 10, end: 10.4 }]); }) as unknown as typeof fetch,
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.parts).toBe(2);
			// 40-minute parts reaching 5 s past the cut at 2400 s; each part's word is placed at its own time.
			expect(ranges).toEqual(["0-2405", "2395-4000"]);
			expect(requests).toBe(2);
			expect(body.words).toEqual([{ text: "hi", start: 10, end: 10.4 }, { text: "hi", start: 2405, end: 2405.4 }]);
		});

		test("asked for lines, a recording in parts sends each part as it starts, then the answer with its status", async () => {
			const media = path.join(data, "projects", "p1", "media");
			await writeFile(path.join(media, "long.mp4"), "mp4");
			await writeFile(path.join(media, "_metadata", "long.json"), JSON.stringify({ id: "long", diskFile: "long.mp4", fileType: "video/mp4", duration: 4000 }));
			const ask = () => new Request("http://127.0.0.1/api/agent/words", {
				method: "POST", headers: { Accept: "application/x-ndjson" }, body: JSON.stringify({ projectId: "p1", mediaId: "long" }),
			});
			const options = (fetchImpl: typeof fetch) => ({
				workspace: path.join(data, "ws"), env: { GROQ_API_KEY: "k" }, fetchImpl,
				encode: (async () => ({ audio: new Uint8Array([1]), silences: [] })) as SpeechEncoder,
			});
			const lines = async (response: Response) => (await response.text()).trim().split("\n").map((line) => JSON.parse(line));

			const response = await handleWords(ask(), options((async () => ok([{ word: " hi", start: 10, end: 10.4 }])) as unknown as typeof fetch));
			expect(response.headers.get("content-type")).toBe("application/x-ndjson");
			const heard = await lines(response);
			expect(heard.slice(0, 2)).toEqual([{ part: 1, parts: 2 }, { part: 2, parts: 2 }]);
			expect(heard).toHaveLength(3);
			expect(heard[2].status).toBe(200);
			expect(heard[2].parts).toBe(2);
			expect(heard[2].words).toEqual([{ text: "hi", start: 10, end: 10.4 }, { text: "hi", start: 2405, end: 2405.4 }]);

			// A service that refuses: the last line carries the error and the status the plain answer has.
			const refused = await lines(await handleWords(ask(), options((async () => new Response("{}", { status: 401 })) as unknown as typeof fetch)));
			expect(refused[0]).toEqual({ part: 1, parts: 2 });
			expect(refused.at(-1).status).toBe(502);
			expect(typeof refused.at(-1).error).toBe("string");
			expect(refused.at(-1).words).toBeUndefined();
		});
	});
});

describe("testing a key", () => {
	test("asks for the model list next to the endpoint, which sends no audio", async () => {
		const asked: { url: string; auth: string | null }[] = [];
		const answer = (status: number) => (async (url: string, init: RequestInit) => {
			asked.push({ url, auth: new Headers(init.headers).get("authorization") });
			return new Response("{}", { status });
		}) as unknown as typeof fetch;
		const config = hostedWordsConfig({ GROQ_API_KEY: "fake-test-key-1234" })!;
		expect(await checkSpeechKey(config, { fetchImpl: answer(200) })).toEqual({ ok: true });
		expect(asked).toEqual([{ url: "https://api.groq.com/openai/v1/models", auth: "Bearer fake-test-key-1234" }]);
		expect(await checkSpeechKey(config, { fetchImpl: answer(401) })).toEqual({ ok: false, error: "The service refused the key." });
		expect(await checkSpeechKey(config, { fetchImpl: answer(503) })).toEqual({ ok: false, error: "The service answered 503." });
		const other = hostedWordsConfig({ GROQ_API_KEY: "k", BOPENCUT_WORDS_ENDPOINT: "https://example.test/transcribe" })!;
		expect((await checkSpeechKey(other, { fetchImpl: answer(200) })).ok).toBe(false);
		expect(asked).toHaveLength(3);
	});
});

describe("a recording too long for one request", () => {
	// 100 s of speech: word k from k + 0.2 to k + 0.7, and one pause between words 40 and 41.
	const spoken = Array.from({ length: 100 }, (_, k) => ({ text: `w${k}`, start: k + 0.2, end: k + 0.7 }));
	const pauses: Silence[] = [[40.75, 41.15]];
	const fake = () => {
		const ranges: { start: number; end: number }[] = [];
		const encode: SpeechEncoder = async (_file, _signal, _track, range) => {
			ranges.push(range!);
			return { audio: new Uint8Array([ranges.length]), silences: pauses.filter(([a, b]) => a >= range!.start && b <= range!.end).map(([a, b]) => [a - range!.start, b - range!.start]) };
		};
		// The service hears the words whole inside the part, with times from the part's start.
		const transcribe = async (audio: Uint8Array) => {
			const range = ranges[audio[0] - 1];
			return spoken.filter((word) => word.start >= range.start && word.end <= range.end).map((word) => ({ ...word, start: word.start - range.start, end: word.end - range.start }));
		};
		return { ranges, encode, transcribe };
	};

	test("is heard in parts that overlap at cuts in pauses, and every word comes back once, at its own time", async () => {
		const { ranges, encode, transcribe } = fake();
		const { words, silences } = await transcribeInParts({ file: "long.mp4", duration: 100, encode, transcribe, signal: new AbortController().signal, partSeconds: 40, margin: 5 });
		expect(words.map((word) => word.text)).toEqual(spoken.map((word) => word.text));
		words.forEach((word, k) => {
			expect(word.start).toBeCloseTo(spoken[k].start, 6);
			expect(word.end).toBeCloseTo(spoken[k].end, 6);
		});
		// The first cut falls in the pause (40.95), the second has none near it and stays at 80.95.
		expect(ranges.map(({ start, end }) => [Number(start.toFixed(2)), Number(end.toFixed(2))])).toEqual([[0, 45], [35.95, 85.95], [75.95, 100]]);
		expect(silences).toHaveLength(1);
		expect(silences[0][0]).toBeCloseTo(40.75, 6);
	});

	test("each part is announced, from 1, as it starts", async () => {
		const { encode, transcribe } = fake();
		const announced: number[] = [];
		await transcribeInParts({
			file: "long.mp4", duration: 100, encode, transcribe, signal: new AbortController().signal, partSeconds: 40, margin: 5,
			onPart: (part) => announced.push(part),
		});
		expect(announced).toEqual([1, 2, 3]);
	});

	test("a cut is the middle of the longest pause near it, inside the margins", () => {
		expect(cutNear([[38, 38.5], [40.2, 41.4], [43.5, 50]], 40, 5)).toBeCloseTo(40.8, 6);
		// A pause running past the margins counts only for its part inside them.
		expect(cutNear([[42, 60]], 40, 5)).toBe(43);
		expect(cutNear([], 40, 5)).toBe(40);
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
			// A part: only its seconds are encoded, and its pauses count from its start.
			const gap = path.join(dir, "gap.wav");
			expect(Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "aevalsrc=if(between(t\\,12\\,14)\\,0\\,0.5*sin(2*PI*440*t)):s=16000:d=20", gap]).exitCode).toBe(0);
			const part = await ffmpegSpeechEncoder(env)(gap, AbortSignal.timeout(30_000), 0, { start: 10, end: 16 });
			expect(part.audio.byteLength).toBeGreaterThan(25_000);
			expect(part.audio.byteLength).toBeLessThan(50_000);
			expect(part.silences).toHaveLength(1);
			expect(part.silences[0][0]).toBeCloseTo(2, 1);
			expect(part.silences[0][1]).toBeCloseTo(4, 1);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
