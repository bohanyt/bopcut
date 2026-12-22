// Shapes of /api/agent/accounts, shared with the home page's Setup tab.
import type { SpeechService } from "@/transcription/speech-services";

/** Browsers the video downloader (yt-dlp) can read cookies from. */
export const COOKIE_BROWSERS = ["firefox", "chrome", "edge", "brave", "chromium", "opera", "vivaldi", "whale", "safari"] as const;
export type CookieBrowser = (typeof COOKIE_BROWSERS)[number];

export type Accounts = {
	/** The browser whose cookies the video downloader uses; null for none; missing to follow BOPENCUT_YTDLP_COOKIES_FROM_BROWSER. */
	cookiesFromBrowser?: CookieBrowser | null;
	/** The language speech-to-text hears (ISO 639-1, `id`); null lets the service detect it; missing to follow BOPENCUT_WORDS_LANGUAGE. */
	wordsLanguage?: string | null;
};

/** A language code speech-to-text takes: two or three lowercase letters. */
export const WORDS_LANGUAGE = /^[a-z]{2,3}$/;
/** Languages offered in the Setup tab, by code; a code from .env.local outside the list is shown too. */
export const WORDS_LANGUAGES = ["id", "en", "ms", "jw", "su", "ja", "ko", "zh", "th", "vi", "tl", "hi", "ar", "es", "pt", "fr", "de", "ru"] as const;

/** A speech-to-text language's name in the page's language; Whisper's `jw` is Javanese (`jv`). */
export function wordsLanguageName(code: string, locale: string): string {
	try {
		return new Intl.DisplayNames([locale], { type: "language" }).of(code === "jw" ? "jv" : code) ?? code;
	} catch {
		return code;
	}
}
/** A pasted speech-to-text key: printable, no spaces. */
export const SPEECH_KEY = /^[\x21-\x7e]{10,300}$/;

/** GET /api/agent/accounts. */
export type AccountsStatus = {
	cookies: {
		/** What downloads use now. */
		browser: string | null;
		/** Where that comes from: chosen in Setup, BOPENCUT_YTDLP_COOKIES_FROM_BROWSER, or neither. */
		source: "accounts" | "env" | "none";
	};
	/** The speech-to-text service for words: never the key itself, only where it comes from and its last characters. */
	speech: {
		key: "accounts" | "env" | "none";
		/** Whose key it is; null without one, and for another service set by BOPENCUT_WORDS_ENDPOINT. */
		service: SpeechService | null;
		/** The service runs on this computer (BOPENCUT_WORDS_ENDPOINT): it needs no key. */
		local?: boolean;
		/** The key's last 4 characters, to tell keys apart. */
		hint: string | null;
		/** The language asked for; null: the service detects it. */
		language: string | null;
		languageSource: "accounts" | "env" | "none";
	};
};

/** POST /api/agent/accounts/test-speech. */
export type SpeechCheck = { ok: true } | { ok: false; error: string };

/** POST /api/agent/accounts/test. */
export type CookieCheck =
	| { ok: true; browser: string; cookies: number; undecrypted: number }
	| { ok: false; error: string };
