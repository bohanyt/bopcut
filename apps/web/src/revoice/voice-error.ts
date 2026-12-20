/** Why a new voice cannot take the old one's place. The agent reads the message; people see a text by `code`. */
export type VoiceErrorCode = "no-words" | "silent" | "other-script" | "locked";
export class VoiceError extends Error {
	constructor(readonly code: VoiceErrorCode, message: string, /** The clip it is about, by name. */ readonly clip?: string) {
		super(message);
	}
}
