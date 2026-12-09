// Services bopencut uses, chosen on the home page's Accounts tab. They are kept in the data folder
// (BOPENCUT_DATA/accounts.json, and the speech-to-text key in speech-to-text.key), next to the projects,
// and read by the server only.
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { atomicWrite, dataRoot } from "@/services/storage/server/files";
import { COOKIE_BROWSERS, type Accounts, SPEECH_KEY, WORDS_LANGUAGE } from "./types";

const accountsFile = () => path.join(dataRoot(), "accounts.json");
const speechKeyFile = () => path.join(dataRoot(), "speech-to-text.key");

function clean(data: unknown): Accounts {
	const accounts: Accounts = {};
	const browser = (data as Accounts | null)?.cookiesFromBrowser;
	if (browser === null || (typeof browser === "string" && (COOKIE_BROWSERS as readonly string[]).includes(browser))) {
		accounts.cookiesFromBrowser = browser;
	}
	const language = (data as Accounts | null)?.wordsLanguage;
	if (language === null || (typeof language === "string" && WORDS_LANGUAGE.test(language))) accounts.wordsLanguage = language;
	return accounts;
}

/** Read on each use (it is a small file), so a choice applies to the next download without a restart. */
export function readAccounts(): Accounts {
	try {
		return clean(JSON.parse(readFileSync(accountsFile(), "utf8")));
	} catch {
		return {};
	}
}

export async function saveAccounts(change: Accounts): Promise<Accounts> {
	const next = clean({ ...readAccounts(), ...change });
	await atomicWrite(accountsFile(), JSON.stringify(next, null, 1));
	return next;
}

/** The speech-to-text key saved in Accounts, read on each use (never logged), or undefined. */
export function readSpeechKey(): string | undefined {
	try {
		const key = readFileSync(speechKeyFile(), "utf8").trim();
		return SPEECH_KEY.test(key) ? key : undefined;
	} catch {
		return undefined;
	}
}

/** Saves the speech-to-text key (readable by its owner only where the system allows), or removes it (null). */
export async function saveSpeechKey(key: string | null): Promise<void> {
	if (key === null) {
		await fs.rm(speechKeyFile(), { force: true });
		return;
	}
	if (!SPEECH_KEY.test(key)) throw new Error("The key is 10 to 300 characters with no spaces.");
	await atomicWrite(speechKeyFile(), key);
	await fs.chmod(speechKeyFile(), 0o600).catch(() => {});
}

/**
 * The speech-to-text key and language: those saved in Accounts, otherwise GROQ_API_KEY or
 * BOPENCUT_GROQ_KEY_FILE and BOPENCUT_WORDS_LANGUAGE. An environment passed in explicitly is used as it is.
 */
export function speechSettings(env: Record<string, string | undefined> = process.env): {
	key?: string; keySource: "accounts" | "env" | "none"; language?: string; languageSource: "accounts" | "env" | "none";
} {
	const fromAccounts = env === process.env ? readSpeechKey() : undefined;
	let key = env.GROQ_API_KEY?.trim() || undefined;
	if (!key && env.BOPENCUT_GROQ_KEY_FILE?.trim()) {
		try {
			key = readFileSync(env.BOPENCUT_GROQ_KEY_FILE.trim(), "utf8").trim() || undefined;
		} catch {
			key = undefined;
		}
	}
	const chosen = env === process.env ? readAccounts().wordsLanguage : undefined;
	const configured = env.BOPENCUT_WORDS_LANGUAGE?.trim() || undefined;
	return {
		...(fromAccounts ? { key: fromAccounts, keySource: "accounts" as const } : key ? { key, keySource: "env" as const } : { keySource: "none" as const }),
		...(chosen !== undefined
			? { ...(chosen && { language: chosen }), languageSource: "accounts" as const }
			: configured ? { language: configured, languageSource: "env" as const } : { languageSource: "none" as const }),
	};
}

/**
 * The browser the video downloader reads cookies from: the one chosen in Accounts, otherwise
 * BOPENCUT_YTDLP_COOKIES_FROM_BROWSER. An environment passed in explicitly (tests, tools) is used as it is.
 */
export function cookiesFromBrowser(env: Record<string, string | undefined> = process.env): string | undefined {
	const configured = env.BOPENCUT_YTDLP_COOKIES_FROM_BROWSER?.trim() || undefined;
	if (env !== process.env) return configured;
	const chosen = readAccounts().cookiesFromBrowser;
	return chosen === undefined ? configured : chosen ?? undefined;
}
