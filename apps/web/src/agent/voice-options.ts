// What a hosted voice can be asked for (#1716), shared by the server, the agents' tools and the Voice tab.

/** Google's own names for its voices, a dozen that differ well, each with its character (an i18n key's end). */
export const HOSTED_VOICES = [
	["Kore", "firm"], ["Puck", "upbeat"], ["Zephyr", "bright"], ["Charon", "informative"], ["Fenrir", "excitable"], ["Leda", "youthful"],
	["Aoede", "breezy"], ["Enceladus", "breathy"], ["Algenib", "gravelly"], ["Achernar", "soft"], ["Gacrux", "mature"], ["Sulafat", "warm"],
] as const;
export const DEFAULT_VOICE = "Kore";
/** A voice's name; any other of the service's voices can be named too. */
export const VOICE_NAME = /^[\w-]{1,64}$/;
/** How it should sound, in words: "excited, a little fast". */
export const MAX_VOICE_STYLE = 300;

/** How fast a command of the person's own can be asked to speak, 1 being its own speed. */
export const MIN_VOICE_SPEED = 0.5;
export const MAX_VOICE_SPEED = 2;
/** What a command of the person's own offers (GET /api/agent/voice?own=1): its voices, and whether it takes a speed. */
export type OwnVoices = { voices: { id: string; name: string }[]; speed: boolean };

/** GET /api/agent/voice. `by`: a command of the person's own, which has its own voice, or the service their key is of. */
export type VoiceAvailability = { available: boolean; by?: "command" | "google" | "openrouter" };
