import type { EditorStyle } from "@/editor/editor-style";
import { en } from "./en";
import { ID_NAMES } from "./id-names";
import type { Locale } from "./locale";
import { STYLE_PHRASES, STYLE_TERMS, withStylePhrases } from "./styles";

export type MessageKey = keyof typeof en;
type Dictionary = { readonly [Key in MessageKey]: string };

/**
 * Each language's texts. English is always here; Indonesian is added on the server (server.ts) and
 * loaded in the browser only for a page in Indonesian (loadDictionary), so a page carries one language.
 * A text not loaded yet reads in English.
 */
const dictionaries: Partial<Record<Locale, Dictionary>> = { en };
const loading = new Map<Locale, Promise<void>>();

export function addDictionary(locale: Locale, dictionary: Dictionary): void {
	dictionaries[locale] = dictionary;
}

export const hasDictionary = (locale: Locale): boolean => dictionaries[locale] !== undefined;

/** Loads a language's texts once (one request, cached by the browser); a failed load is tried again next time. */
export function loadDictionary(locale: Locale): Promise<void> {
	if (dictionaries[locale]) return Promise.resolve();
	let pending = loading.get(locale);
	if (!pending) {
		pending = import("./id").then(({ id }) => addDictionary("id", id));
		pending.catch(() => loading.delete(locale));
		loading.set(locale, pending);
	}
	return pending;
}

const fallbackNames: Partial<Record<Locale, Partial<Record<MessageKey, string>>>> = { id: ID_NAMES };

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
		const text = dictionary?.[key] ?? fallbackNames[locale]?.[key] ?? en[key];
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
