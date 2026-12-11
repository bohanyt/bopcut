import type { EditorStyle } from "@/editor/editor-style";
import { en } from "./en";
import type { Locale } from "./locale";
import { STYLE_PHRASES, STYLE_TERMS, withStylePhrases } from "./styles";

export type MessageKey = keyof typeof en;
type Dictionary = { readonly [Key in MessageKey]: string };

/**
 * Each language's texts. English is always here. Indonesian is added for server components by
 * server.ts; client components load it with loadDictionary (LocaleProvider), when rendered on the
 * server too, and the browser only for a page in Indonesian, so a page carries one language.
 * A text not loaded yet reads in English.
 */
const dictionaries: Partial<Record<Locale, Dictionary>> = { en };
const loaders: Partial<Record<Locale, () => Promise<Dictionary>>> = {
	id: () => import("./id").then(({ id }) => id),
};
const loading = new Map<Locale, Promise<boolean>>();
const failedAt = new Map<Locale, number>();

/** How long the server renders in English after a language's texts failed to load, before it tries again. */
export const SERVER_RETRY_FAILED_DICTIONARY_MS = 30_000;

export function addDictionary(locale: Locale, dictionary: Dictionary): void {
	dictionaries[locale] = dictionary;
	failedAt.delete(locale);
}

export const hasDictionary = (locale: Locale): boolean => dictionaries[locale] !== undefined;

/**
 * The last load of the language's texts failed (offline, say), so they read in English. A browser tab
 * tries again only when asked (setLocale) or reloaded. The server renders many pages, so a failure
 * there (a chunk missing mid-deploy, say) holds only SERVER_RETRY_FAILED_DICTIONARY_MS.
 */
export function dictionaryFailed(locale: Locale, now = Date.now()): boolean {
	const at = failedAt.get(locale);
	if (at === undefined) return false;
	return typeof document !== "undefined" || now - at < SERVER_RETRY_FAILED_DICTIONARY_MS;
}

/**
 * Loads a language's texts once (one request, cached by the browser). Resolves true once they are
 * here, false when they could not be loaded; it never rejects, so a page waiting on it still renders.
 * The next call after a failure tries again.
 */
export function loadDictionary(locale: Locale): Promise<boolean> {
	const load = loaders[locale];
	if (dictionaries[locale] || !load) return Promise.resolve(dictionaries[locale] !== undefined);
	let pending = loading.get(locale);
	if (!pending) {
		pending = load().then(
			(dictionary) => {
				addDictionary(locale, dictionary);
				return true;
			},
			(error: unknown) => {
				console.warn(`The ${locale} texts could not be loaded:`, error);
				failedAt.set(locale, Date.now());
				return false;
			},
		);
		void pending.finally(() => loading.delete(locale));
		loading.set(locale, pending);
	}
	return pending;
}

/**
 * Switches the language once its texts are loaded, so nothing shows half in one language. When
 * switches overlap, only the last one asked is applied. Resolves "switched", "superseded" (a later
 * switch was asked meanwhile) or "failed" (the texts could not be loaded; the language stays).
 */
export function createLocaleSwitch(apply: (locale: Locale) => void, load = loadDictionary) {
	let latest = 0;
	return async (locale: Locale): Promise<"switched" | "superseded" | "failed"> => {
		const request = ++latest;
		const loaded = await load(locale);
		if (request !== latest) return "superseded";
		if (!loaded) return "failed";
		apply(locale);
		return "switched";
	};
}

type Placeholder<Text extends string> =
	Text extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholder<Rest> : never;

export type StaticMessageKey = {
	[Key in MessageKey]: Placeholder<(typeof en)[Key]> extends never ? Key : never;
}[MessageKey];

export const placeholderPattern = /\{([^{}]+)\}/g;

/** Text in the language, with the editor style's names for tools where it has its own. */
export function createTranslator(locale: Locale, style: EditorStyle = "bopcut") {
	const terms = style === "bopcut" ? undefined : STYLE_TERMS[style][locale];
	const phrases = style === "bopcut" ? [] : STYLE_PHRASES[style][locale];
	// Each text is rewritten once, the first time it is shown (again once the language's texts load).
	const phrased = new Map<MessageKey, string>();
	let phrasedFrom: Dictionary | undefined;
	const textOf = (key: MessageKey): string => {
		const dictionary = dictionaries[locale];
		const text = dictionary?.[key] ?? en[key];
		if (phrases.length === 0) return text;
		if (phrasedFrom !== dictionary) {
			phrased.clear();
			phrasedFrom = dictionary;
		}
		let result = phrased.get(key);
		if (result === undefined) {
			result = withStylePhrases(text, phrases);
			phrased.set(key, result);
		}
		return result;
	};
	return <Key extends MessageKey>(
		key: Key,
		...args: Placeholder<(typeof en)[Key]> extends never
			? []
			: [values: Record<Placeholder<(typeof en)[Key]>, string | number>]
	): string => {
		const [values]: [Record<string, string | number>?] = args;
		const message = terms?.[key] ?? textOf(key);
		return values
			? message.replace(placeholderPattern, (match, name: string) =>
					Object.hasOwn(values, name) ? String(values[name]) : match,
				)
			: message;
	};
}
