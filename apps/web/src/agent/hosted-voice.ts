// Text to speech with the key saved in Setup (#1716), when it is Google's or OpenRouter's: both speak with
// Google's voices, in Indonesian too, and hear the language from the text. Server only: the key never reaches
// the browser, and a text is sent to the service only when it is read aloud. Groq speaks no Indonesian.
//
// BOPENCUT_VOICE_MODEL   default gemini-3.8-flash-lite-tts (OpenRouter: google/gemini-3.8-flash-lite-tts)
import { speechSettings } from "@/accounts/store";
import { speechKeyHeaders, speechServiceOf } from "@/transcription/speech-services";
import { DEFAULT_VOICE } from "./voice-options";

export type HostedVoice = { service: "google" | "openrouter"; key: string; model: string };

const MODEL = "gemini-3.8-flash-lite-tts";
const ENDPOINT = { google: "https://generativelanguage.googleapis.com/v1beta/interactions", openrouter: "https://openrouter.ai/api/v1/audio/speech" };
/** The most characters of one request: some five minutes of speech. */
export const MAX_HOSTED_TEXT = 5000;
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 300_000;
const LIMIT_REACHED = "The voice service takes no more for now: the limit of this key is reached. Try again later.";
const TOOK_TOO_LONG = "The voice service took too long to answer.";

/** The voice the saved key gives, or null: no key, one of another service, or one for an endpoint of the person's own. */
export function hostedVoice(env: Record<string, string | undefined> = process.env): HostedVoice | null {
	const { key } = speechSettings(env);
	const service = key && !env.BOPENCUT_WORDS_ENDPOINT?.trim() ? speechServiceOf(key) : "groq";
	if (!key || service === "groq") return null;
	return { service, key, model: env.BOPENCUT_VOICE_MODEL?.trim() || (service === "google" ? MODEL : `google/${MODEL}`) };
}

function requestBody({ service, model }: HostedVoice, { text, voice, style }: { text: string; voice: string; style?: string }) {
	return service === "openrouter"
		? { model, input: text, voice, response_format: "wav", ...(style && { instructions: style }) }
		: {
			model,
			input: [{ type: "user_input", content: [{ type: "text", text, ...(style && { annotations: [{ type: "speech_metadata", style }] }) }] }],
			response_format: { type: "audio", mime_type: "audio/wav" },
			generation_config: { speech_config: [{ voice }] },
			// Google keeps no copy to be asked for again.
			store: false,
		};
}

/** The sound in Google's answer: the audio of the model's step, in base64. */
function googleSound(answer: unknown): Uint8Array | null {
	type Step = { type?: unknown; content?: { type?: unknown; data?: unknown }[] };
	const steps = (answer as { steps?: Step[] } | null)?.steps;
	const audio = Array.isArray(steps) ? steps.filter(({ type }) => type === "model_output").flatMap(({ content }) => content ?? []).find(({ type }) => type === "audio") : undefined;
	return typeof audio?.data === "string" ? Buffer.from(audio.data, "base64") : null;
}

/** What went wrong, in the service's words: `{error: {message}}`, alone or in a list. */
function errorMessage(body: string): string {
	try {
		const json = JSON.parse(body);
		const message = (Array.isArray(json) ? json[0] : json)?.error?.message;
		return typeof message === "string" ? message.slice(0, 200) : "";
	} catch {
		return "";
	}
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
	const stop = () => {
		clearTimeout(timer);
		reject(signal.reason);
	};
	const timer = setTimeout(() => {
		signal.removeEventListener("abort", stop);
		resolve();
	}, ms);
	signal.addEventListener("abort", stop, { once: true });
});

/** The text spoken, as the bytes of a WAV file. A busy service (429, 503) is asked again after the wait it names. */
export async function speakHosted(config: HostedVoice, { text, voice = DEFAULT_VOICE, style, signal: asked, fetchImpl = fetch }: {
	text: string; voice?: string; style?: string; signal: AbortSignal; fetchImpl?: typeof fetch;
}): Promise<Uint8Array> {
	if (text.length > MAX_HOSTED_TEXT) throw new Error(`The voice service takes up to ${MAX_HOSTED_TEXT} characters at a time. Split the text into parts.`);
	const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	const signal = AbortSignal.any([asked, deadline]);
	try {
		for (let attempt = 1; ; attempt++) {
			const response = await fetchImpl(ENDPOINT[config.service], {
				method: "POST", headers: { ...speechKeyHeaders(config.service, config.key), "Content-Type": "application/json" },
				body: JSON.stringify(requestBody(config, { text, voice, style })), signal,
			});
			if ((response.status === 429 || response.status === 503) && attempt < MAX_ATTEMPTS) {
				await response.body?.cancel();
				const wait = Number(response.headers.get("retry-after"));
				await sleep(Math.min(30, Number.isFinite(wait) && wait > 0 ? wait : 5) * 1000, signal);
				continue;
			}
			if (response.status === 429) {
				await response.body?.cancel();
				throw new Error(LIMIT_REACHED);
			}
			if (!response.ok) {
				const message = errorMessage(await response.text().catch(() => ""));
				throw new Error(`The voice service answered ${response.status}${message ? `: ${message}` : ""}`);
			}
			const sound = config.service === "google" ? googleSound(await response.json().catch(() => null)) : new Uint8Array(await response.arrayBuffer());
			if (!sound || String.fromCharCode(...sound.subarray(0, 4)) !== "RIFF") throw new Error("The voice service sent no sound.");
			return sound;
		}
	} catch (error) {
		if (deadline.aborted && !asked.aborted) throw new Error(TOOK_TOO_LONG, { cause: error });
		throw error;
	}
}
