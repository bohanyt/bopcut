// /api/agent/accounts: the home page's Setup tab (local only, like the rest of the agent API).
//   GET              what downloads and speech-to-text use now (never a key)
//   POST             any of {cookiesFromBrowser: "firefox" | ... | null} (null: none), {speechKey: "..." | null}
//                    (null removes it) and {wordsLanguage: "id" | ... | null} (null: the service detects it)
//   POST test        {browser?} checks that yt-dlp can read that browser's cookies (default: the one in use)
//   POST test-speech {} checks that the speech-to-text service takes the key in use
import { readTextLimited } from "@/agent/export-server";
import { checkCookies } from "./cookie-check";
import { hostedWordsConfig, checkSpeechKey } from "@/transcription/hosted-words-server";
import { onThisComputer } from "@/transcription/speech-services";
import { readAccounts, saveAccounts, saveSpeechKey, speechSettings } from "./store";
import { type Accounts, type AccountsStatus, COOKIE_BROWSERS, type CookieBrowser, SPEECH_KEY, WORDS_LANGUAGE } from "./types";

const isBrowser = (value: unknown): value is CookieBrowser => typeof value === "string" && (COOKIE_BROWSERS as readonly string[]).includes(value);

export function accountsStatus(env: Record<string, string | undefined> = process.env): AccountsStatus {
	const chosen = readAccounts().cookiesFromBrowser;
	const configured = env.BOPENCUT_YTDLP_COOKIES_FROM_BROWSER?.trim() || null;
	const speech = speechSettings(env);
	const words = hostedWordsConfig(env);
	return {
		cookies: chosen !== undefined ? { browser: chosen, source: "accounts" } : { browser: configured, source: configured ? "env" : "none" },
		speech: { key: speech.keySource, service: words?.service ?? null, ...(words && onThisComputer(words.endpoint) && { local: true }), hint: speech.key ? speech.key.slice(-4) : null, language: speech.language ?? null, languageSource: speech.languageSource },
	};
}

async function body(req: Request): Promise<Record<string, unknown> | null> {
	const text = await readTextLimited(req, 4096);
	try {
		const value = text === null ? null : JSON.parse(text || "{}");
		return value && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}

export async function handleAccounts(req: Request, action: string | undefined, filesRoot: string): Promise<Response> {
	const noStore = { headers: { "Cache-Control": "no-store" } };
	if (req.method === "GET" && action === undefined) return Response.json(accountsStatus(), noStore);
	if (req.method !== "POST") return Response.json({ error: "Not found" }, { status: 404 });
	const input = await body(req);
	if (!input) return Response.json({ error: "Send a JSON object." }, { status: 400 });
	if (action === undefined) {
		const change: Accounts = {};
		if ("cookiesFromBrowser" in input) {
			const browser = input.cookiesFromBrowser;
			if (browser !== null && !isBrowser(browser)) {
				return Response.json({ error: `cookiesFromBrowser is one of ${COOKIE_BROWSERS.join(", ")}, or null for none.` }, { status: 400 });
			}
			change.cookiesFromBrowser = browser;
		}
		if ("wordsLanguage" in input) {
			const language = input.wordsLanguage;
			if (language !== null && (typeof language !== "string" || !WORDS_LANGUAGE.test(language))) {
				return Response.json({ error: "wordsLanguage is a language code such as id or en, or null to let the service detect it." }, { status: 400 });
			}
			change.wordsLanguage = language;
		}
		const key = input.speechKey;
		if ("speechKey" in input && key !== null && (typeof key !== "string" || !SPEECH_KEY.test(key.trim()))) {
			return Response.json({ error: "speechKey is 10 to 300 characters with no spaces, or null to remove it." }, { status: 400 });
		}
		if (!("speechKey" in input) && !Object.keys(change).length) {
			return Response.json({ error: "Send cookiesFromBrowser, speechKey or wordsLanguage." }, { status: 400 });
		}
		if (Object.keys(change).length) await saveAccounts(change);
		if ("speechKey" in input) await saveSpeechKey(typeof key === "string" ? key.trim() : null);
		return Response.json(accountsStatus(), noStore);
	}
	if (action === "test-speech") {
		const config = hostedWordsConfig();
		if (!config) return Response.json({ error: "Paste a key first." }, { status: 400 });
		return Response.json(await checkSpeechKey(config, { signal: req.signal }), noStore);
	}
	if (action === "test") {
		const browser = input.browser ?? accountsStatus().cookies.browser;
		if (browser === null) return Response.json({ error: "Choose a browser first." }, { status: 400 });
		// A setting from .env.local may name a profile too (firefox:work); one sent here is a plain name.
		if (input.browser !== undefined && !isBrowser(browser)) return Response.json({ error: `browser is one of ${COOKIE_BROWSERS.join(", ")}.` }, { status: 400 });
		return Response.json(await checkCookies(String(browser), { signal: req.signal, filesRoot }), noStore);
	}
	return Response.json({ error: "Not found" }, { status: 404 });
}
