// Stands in for the services that read a text aloud and that write down what is said (speak.js): no real one is asked, and the keys are made up.
// Each word lasts 0.3 seconds and 0.1 are quiet after it.
//
//   const service = fakeVoices();
//   new Speaker({ root, fetch: service.fetch, services: SERVICES })
//
// or over HTTP: `createServer(service.listener)`. `service.calls` is what was asked: { path, body }.
import { waveOf } from "../speak.js";

export const GOOGLE_KEY = "AIza-made-up-1234";
export const ROUTER_KEY = "sk-or-made-up-9876";
export const GROQ_KEY = "gsk_made-up-5678";
/** Addresses for the checks, on this computer. */
export const servicesAt = (base) => ({ google: `${base}/google`, openrouter: `${base}/router`, groq: `${base}/groq` });

const RATE = 24000;
const soundOf = (words) => {
	const data = Buffer.alloc(Math.round(words.length * 0.4 * RATE) * 2);
	for (let i = 0; i * 2 < data.length; i += 1) data.writeInt16LE(Math.round((i / RATE) % 0.4 < 0.3 ? 6000 * Math.sin((i / RATE) * 220 * 2 * Math.PI) : 0), i * 2);
	return data;
};
/** These words said one after the other, as a WAV file. */
export const saidIn = (text) => waveOf(soundOf(text.split(" ")));
const round = (x) => Math.round(x * 1000) / 1000;

/** `slow`: so many milliseconds a voice takes. `busy`: so often one that writes down is busy before it answers. */
export function fakeVoices({ slow = 0, busy = 0 } = {}) {
	const calls = [];
	/** What is in a sound, by its length: the service that listens is told no text. */
	const spoken = new Map();
	const wrong = (status, message) => ({ status, body: { error: { code: status, message } } });
	const speak = (text) => {
		const words = text.trim().split(/\s+/);
		const data = soundOf(words);
		spoken.set(data.length + 44, words);
		return data;
	};
	const wordsOf = (base64) => spoken.get(Buffer.from(base64, "base64").length) ?? [];

	async function answer(path, headers, body, signal) {
		calls.push({ path, body });
		if (body && slow)
			await new Promise((next) => {
				const timer = setTimeout(next, slow);
				signal?.addEventListener("abort", () => (clearTimeout(timer), next()), { once: true });
			});
		if (path.startsWith("/google")) {
			const key = headers["x-goog-api-key"];
			if (key !== GOOGLE_KEY) return wrong(400, `API key not valid: ${key}. Please pass a valid API key.`);
			if (path.startsWith("/google/models")) return { status: 200, body: { models: ["made-3.1-flash-tts-preview", "made-3.8-flash-lite-tts", "made-3.8-flash-tts", "made-3.1-pro-tts", "made-4-live", "made-3.5-transcribe-live", "made-transcribe-1", "made-3.8-flash"].map((name) => ({ name: `models/${name}` })) } };
			if (body.generation_config.speech_config) {
				const { text } = body.input[0].content[0];
				if (text.includes("LIMIT")) return wrong(429, "Too many today.");
				if (text.includes("NOTHING")) return { status: 200, body: { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "no" }] }] } };
				return { status: 200, body: { status: "completed", steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "audio", mime_type: "audio/l16;rate=24000", data: speak(text).toString("base64") }] }] } };
			}
			const words = wordsOf(body.input[0].data);
			if (words.includes("DEAF")) return wrong(503, "Too many listeners.");
			return { status: 200, body: { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: words.join(" "), annotations: words.map((text, i) => ({ type: "word_info", text, start_offset: `${round(i * 0.4)}s`, end_offset: `${round(i * 0.4 + 0.3)}s` })) }] }] } };
		}
		if (path.startsWith("/groq")) {
			if (headers.authorization !== `Bearer ${GROQ_KEY}`) return wrong(401, "Invalid API Key");
			if (path === "/groq/models") return { status: 200, body: { data: [{ id: "chat-9" }, { id: "whisper-large-v3" }, { id: "whisper-large-v3-turbo" }, { id: "whisper-large-v4", active: false }] } };
			if (busy-- > 0) return { ...wrong(429, "Slow down."), headers: { "retry-after": "0" } };
			// It is told no text: "word 1" and so on, each 0.4 seconds, and what it makes up where nobody speaks.
			const { size } = body.file;
			const count = Math.min(5, Math.floor((size - 44) / 2 / RATE / 0.4));
			const words = Array.from({ length: count }, (_, i) => ({ word: `w${i + 1}`, start: round(i * 0.4), end: round(i * 0.4 + 0.3) }));
			const end = round(count * 0.4);
			return { status: 200, body: { text: "", words: [...words, { word: "Thanks", start: end, end: end + 0.2 }], segments: [{ start: 0, end, no_speech_prob: 0.01, avg_logprob: -0.2 }, { start: end, end: end + 2, no_speech_prob: 0.9, avg_logprob: -1.4 }] } };
		}
		if (headers.authorization !== `Bearer ${ROUTER_KEY}`) return wrong(401, "User not found.");
		if (path === "/router/key") return { status: 200, body: { data: { label: "made up" } } };
		if (path === "/router/audio/speech/models") return { status: 200, body: { data: [{ id: "other/loud-9-tts" }, { id: "google/made-3.8-flash-lite-tts" }, { id: "google/made-3.8-flash-tts" }] } };
		if (path === "/router/audio/transcriptions/models") return { status: 200, body: { data: [{ id: "some/whisper-1", output_modalities: [{ supported_parameters: { timestamp_granularities: {} } }] }, { id: "some/whisper-large-v3", output_modalities: [{ supported_parameters: { timestamp_granularities: {} } }] }, { id: "some/whisper-large-v4", output_modalities: [{ supported_parameters: { response_format: {} } }] }] } };
		if (path === "/router/audio/speech") return body.input.includes("LIMIT") ? wrong(402, "Buy more.") : { status: 200, bytes: waveOf(speak(body.input)) };
		if (path === "/router/audio/transcriptions") return { status: 200, body: { text: "", words: wordsOf(body.input_audio.data).map((word, i) => ({ word, start: round(i * 0.4), end: round(i * 0.4 + 0.3) })) } };
		return wrong(404, "There is no such address.");
	}

	return {
		calls,
		/** As `fetch`, without a network. */
		async fetch(address, { headers = {}, body, signal } = {}) {
			const { pathname, search } = new URL(address);
			const got = await answer(pathname + search, headers, body instanceof FormData ? Object.fromEntries(body) : body && JSON.parse(body), signal);
			signal?.throwIfAborted();
			return new Response(got.bytes ?? JSON.stringify(got.body), { status: got.status, headers: got.headers });
		},
		listener: async (request, response) => {
			const parts = [];
			for await (const part of request) parts.push(part);
			const all = Buffer.concat(parts);
			const type = request.headers["content-type"] ?? "";
			const body = type.startsWith("multipart/") ? Object.fromEntries(await new Response(all, { headers: { "content-type": type } }).formData()) : parts.length ? JSON.parse(all) : undefined;
			const got = await answer(request.url, request.headers, body);
			response.writeHead(got.status, { ...got.headers, "content-type": got.bytes ? "audio/wav" : "application/json" });
			response.end(got.bytes ?? JSON.stringify(got.body));
		},
	};
}
