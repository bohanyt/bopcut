// What an agent is told when a recording's words need a speech-to-text key that is not there: words to pass on to the
// person, who may never have heard of one. The key goes into bopcut, never through the agent's chat.
import { SPEECH_SERVICE_INFO } from "./speech-services";

/** Where the person pastes the key: Setup, at the key's field. */
export const keyPage = (env: Record<string, string | undefined> = process.env): string =>
	`http://127.0.0.1:${/^\d+$/.test(env.PORT ?? "") ? env.PORT : 3000}/?tab=setup#speech-key`;

/** The words cannot be had before the person sets a key. The message is for an agent. */
export class NeedsSpeechKey extends Error {}

export function askForKey({ refused = false, env }: { refused?: boolean; env?: Record<string, string | undefined> } = {}): NeedsSpeechKey {
	return new NeedsSpeechKey([
		refused ? "The speech-to-text service refused the key saved in bopcut." : "bopcut cannot hear words yet: it needs a speech-to-text key, which the person sets once.",
		"Tell them this in their own language, with all the links, then stop and wait for their answer:",
		`"To hear when each word is said, bopcut needs a ${refused ? "new" : "free"} key${refused ? "" : ", just once"}. 1. Make one, either is fine: Google AI Studio ${SPEECH_SERVICE_INFO.google.keys} or Groq ${SPEECH_SERVICE_INFO.groq.keys} 2. Paste it in bopcut, not in this chat: ${keyPage(env)} 3. Tell me when it is there."`,
		"Then make this same call again. Never ask for the key itself.",
	].join(" "));
}

/** Whether a service's answer says that the key is wrong (Google says so with a 400). */
export const refusesKey = (error: unknown): boolean =>
	error instanceof Error && /^The speech-to-text service answered (40[13]\b|400: .*API key)/i.test(error.message);
