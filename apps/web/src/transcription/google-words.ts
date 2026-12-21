// Google's transcription request and answer (Gemini API, `audioTranscriptionConfig`). Server only.
import type { SourceWord } from "@/media/words";
import { parseHostedWords } from "./hosted-words";

/** Whisper's codes that Google spells its own way: Javanese and Tagalog. */
const GOOGLE_LANGUAGES: Record<string, string> = { jw: "jv", tl: "fil" };

/** Google's request: the sound inline, words with their times, and the terms to spell right. */
export function googleRequest({ audio, language, terms = [] }: { audio: Uint8Array; language?: string; terms?: readonly string[] }): string {
	return JSON.stringify({
		contents: [{ parts: [{ inlineData: { mimeType: "audio/mpeg", data: Buffer.from(audio).toString("base64") } }] }],
		generationConfig: { audioTranscriptionConfig: {
			wordTimestamp: true,
			...(language && { languageCodes: [GOOGLE_LANGUAGES[language] ?? language] }),
			...(terms.length > 0 && { customVocabulary: terms }),
		} },
	});
}

/** The words of Google's answer (offsets such as "1.250s"); null when it has no word times, none when it heard no speech. */
export function googleWords(json: unknown): SourceWord[] | null {
	type Part = { text?: unknown; audioTranscription?: { text?: unknown; words?: { word?: unknown; startOffset?: unknown; endOffset?: unknown }[] } };
	const candidates = (json as { candidates?: { content?: { parts?: Part[] } }[] } | null)?.candidates;
	if (!Array.isArray(candidates)) return null;
	const parts = candidates[0]?.content?.parts ?? [];
	// An offset of zero may be left out.
	const seconds = (offset: unknown) => (offset === undefined ? 0 : typeof offset === "string" ? Number.parseFloat(offset) : Number.NaN);
	const words = parts.flatMap(({ audioTranscription }) => audioTranscription?.words ?? [])
		.map(({ word, startOffset, endOffset }) => ({ word, start: seconds(startOffset), end: seconds(endOffset) }));
	const said = parts.some(({ text, audioTranscription }) => [text, audioTranscription?.text].some((each) => typeof each === "string" && each.trim()));
	return !words.length && said ? null : parseHostedWords({ words });
}
