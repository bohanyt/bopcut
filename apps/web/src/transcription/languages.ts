import { WORDS_LANGUAGES, wordsLanguageName } from "@/accounts/types";

/** Languages the recognizer in the browser can be told to hear, by Whisper's codes. It knows more; `auto` finds those too. */
export const LANGUAGES = [...WORDS_LANGUAGES, "it", "nl", "pl", "tr"] as const;
export type LanguageCode = (typeof LANGUAGES)[number];

export const isRecognizerLanguage = (code: string): code is LanguageCode => LANGUAGES.some((known) => known === code);

/** The list with names in the page's language: that language first, then by name. */
export function recognizerLanguages(locale: string): { code: LanguageCode; name: string }[] {
	return LANGUAGES.map((code) => ({ code, name: wordsLanguageName(code, locale) }))
		.sort((a, b) => Number(b.code === locale) - Number(a.code === locale) || a.name.localeCompare(b.name, locale));
}
