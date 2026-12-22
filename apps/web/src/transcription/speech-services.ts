// The hosted speech-to-text services a key can be of (#205). The key itself says which: nothing else is chosen.
// Groq and OpenRouter take the same request; Google's is its own (google-words.ts). Pure, shared by the server
// and the home page.

export const SPEECH_SERVICES = ["groq", "openrouter", "google"] as const;
export type SpeechService = (typeof SPEECH_SERVICES)[number];

export const SPEECH_SERVICE_INFO: Record<SpeechService, { name: string; keys: string; model: string; endpoint: (model: string) => string; check: string }> = {
	groq: {
		name: "Groq", keys: "https://console.groq.com/keys", model: "whisper-large-v3",
		endpoint: () => "https://api.groq.com/openai/v1/audio/transcriptions", check: "https://api.groq.com/openai/v1/models",
	},
	openrouter: {
		name: "OpenRouter", keys: "https://openrouter.ai/settings/keys", model: "openai/whisper-large-v3",
		// Its list of models answers without a key; this says what the key may do.
		endpoint: () => "https://openrouter.ai/api/v1/audio/transcriptions", check: "https://openrouter.ai/api/v1/key",
	},
	google: {
		name: "Google", keys: "https://aistudio.google.com/apikey", model: "gemini-3.5-transcribe",
		endpoint: (model) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
		check: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
	},
};

/** Whose key it is, by how the services start theirs; one that starts otherwise is taken for Groq's. */
export function speechServiceOf(key: string): SpeechService {
	if (key.startsWith("sk-or-")) return "openrouter";
	return /^(AIza|AQ\.)/.test(key) ? "google" : "groq";
}

/** Whether an address is of this computer: a speech service running here needs no key, and no sound leaves the computer. */
export function onThisComputer(address: string): boolean {
	const url = URL.parse(address);
	return url !== null && /^https?:$/.test(url.protocol) && /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(url.hostname);
}

/** The key as a service wants it in its headers; none for a service on this computer without one. */
export const speechKeyHeaders = (service: SpeechService, key: string): Record<string, string> =>
	!key ? {} : service === "google" ? { "x-goog-api-key": key } : { Authorization: `Bearer ${key}` };
